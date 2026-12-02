/**
 * arXiv e-print retrieval.
 *
 * arXiv keeps the LaTeX source of most submissions, so a translated edition can
 * be compiled from it instead of being re-flowed from extracted text. This
 * module downloads `arxiv.org/e-print/<id>`, unpacks it (gzipped tar, plain tar,
 * zip, or a single compressed file) inside `.paper-reader/source/<id>/files`,
 * and reports the document's main `.tex` file.
 *
 * Everything here is defensive: entries are re-rooted inside the target
 * directory, `..` is rejected, and a package that turns out to be a PDF is
 * reported as "no source" so the caller can fall back to text re-flow.
 */
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

const MAX_PACKAGE_BYTES = 200 * 1024 * 1024
const MAX_FILES = 4000
const FETCH_TIMEOUT_MS = 60_000

/** Where a paper's unpacked source lives. */
export function sourceDir(libraryDir, arxivId) {
  return path.join(libraryDir, '.paper-reader', 'source', safeId(arxivId))
}

export function safeId(arxivId) {
  return String(arxivId).replace(/[^0-9A-Za-z.]/g, '')
}

/** Words used to decide whether two titles are the same paper. */
function titleTokens(title) {
  return new Set(
    String(title)
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' ')
      .split(' ')
      .filter((word) => word.length >= 3),
  )
}

/** Share of the two titles' words that both contain (Jaccard). */
export function titleSimilarity(a, b) {
  const left = titleTokens(a)
  const right = titleTokens(b)
  if (left.size === 0 || right.size === 0) return 0
  let shared = 0
  for (const word of left) if (right.has(word)) shared += 1
  return shared / (left.size + right.size - shared)
}

/**
 * Find the arXiv id of a paper by its title.
 *
 * Papers copied into the library by hand carry no metadata, so the reader would
 * otherwise fall back to a re-flowed edition even though arXiv has the LaTeX
 * source. The lookup is deliberately strict: a title must share almost all of
 * its words with the result, because a wrong id would translate a different
 * paper. Any network or parsing problem simply means "not found".
 *
 * @returns {Promise<{id: string, title: string, score: number}|null>}
 */
export async function resolveArxivId(title, options = {}) {
  const wanted = String(title ?? '').trim()
  if (countWords(wanted) < 3) return null
  const phrase = wanted.replace(/["\\]/g, ' ').replace(/[:;]/g, ' ').replace(/\s+/g, ' ').trim()
  if (phrase === '') return null
  const url =
    'https://export.arxiv.org/api/query?search_query=ti:' +
    encodeURIComponent(`"${phrase}"`) +
    '&max_results=5&sortBy=relevance'
  let xml
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(options.timeoutMs ?? 8000),
      headers: { 'user-agent': 'dsh-paper-panel/0.4 (arXiv title lookup)' },
    })
    if (!response.ok) return null
    xml = await response.text()
  } catch {
    return null
  }
  const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map((match) => match[1])
  let best = null
  for (const entry of entries) {
    const id = /<id>\s*https?:\/\/arxiv\.org\/abs\/([^<\s]+)\s*<\/id>/.exec(entry)?.[1]
    const found = /<title>([\s\S]*?)<\/title>/.exec(entry)?.[1]
    if (id === undefined || found === undefined) continue
    const score = titleSimilarity(wanted, decodeXmlText(found))
    if (best === null || score > best.score) best = { id: id.replace(/v\d+$/, ''), title: decodeXmlText(found), score }
  }
  if (best === null) return null
  return best.score >= (options.threshold ?? 0.85) ? best : null
}

function countWords(title) {
  return (title.match(/[A-Za-z0-9\u4e00-\u9fff]{3,}/g) ?? []).length
}

function decodeXmlText(value) {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
}


/**
 * Ensure the source of `arxivId` is unpacked on disk.
 *
 * Concurrent callers (the capability probe and the translation job both ask at
 * once) share one download: unpacking into the same directory twice would race
 * on `rm`/`write` and produce a half-written package.
 *
 * @returns {Promise<{dir:string, files:string, main:string, cached:boolean}>}
 */
const inflight = new Map()

export function ensureSource(options) {
  const key = `${options.libraryDir}\u0000${safeId(options.arxivId)}`
  const running = inflight.get(key)
  if (running !== undefined) return running
  const promise = ensureSourceUncached(options).finally(() => inflight.delete(key))
  inflight.set(key, promise)
  return promise
}

