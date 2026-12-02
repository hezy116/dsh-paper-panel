/**
 * PDF text extraction for the paper library.
 *
 * Produces page-level text blocks (line-clustered, paragraph-grouped) that later
 * milestones use for chat context and translation. Results are cached beside the
 * library under `.paper-reader/text/`, keyed by the file's path, size and mtime,
 * so a re-read of an unchanged paper costs one small JSON read.
 */
import { createHash } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import pdfjs from 'pdfjs-dist/legacy/build/pdf.js'

export const TEXT_VERSION = 2

const CJK = /[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff]/

function isCjk(char) {
  return CJK.test(char)
}

function joinSegments(segments) {
  let out = ''
  let previous = ''
  for (const segment of segments) {
    const text = segment.replace(/\s+/g, ' ').trim()
    if (text === '') continue
    if (out !== '') {
      const hyphenated = out.endsWith('-') && /^[a-z]/.test(text)
      if (hyphenated) {
        out = out.slice(0, -1)
      } else if (!(isCjk(out.slice(-1)) && isCjk(text[0])) && !/^[,.;:!?)\]}]/.test(text)) {
        out += ' '
      }
    }
    out += text
    previous = text
  }
  void previous
  return out.trim()
}

function groupLines(items) {
  const sorted = items
    .filter((item) => typeof item.str === 'string' && item.str.trim() !== '')
    .map((item) => {
      const transform = item.transform
      const height = Math.abs(transform[3]) || item.height || 10
      return {
        str: item.str,
        x: transform[4],
        y: transform[5],
        width: item.width || 0,
        height,
      }
    })
    .sort((a, b) => (Math.abs(a.y - b.y) < 2 ? a.x - b.x : b.y - a.y))

  const lines = []
  for (const item of sorted) {
    const line = lines[lines.length - 1]
    if (line !== undefined && Math.abs(line.y - item.y) <= Math.max(2, Math.min(line.height, item.height) * 0.5)) {
      line.items.push(item)
      line.height = Math.max(line.height, item.height)
      line.x = Math.min(line.x, item.x)
      continue
    }
    lines.push({ y: item.y, x: item.x, height: item.height, items: [item] })
  }

  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x)
    line.text = joinSegments(line.items.map((item) => item.str))
    line.size = Math.max(...line.items.map((item) => item.height))
    line.startX = line.items[0].x
  }
  return lines.filter((line) => line.text !== '')
}

/** The size most of the page's characters are set in. */
function bodySizeOf(lines) {
  const weights = new Map()
  for (const line of lines) {
    const size = Math.round(line.size * 2) / 2
    weights.set(size, (weights.get(size) ?? 0) + line.text.length)
  }
  let body = 10
  let best = -1
  for (const [size, weight] of weights) {
    if (weight > best) {
      best = weight
      body = size
    }
  }
  return body
}

/**
 * Drop glyphs that are not running text: superscript markers, figure labels and
 * other tiny type. Small type that still carries a sentence (a caption) stays.
 */
function keepForReading(line, bodySize) {
  if (line.size >= bodySize * 0.9) return true
  return line.text.replace(/\s+/g, '').length >= 30
}

/**
 * Split a page's lines into reading-order columns.
 *
 * A two-column paper used to alternate left/right lines, so every line started
 * a new "paragraph" and the translation read as disconnected fragments. Lines
 * are clustered by their start x; a wide empty gutter with enough lines on both
 * sides means columns, which are then read top-to-bottom one after another.
 */
function splitColumns(lines, pageWidth) {
  if (lines.length < 8) return [lines]
  const buckets = new Map()
  for (const line of lines) {
    const bucket = Math.round(line.startX / 12) * 12
    buckets.set(bucket, (buckets.get(bucket) ?? 0) + 1)
  }
  const centers = [...buckets.entries()].sort((a, b) => a[0] - b[0])
  let gapAt = -1
  let gapSize = 0
  for (let index = 1; index < centers.length; index += 1) {
    const gap = centers[index][0] - centers[index - 1][0]
    if (gap > gapSize) {
      gapSize = gap
      gapAt = index
    }
  }
  if (gapAt < 0 || gapSize < pageWidth * 0.12) return [lines]
  const left = centers.slice(0, gapAt)
  const right = centers.slice(gapAt)
  const leftCount = left.reduce((sum, [, count]) => sum + count, 0)
  const rightCount = right.reduce((sum, [, count]) => sum + count, 0)
  if (leftCount < lines.length * 0.2 || rightCount < lines.length * 0.2) return [lines]
  const boundary = (left[left.length - 1][0] + right[0][0]) / 2
  return [
    lines.filter((line) => line.startX < boundary),
    lines.filter((line) => line.startX >= boundary),
  ]
}

