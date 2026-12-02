/**
 * Full-text search across the library.
 *
 * The library list only filters the names it has already loaded; a reader who
 * remembers a phrase ("that paper said test-time training…") needs the extracted
 * text. Extraction is cached per PDF (`text.js`), so a repeat search is cheap and
 * a first search pays one extraction per paper. The walk stops at a result limit
 * or a time budget so a large library cannot hang the request.
 */
import { listLibrary } from './library.js'
import { loadPaperText } from './text.js'

/** One matching block, with a little context around the match. */
export function snippet(text, query, radius = 60) {
  const haystack = text.toLowerCase()
  const index = haystack.indexOf(query.toLowerCase())
  if (index < 0) return text.slice(0, radius * 2).trim()
  const start = Math.max(0, index - radius)
  const end = Math.min(text.length, index + query.length + radius)
  const body = text.slice(start, end).replace(/\s+/g, ' ').trim()
  return `${start > 0 ? '…' : ''}${body}${end < text.length ? '…' : ''}`
}

/**
 * @returns {Promise<{results: Array<{path:string,name:string,page:number,snippet:string}>,
 *          scanned: number, total: number, truncated: boolean}>}
 */
export async function searchLibrary(libraryDir, query, options = {}) {
  const needle = String(query ?? '').trim()
  if (needle.length < 2) {
    return { results: [], scanned: 0, total: 0, truncated: false }
  }
  const library = await listLibrary(libraryDir)
  const limit = options.limit ?? 60
  const perPaper = options.perPaper ?? 6
  const deadline = Date.now() + (options.timeBudgetMs ?? 8000)
  const results = []
  let scanned = 0
  let truncated = false

  for (const paper of library.papers) {
    if (results.length >= limit || Date.now() > deadline) {
      truncated = true
      break
    }
    let text
    try {
      text = await loadPaperText(libraryDir, paper.id)
    } catch {
      continue
    }
    if (text.scanned) continue
    scanned += 1
    let taken = 0
    for (const page of text.pages) {
      if (taken >= perPaper || results.length >= limit) break
      // One hit per page keeps a single dense paper from filling the list.
      for (const block of page.blocks) {
        if (!block.text.toLowerCase().includes(needle.toLowerCase())) continue
        results.push({
          path: paper.id,
          name: paper.displayName ?? paper.name,
          page: page.page,
          snippet: snippet(block.text, needle),
        })
        taken += 1
        break
      }
    }
  }
  if (results.length >= limit) truncated = true
  return { results, scanned, total: library.papers.length, truncated }
}