async function ensureSourceUncached({ libraryDir, arxivId, signal, onProgress }) {
  const report = typeof onProgress === 'function' ? onProgress : () => {}
  const dir = sourceDir(libraryDir, arxivId)
  const files = path.join(dir, 'files')
  const main = await findMainTex(files)
  if (main !== null) return { dir, files, main, cached: true }

  report('download')
  const bytes = await download(`https://arxiv.org/e-print/${safeId(arxivId)}`, signal)
  report('unpack')
  const unpacked = unpack(bytes)
  if (unpacked === null) {
    throw new SourceError('unpack', '这个 arXiv 条目里没有 LaTeX 源码（只有 PDF）')
  }

  await fsp.rm(files, { recursive: true, force: true })
  await fsp.mkdir(files, { recursive: true })
  let written = 0
  for (const [name, data] of unpacked) {
    if (written >= MAX_FILES) break
    const relative = sanitizeEntry(name)
    if (relative === null) continue
    const target = path.join(files, relative)
    await fsp.mkdir(path.dirname(target), { recursive: true })
    await fsp.writeFile(target, data)
    written += 1
  }

  const found = await findMainTex(files)
  if (found === null) {
    throw new SourceError('main', '源码包里没有找到主 tex 文件')
  }
  await fsp.writeFile(
    path.join(dir, 'meta.json'),
    JSON.stringify({ arxivId: safeId(arxivId), fetchedAt: new Date().toISOString(), main: found, bytes: bytes.length }, null, 2),
    'utf8',
  )
  return { dir, files, main: found, cached: false }
}

/** A translated .tex file the caller has to render. */
export class SourceError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'SourceError'
    this.code = code
  }
}

async function download(url, signal) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  const forward = () => controller.abort()
  if (signal !== undefined) {
    if (signal.aborted) controller.abort()
    else signal.addEventListener('abort', forward, { once: true })
  }
  try {
    const response = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'user-agent': 'dsh-paper-panel/0.4 (arXiv source for translation)' },
    })
    if (!response.ok) {
      throw new SourceError('http', `arXiv 返回 HTTP ${response.status}`)
    }
    const buffer = new Uint8Array(await response.arrayBuffer())
    if (buffer.length > MAX_PACKAGE_BYTES) throw new SourceError('size', '源码包超过 200 MB')
    if (buffer.length === 0) throw new SourceError('empty', 'arXiv 返回了空文件')
    return buffer
  } catch (error) {
    if (error instanceof SourceError) throw error
    if (controller.signal.aborted && signal?.aborted !== true) {
      throw new SourceError('timeout', '下载 arXiv 源码超时')
    }
    throw new SourceError('network', `无法下载 arXiv 源码：${String(error?.message ?? error)}`)
  } finally {
    clearTimeout(timer)
    if (signal !== undefined) signal.removeEventListener('abort', forward)
  }
}

/**
 * Turn the downloaded bytes into `[name, bytes]` entries.
 *
 * @returns {Array<[string, Uint8Array]>|null} null when the package is a PDF
 */
function unpack(bytes) {
  if (isPdf(bytes)) return null
  let body = bytes
  if (bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) body = zlib.gunzipSync(bytes)
  if (isPdf(body)) return null
  if (isZip(body)) return extractZip(body)
  if (isTar(body)) return extractTar(body)
  // A single compressed file: arXiv ships `main.tex.gz` for some papers.
  const name = guessName(body)
  return [[name, body]]
}

function isPdf(bytes) {
  return bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46
}

function isZip(bytes) {
  return bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
}

function isTar(bytes) {
  if (bytes.length < 512) return false
  const marker = String.fromCharCode(...bytes.subarray(257, 262))
  return marker === 'ustar'
}

function guessName(bytes) {
  const head = decodeText(bytes.subarray(0, 2048))
  if (head.includes('\\documentclass') || head.includes('\\begin{document}')) return 'main.tex'
  if (head.startsWith('%!TEX') || head.trimStart().startsWith('%')) return 'main.tex'
  return 'main.tex'
}

function cString(bytes, offset, length) {
  let end = offset
  const limit = offset + length
  while (end < limit && bytes[end] !== 0) end += 1
  return decodeText(bytes.subarray(offset, end))
}