function blocksForColumn(lines, page, blocks) {
  let current = null
  for (const line of lines.slice().sort((a, b) => b.y - a.y)) {
    const previous = current
    const gap = previous === null ? 0 : previous.y - line.y
    const startNew =
      previous === null ||
      gap > Math.max(previous.size, line.size) * 1.55 ||
      Math.abs(line.startX - previous.startX) > Math.max(14, line.size * 1.6) ||
      Math.abs(line.size - previous.size) > 1.2

    if (startNew) {
      current = {
        id: `p${page}b${blocks.length}`,
        page,
        x: Math.round(line.startX * 10) / 10,
        y: Math.round(line.y * 10) / 10,
        size: Math.round(line.size * 10) / 10,
        lines: [line.text],
      }
      blocks.push(current)
      continue
    }
    current.lines.push(line.text)
    current.y = Math.round(line.y * 10) / 10
  }
}

function groupBlocks(lines, page, pageWidth) {
  const bodySize = bodySizeOf(lines)
  const readable = lines.filter((line) => keepForReading(line, bodySize))
  const blocks = []
  for (const column of splitColumns(readable, pageWidth)) blocksForColumn(column, page, blocks)
  return blocks
    .map((block) => ({
      id: block.id,
      page: block.page,
      x: block.x,
      y: block.y,
      size: block.size,
      text: joinSegments(block.lines),
    }))
    .filter((block) => /[A-Za-z\u3400-\u9fff]/.test(block.text) || block.text.length > 20)
}

function dropPageFurniture(lines, pageHeight) {
  return lines.filter((line) => {
    if (!/^\d{1,4}$/.test(line.text)) return true
    return line.y > pageHeight * 0.1 && line.y < pageHeight * 0.9
  })
}

export async function extract(filePath) {
  const data = new Uint8Array(await fsp.readFile(filePath))
  const document = await pdfjs.getDocument({
    data,
    isEvalSupported: false,
    useSystemFonts: false,
    disableFontFace: true,
    useWorkerFetch: false,
  }).promise

  try {
    const pages = []
    let characters = 0
    for (let number = 1; number <= document.numPages; number += 1) {
      const page = await document.getPage(number)
      const viewport = page.getViewport({ scale: 1 })
      const content = await page.getTextContent()
      const lines = groupLines(content.items)
      const blocks = groupBlocks(dropPageFurniture(lines, viewport.height), number, viewport.width)
      for (const block of blocks) characters += block.text.length
      pages.push({
        page: number,
        width: Math.round(viewport.width),
        height: Math.round(viewport.height),
        blocks,
      })
      page.cleanup()
    }
    return {
      version: TEXT_VERSION,
      pages,
      characters,
      scanned: characters < 40,
    }
  } finally {
    await document.destroy()
  }
}

function cacheKey(relative, stat) {
  return createHash('sha1')
    .update(`${relative}\u0000${stat.size}\u0000${Math.trunc(stat.mtimeMs)}`)
    .digest('hex')
    .slice(0, 24)
}

export function cacheDir(libraryDir) {
  return path.join(libraryDir, '.paper-reader', 'text')
}

/**
 * Read (and cache) the text of one library PDF.
 * @returns {Promise<{version:number,pages:Array,characters:number,scanned:boolean,source:{path:string,size:number,mtimeMs:number},cached:boolean}>}
 */
export async function loadPaperText(libraryDir, relative) {
  const filePath = path.resolve(libraryDir, relative)
  const stat = await fsp.stat(filePath)
  const key = cacheKey(relative, stat)
  const target = path.join(cacheDir(libraryDir), `${key}.json`)

  try {
    const cached = JSON.parse(await fsp.readFile(target, 'utf8'))
    if (cached?.version === TEXT_VERSION) return { ...cached, cached: true }
  } catch {
    // cache miss or unreadable cache: extract below
  }

  const result = await extract(filePath)
  const payload = {
    ...result,
    source: { path: relative, size: stat.size, mtimeMs: stat.mtimeMs },
  }
  try {
    await fsp.mkdir(path.dirname(target), { recursive: true })
    await fsp.writeFile(target, JSON.stringify(payload), 'utf8')
  } catch {
    // A read-only library still serves text for this request.
  }
  return { ...payload, cached: false }
}

/** Concatenated plain text of a paper, page by page. */
export function plainText(text, options = {}) {
  const separator = options.pageSeparator ?? '\n\n'
  return text.pages
    .map((page) => page.blocks.map((block) => block.text).join('\n'))
    .join(separator)
    .trim()
}
