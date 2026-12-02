/**
 * Paper library: scanning, display metadata, and import.
 *
 * The library stays ordinary folders and PDF files on disk; display names and
 * import metadata live in `.paper-reader/library.json` beside them, so moving or
 * backing up the folder keeps everything together.
 */
import { createHash } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import path from 'node:path'

const META_DIR = '.paper-reader'
const META_FILE = 'library.json'
const MAX_DEPTH = 4
const MAX_FOLDER_DEPTH = 4
const USER_AGENT = 'dsh-paper-panel/0.4 (+https://github.com/)'

export function metaPath(libraryDir) {
  return path.join(libraryDir, META_DIR, META_FILE)
}

function sha1Key(relative) {
  return createHash('sha1').update(relative).digest('hex').slice(0, 24)
}

/**
 * A library-relative folder path, or null when the name cannot be used.
 *
 * Folder names are created from user input, so each segment is sanitized the
 * same way imported file names are; `.`/`..` segments are dropped so a folder
 * can never leave the library.
 */
export function normalizeFolderPath(input) {
  const value = String(input ?? '').trim().replace(/\\/g, '/')
  if (value === '' || value === '.' || value === '/') return ''
  const segments = []
  for (const raw of value.split('/')) {
    if (raw === '' || raw === '.' || raw === '..') continue
    const segment = sanitizeName(raw)
    if (segment === '') continue
    segments.push(segment.slice(0, 60))
  }
  if (segments.length > MAX_FOLDER_DEPTH) return null
  return segments.join('/')
}

export async function readMeta(libraryDir) {
  try {
    const parsed = JSON.parse(await fsp.readFile(metaPath(libraryDir), 'utf8'))
    if (parsed?.version === 1) {
      return { version: 1, papers: parsed.papers ?? {}, folders: parsed.folders ?? {} }
    }
  } catch {
    // missing or unreadable metadata is an empty library
  }
  return { version: 1, papers: {}, folders: {} }
}

export async function writeMeta(libraryDir, meta) {
  const target = metaPath(libraryDir)
  await fsp.mkdir(path.dirname(target), { recursive: true })
  const temporary = `${target}.${process.pid}.tmp`
  await fsp.writeFile(temporary, JSON.stringify(meta, null, 2), 'utf8')
  await fsp.rename(temporary, target)
}

export function resolveInside(root, relative) {
  const full = path.resolve(root, relative)
  if (full !== root && !full.startsWith(root + path.sep)) return null
  return full
}

async function walkPdfs(root) {
  const papers = []
  const walk = async (dir, depth) => {
    if (depth > MAX_DEPTH) return
    let entries
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(full, depth + 1)
        continue
      }
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.pdf')) continue
      let stat
      try {
        stat = await fsp.stat(full)
      } catch {
        continue
      }
      const rel = path.relative(root, full).split(path.sep).join('/')
      const slash = rel.lastIndexOf('/')
      papers.push({
        id: rel,
        name: entry.name.replace(/\.pdf$/i, ''),
        dir: slash >= 0 ? rel.slice(0, slash) : '',
        size: stat.size,
        modified: stat.mtimeMs,
      })
    }
  }
  await walk(root, 0)
  return papers
}