/** Decode bytes as UTF-8, falling back to Latin-1 for older submissions. */
export function decodeText(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

function extractTar(bytes) {
  const entries = []
  let offset = 0
  let longName = null
  let paxPath = null
  while (offset + 512 <= bytes.length) {
    const header = bytes.subarray(offset, offset + 512)
    let empty = true
    for (let i = 0; i < 512; i += 1) {
      if (header[i] !== 0) {
        empty = false
        break
      }
    }
    if (empty) break
    const name = cString(header, 0, 100)
    const prefix = cString(header, 345, 500)
    const sizeField = cString(header, 124, 136).trim()
    const size = sizeField === '' ? 0 : Number.parseInt(sizeField, 8) || 0
    const type = String.fromCharCode(header[156] || 0x30)
    const dataStart = offset + 512
    const dataEnd = dataStart + size
    if (dataEnd > bytes.length) break
    const data = bytes.subarray(dataStart, dataEnd)
    offset = dataEnd + ((512 - (size % 512)) % 512)

    if (type === 'L') {
      longName = decodeText(data).replace(/\0+$/, '')
      continue
    }
    if (type === 'x') {
      const text = decodeText(data)
      const match = /(?:^|\n)\d+ path=([^\n]+)/.exec(text)
      paxPath = match === null ? null : match[1]
      continue
    }
    if (type === 'g') continue
    if (type !== '0' && type !== '\0' && type !== '7') continue
    const raw = paxPath ?? longName ?? (prefix === '' ? name : `${prefix}/${name}`)
    paxPath = null
    longName = null
    if (raw.endsWith('/')) continue
    entries.push([raw, data])
  }
  return entries
}

function extractZip(bytes) {
  const entries = []
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let eocd = -1
  for (let i = bytes.length - 22; i >= 0 && i > bytes.length - 66_000; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd === -1) return entries
  const count = view.getUint16(eocd + 10, true)
  let pointer = view.getUint32(eocd + 16, true)
  for (let index = 0; index < count && pointer + 46 <= bytes.length; index += 1) {
    if (view.getUint32(pointer, true) !== 0x02014b50) break
    const method = view.getUint16(pointer + 10, true)
    const compressedSize = view.getUint32(pointer + 20, true)
    const nameLength = view.getUint16(pointer + 28, true)
    const extraLength = view.getUint16(pointer + 30, true)
    const commentLength = view.getUint16(pointer + 32, true)
    const localOffset = view.getUint32(pointer + 42, true)
    const name = decodeText(bytes.subarray(pointer + 46, pointer + 46 + nameLength))
    pointer += 46 + nameLength + extraLength + commentLength
    if (name.endsWith('/')) continue
    if (view.getUint32(localOffset, true) !== 0x04034b50) continue
    const localNameLength = view.getUint16(localOffset + 26, true)
    const localExtraLength = view.getUint16(localOffset + 28, true)
    const start = localOffset + 30 + localNameLength + localExtraLength
    const raw = bytes.subarray(start, start + compressedSize)
    try {
      entries.push([name, method === 0 ? raw : zlib.inflateRawSync(raw)])
    } catch {
      // A corrupt member must not take the whole package down.
    }
  }
  return entries
}

/** Re-root an archive path inside the target directory. */
function sanitizeEntry(name) {
  const normalized = String(name).replace(/\\/g, '/').replace(/^\/+/, '')
  const parts = normalized.split('/').filter((part) => part !== '' && part !== '.')
  if (parts.length === 0) return null
  if (parts.some((part) => part === '..')) return null
  return parts.join('/')
}

/** Find the document's main tex file inside an unpacked source tree. */
export async function findMainTex(dir) {
  let names
  try {
    names = await listTexFiles(dir)
  } catch {
    return null
  }
  const candidates = []
  for (const name of names) {
    let text
    try {
      text = decodeText(await fsp.readFile(path.join(dir, name)))
    } catch {
      continue
    }
    if (!text.includes('\\documentclass')) continue
    if (!text.includes('\\begin{document}')) continue
    candidates.push({ name, depth: name.split('/').length, size: text.length })
  }
  if (candidates.length === 0) return null
  const preferred = ['main.tex', 'ms.tex', 'paper.tex', 'article.tex', 'arxiv.tex']
  candidates.sort((a, b) => {
    const aPreferred = preferred.indexOf(path.basename(a.name))
    const bPreferred = preferred.indexOf(path.basename(b.name))
    if (aPreferred !== -1 || bPreferred !== -1) {
      if (aPreferred === -1) return 1
      if (bPreferred === -1) return -1
      return aPreferred - bPreferred
    }
    if (a.depth !== b.depth) return a.depth - b.depth
    return b.size - a.size
  })
  return candidates[0].name
}

export async function listTexFiles(dir) {
  const found = []
  const walk = async (relative) => {
    const entries = await fsp.readdir(path.join(dir, relative), { withFileTypes: true })
    for (const entry of entries) {
      const next = relative === '' ? entry.name : `${relative}/${entry.name}`
      if (entry.isDirectory()) {
        if (entry.name === 'figs' || entry.name === '.git') continue
        await walk(next)
      } else if (entry.name.endsWith('.tex')) {
        found.push(next)
      }
    }
  }
  await walk('')
  return found.sort()
}

const INPUT_RE = /\\(?:input|include|subfile|InputIfFileExists)\s*\{([^}]+)\}/g

/**
 * The tex files reachable from the main document, in `\input` order.
 *
 * Files that are never included are left alone: they are usually old drafts.
 */
export async function documentFiles(filesDir, main) {
  const seen = new Set()
  const ordered = []
  const visit = async (relative) => {
    if (seen.has(relative)) return
    seen.add(relative)
    ordered.push(relative)
    let text
    try {
      text = decodeText(await fsp.readFile(path.join(filesDir, relative)))
    } catch {
      return
    }
    INPUT_RE.lastIndex = 0
    let match
    while ((match = INPUT_RE.exec(text)) !== null) {
      const target = await resolveInput(filesDir, relative, match[1].trim())
      if (target !== null) await visit(target)
    }
  }
  await visit(main)
  return ordered
}

async function resolveInput(filesDir, from, name) {
  const clean = name.replace(/\\/g, '/')
  if (clean === '' || clean.includes('..')) return null
  const bases = [path.posix.dirname(from), '']
  for (const base of bases) {
    for (const suffix of ['', '.tex']) {
      const candidate = path.posix.normalize(path.posix.join(base === '.' ? '' : base, clean + suffix))
      try {
        const info = await fsp.stat(path.join(filesDir, candidate))
        if (info.isFile()) return candidate
      } catch {
        // try the next candidate
      }
    }
  }
  return null
}