/** Scan the library and merge display metadata. */
export async function listLibrary(libraryDir) {
  const [papers, meta] = await Promise.all([walkPdfs(libraryDir), readMeta(libraryDir)])
  // Every directory that holds a PDF, plus every folder the panel created, so a
  // folder stays visible (and a paper can be dropped into it) while still empty.
  const directories = new Set()
  const counts = new Map()
  const add = (dir) => {
    const parts = dir.split('/')
    for (let index = 1; index <= parts.length; index += 1) directories.add(parts.slice(0, index).join('/'))
  }
  for (const paper of papers) {
    if (paper.dir === '') continue
    add(paper.dir)
    counts.set(paper.dir, (counts.get(paper.dir) ?? 0) + 1)
  }
  for (const dir of Object.keys(meta.folders)) {
    const normalized = normalizeFolderPath(dir)
    if (normalized !== null && normalized !== '') add(normalized)
  }
  return {
    libraryDir,
    papers: papers
      .map((paper) => {
        const record = meta.papers[paper.id] ?? {}
        return {
          ...paper,
          displayName: typeof record.displayName === 'string' ? record.displayName : undefined,
          title: typeof record.title === 'string' ? record.title : undefined,
          arxivId: typeof record.arxivId === 'string' ? record.arxivId : undefined,
          authors: Array.isArray(record.authors) ? record.authors : undefined,
        }
      })
      .sort((a, b) => b.modified - a.modified),
    folders: [...directories]
      .sort((a, b) => a.localeCompare(b))
      .map((dir) => ({
        path: dir,
        name: dir.slice(dir.lastIndexOf('/') + 1),
        displayName: meta.folders[dir]?.displayName,
        count: counts.get(dir) ?? 0,
      })),
  }
}

/** Create a folder (and its ancestors) so an empty category can exist. */
export async function createFolder(libraryDir, relative) {
  const normalized = normalizeFolderPath(relative)
  if (normalized === null) throw new Error('文件夹层级太深或名称无效')
  if (normalized === '') throw new Error('请输入文件夹名称')
  const target = resolveInside(libraryDir, normalized)
  if (target === null) throw new Error('bad path')
  await fsp.mkdir(target, { recursive: true })
  const meta = await readMeta(libraryDir)
  const parts = normalized.split('/')
  for (let index = 1; index <= parts.length; index += 1) {
    const dir = parts.slice(0, index).join('/')
    meta.folders[dir] = { ...(meta.folders[dir] ?? {}), createdAt: meta.folders[dir]?.createdAt ?? new Date().toISOString() }
  }
  await writeMeta(libraryDir, meta)
  return { path: normalized }
}

/** Remove an empty folder; a folder that still holds papers stays. */
export async function deleteFolder(libraryDir, relative) {
  const normalized = normalizeFolderPath(relative)
  if (normalized === null || normalized === '') throw new Error('不能删除论文库根目录')
  const target = resolveInside(libraryDir, normalized)
  if (target === null) throw new Error('bad path')
  let entries
  try {
    entries = await fsp.readdir(target, { withFileTypes: true })
  } catch {
    throw new Error('文件夹不存在')
  }
  if (entries.length > 0) throw new Error('文件夹里还有内容，先把论文移走或删除')
  await fsp.rmdir(target)
  const meta = await readMeta(libraryDir)
  for (const dir of Object.keys(meta.folders)) {
    if (dir === normalized || dir.startsWith(`${normalized}/`)) delete meta.folders[dir]
  }
  await writeMeta(libraryDir, meta)
  return { path: normalized }
}

/**
 * Move one PDF (with its chat and notes) into a library folder.
 *
 * Chat and note files are keyed by a hash of the library-relative path, so
 * moving the file without moving those keys would silently start the paper
 * with an empty conversation and an empty note list.
 */
export async function movePaper(libraryDir, relative, targetDir) {
  const from = resolveInside(libraryDir, relative)
  if (from === null) throw new Error('bad path')
  let stat
  try {
    stat = await fsp.stat(from)
  } catch {
    throw new Error('paper not found')
  }
  if (!stat.isFile()) throw new Error('not a file')
  const dir = normalizeFolderPath(targetDir)
  if (dir === null) throw new Error('目标文件夹名称无效')
  if (dir === (path.posix.dirname(relative) === '.' ? '' : path.posix.dirname(relative))) {
    return { moved: false, id: relative, dir }
  }
  let name = path.basename(relative)
  let target = path.join(libraryDir, dir, name)
  if (resolveInside(libraryDir, path.join(dir, name)) === null) throw new Error('bad path')
  if (dir !== '') await fsp.mkdir(path.join(libraryDir, dir), { recursive: true })
  let counter = 2
  while (await fsp.stat(target).then(() => true, () => false)) {
    const extension = path.extname(name)
    target = path.join(libraryDir, dir, `${path.basename(name, extension)} (${counter})${extension}`)
    counter += 1
  }
  await fsp.rename(from, target)
  const id = path.relative(libraryDir, target).split(path.sep).join('/')

  const meta = await readMeta(libraryDir)
  if (meta.papers[relative] !== undefined) {
    meta.papers[id] = meta.papers[relative]
    delete meta.papers[relative]
  }
  await writeMeta(libraryDir, meta)
  for (const area of ['chats', 'notes']) {
    const oldFile = path.join(libraryDir, META_DIR, area, `${sha1Key(relative)}.json`)
    const newFile = path.join(libraryDir, META_DIR, area, `${sha1Key(id)}.json`)
    if (await fsp.stat(newFile).then(() => true, () => false)) continue
    await fsp.rename(oldFile, newFile).catch(() => {})
  }
  // The optional Chinese edition names its export after the paper path plus the
  // file's size and mtime; renaming the PDF keeps both, so the export follows.
  const revision = (key) => createHash('sha1').update(`${key}\u0000${stat.size}\u0000${Math.trunc(stat.mtimeMs)}`).digest('hex').slice(0, 24)
  const translation = (key) => path.join(libraryDir, META_DIR, 'translation', revision(key))
  for (const extension of ['.pdf', '.meta.json']) {
    const oldFile = `${translation(relative)}${extension}`
    const newFile = `${translation(id)}${extension}`
    if (await fsp.stat(newFile).then(() => true, () => false)) continue
    await fsp.rename(oldFile, newFile).catch(() => {})
  }
  return { moved: true, from: relative, id, dir }
}

function sanitizeName(name) {
  return name
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
}

async function uniqueTarget(libraryDir, desired) {
  const base = path.join(libraryDir, desired)
  let candidate = base
  let counter = 2
  while (true) {
    try {
      await fsp.access(candidate)
      const extension = path.extname(base)
      candidate = path.join(libraryDir, `${path.basename(base, extension)} (${counter})${extension}`)
      counter += 1
    } catch {
      return candidate
    }
  }
}

async function savePdf(libraryDir, fileName, bytes) {
  if (bytes.length < 5 || String.fromCharCode(...bytes.subarray(0, 5)) !== '%PDF-') {
    throw new Error('The downloaded file is not a PDF')
  }
  const target = await uniqueTarget(libraryDir, `${sanitizeName(fileName)}.pdf`)
  await fsp.writeFile(target, bytes)
  return path.relative(libraryDir, target).split(path.sep).join('/')
}

export function normalizeArxivId(input) {
  const value = String(input).trim()
  const match = /(?:arxiv\.org\/(?:abs|pdf)\/)?(\d{4}\.\d{4,5})(v\d+)?/i.exec(value)
  if (match !== null) return `${match[1]}${match[2] ?? ''}`
  if (/^[a-z-]+(\.[A-Z]{2})?\/\d{7}(v\d+)?$/i.test(value)) return value
  return null
}

function decodeXml(value) {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

async function fetchChecked(url, signal) {
  const response = await fetch(url, {
    headers: { 'user-agent': USER_AGENT, accept: 'application/pdf,application/atom+xml,text/html;q=0.8,*/*;q=0.5' },
    redirect: 'follow',
    signal,
  })
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`)
  return response
}

/**
 * Metadata from the abstract page.
 *
 * The export API answers 403 for some user agents / IPs; the abs page still
 * carries the title, authors and abstract in meta tags, so an import keeps its
 * metadata either way.
 */
async function fetchAbsMetadata(id, signal) {
  try {
    const response = await fetchChecked(`https://arxiv.org/abs/${id}`, signal)
    const html = await response.text()
    const heading = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]
    const title = heading === undefined ? undefined : decodeXml(heading).replace(/^\[[^\]]*\]\s*/, '').trim()
    const authors = [...html.matchAll(/<meta\s+name=["']citation_author["']\s+content=["']([^"']*)["']/gi)].map((match) =>
      decodeXml(match[1]),
    )
    const block = /<blockquote[^>]*class=["'][^"']*abstract[^"']*["'][^>]*>([\s\S]*?)<\/blockquote>/i.exec(html)?.[1]
    const summary =
      block === undefined
        ? undefined
        : decodeXml(block.replace(/<[^>]+>/g, ' ').replace(/Abstract:/, '')).trim() || undefined
    return { title, authors: authors.length > 0 ? authors : undefined, summary }
  } catch {
    return {}
  }
}

/** Import an arXiv paper by id or URL. Returns the library-relative path. */
export async function importArxiv(libraryDir, input, options = {}) {
  const id = normalizeArxivId(input)
  if (id === null) throw new Error(`Not an arXiv id: ${input}`)
  const meta = await readMeta(libraryDir)
  const existing = Object.entries(meta.papers).find(([, record]) => record.arxivId === id)
  if (existing !== undefined) return { id: existing[0], arxivId: id, imported: false }

  const signal = AbortSignal.timeout(options.timeoutMs ?? 45_000)
  const target = path.join(libraryDir, `arXiv-${id.replace(/[\\/:*?"<>|]/g, '-')}.pdf`)
  try {
    await fsp.access(target)
    return { id: path.relative(libraryDir, target).split(path.sep).join('/'), arxivId: id, imported: false }
  } catch {
    // not present yet
  }

  let title
  let authors
  let summary
  try {
    const response = await fetchChecked(`https://export.arxiv.org/api/query?id_list=${encodeURIComponent(id)}`, signal)
    const xml = await response.text()
    const entry = /<entry>([\s\S]*?)<\/entry>/.exec(xml)?.[1] ?? ''
    title = /<title>([\s\S]*?)<\/title>/.exec(entry)?.[1]
    summary = /<summary>([\s\S]*?)<\/summary>/.exec(entry)?.[1]
    authors = [...entry.matchAll(/<name>([\s\S]*?)<\/name>/g)].map((match) => decodeXml(match[1]))
    if (title !== undefined) title = decodeXml(title)
    if (summary !== undefined) summary = decodeXml(summary)
  } catch {
    // metadata is optional; the PDF still imports
  }
  if (title === undefined) {
    const fallback = await fetchAbsMetadata(id, signal)
    title = fallback.title
    if (fallback.authors !== undefined) authors = fallback.authors
    if (fallback.summary !== undefined) summary = fallback.summary
  }

  const pdf = await fetchChecked(`https://arxiv.org/pdf/${id}`, signal)
  const bytes = new Uint8Array(await pdf.arrayBuffer())
  const id_ = await savePdf(libraryDir, `arXiv-${id.replace(/[\\/:*?"<>|]/g, '-')}`, bytes)

  const next = await readMeta(libraryDir)
  next.papers[id_] = {
    title,
    authors,
    abstract: summary,
    arxivId: id,
    importedAt: new Date().toISOString(),
  }
  await writeMeta(libraryDir, next)
  return { id: id_, arxivId: id, imported: true, title }
}

/** Import a direct PDF URL, following a citation PDF link on an HTML page. */
export async function importUrl(libraryDir, input, options = {}) {
  const url = new URL(input)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Only http(s) URLs are supported')
  const signal = AbortSignal.timeout(options.timeoutMs ?? 45_000)

  const response = await fetchChecked(url.href, signal)
  const type = response.headers.get('content-type') ?? ''
  if (type.includes('application/pdf')) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    const name = decodeURIComponent(path.basename(url.pathname)).replace(/\.pdf$/i, '') || 'paper'
    const id = await savePdf(libraryDir, name, bytes)
    return { id, imported: true, sourceUrl: url.href }
  }

  const html = await response.text()
  const metaUrl = /<meta[^>]+name=["']citation_pdf_url["'][^>]+content=["']([^"']+)["']/i.exec(html)?.[1]
  const linkUrl = /<link[^>]+type=["']application\/pdf["'][^>]+href=["']([^"']+)["']/i.exec(html)?.[1]
  const pdfUrl = metaUrl ?? linkUrl
  if (pdfUrl === undefined) {
    throw new Error('The page does not advertise a PDF (it may require a subscription)')
  }
  const resolved = new URL(pdfUrl, url).href
  const pdf = await fetchChecked(resolved, signal)
  const bytes = new Uint8Array(await pdf.arrayBuffer())
  const title = decodeXml(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '') || undefined
  const name = sanitizeName(title ?? decodeURIComponent(path.basename(url.pathname))) || 'paper'
  const id = await savePdf(libraryDir, name, bytes)
  const next = await readMeta(libraryDir)
  next.papers[id] = { title, sourceUrl: url.href, pdfUrl: resolved, importedAt: new Date().toISOString() }
  await writeMeta(libraryDir, next)
  return { id, imported: true, title, pdfUrl: resolved }
}

/** Copy an existing PDF into the library (browser uploads stage a temp file). */
export async function importLocalFile(libraryDir, sourcePath, displayName) {
  const stat = await fsp.stat(sourcePath)
  if (!stat.isFile()) throw new Error('Not a file')
  const head = await fsp.readFile(sourcePath).then((bytes) => bytes.subarray(0, 5))
  if (String.fromCharCode(...head) !== '%PDF-') throw new Error('Not a PDF file')
  const base = sanitizeName(displayName ?? path.basename(sourcePath).replace(/\.pdf$/i, '')) || 'paper'
  const target = await uniqueTarget(libraryDir, `${base}.pdf`)
  await fsp.copyFile(sourcePath, target)
  const id = path.relative(libraryDir, target).split(path.sep).join('/')
  const next = await readMeta(libraryDir)
  next.papers[id] = { importedAt: new Date().toISOString() }
  await writeMeta(libraryDir, next)
  return { id, imported: true }
}

/** Store a PDF the browser sent in the request body. */
export async function importBytes(libraryDir, bytes, displayName) {
  const id = await savePdf(libraryDir, displayName ?? 'paper', bytes)
  const next = await readMeta(libraryDir)
  next.papers[id] = { importedAt: new Date().toISOString() }
  await writeMeta(libraryDir, next)
  return { id, imported: true }
}

export async function renamePaper(libraryDir, relative, displayName) {
  const meta = await readMeta(libraryDir)
  const name = String(displayName ?? '').trim()
  meta.papers[relative] = { ...(meta.papers[relative] ?? {}), displayName: name === '' ? undefined : name }
  await writeMeta(libraryDir, meta)
  return { id: relative, displayName: name }
}

export async function renameFolder(libraryDir, relative, displayName) {
  const meta = await readMeta(libraryDir)
  const name = String(displayName ?? '').trim()
  meta.folders[relative] = { ...(meta.folders[relative] ?? {}), displayName: name === '' ? undefined : name }
  await writeMeta(libraryDir, meta)
  return { path: relative, displayName: name }
}

export function paperHash(relative) {
  return createHash('sha1').update(relative).digest('hex').slice(0, 12)
}

/**
 * The arXiv id the library already knows for one paper, with no network lookup:
 * imported metadata, the source URL of a link import, or the file name.
 */
export function paperArxivId(record, relative) {
  if (typeof record?.arxivId === 'string' && record.arxivId !== '') return record.arxivId
  const fromUrl = normalizeArxivId(record?.sourceUrl ?? '')
  if (fromUrl !== null) return fromUrl
  return normalizeArxivId(path.basename(relative))
}
