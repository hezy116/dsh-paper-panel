/**
 * Coarse performance checks for the two boundaries the panel never measured:
 * a long PDF (text extraction) and a large library (directory scan).
 *
 * These are smoke-level numbers, not benchmarks: they catch an accidental
 * O(pages²) or a full-library extract on every scan. Run with `node
 * scripts/perf-smoke.mjs`; it builds its own throwaway libraries.
 */
import assert from 'node:assert/strict'
import { promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { apply } from '../index.js'

const roots = []

async function makePdf(pages, words) {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (let index = 1; index <= pages; index += 1) {
    const page = doc.addPage([612, 792])
    page.drawText(`Page ${index} — ${words}`, { x: 48, y: 740, size: 11, font })
  }
  return doc.save()
}

/** Apply the plugin against one library and return its request helper. */
async function serve(libraryDir, endpoint, init) {
  // Each library gets its own registration: a shared ctx would resolve the first
  // apply's captured directory for every later request.
  const freshRoutes = []
  const freshCtx = {
    get(name) {
      if (name === 'webServer') {
        return {
          register(route) {
            freshRoutes.push(route)
            return () => {}
          },
        }
      }
      return undefined
    },
    effect(effect) {
      return effect()
    },
    logger: { info() {}, warn() {} },
  }
  apply(freshCtx, { libraryDir })
  const web = freshRoutes.find((route) => route.kind === 'prefix')
  assert.ok(web, 'the prefix route is registered')
  return web.resource(new Request(`http://127.0.0.1:1/paper-reader${endpoint}`, init))
}

const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'paper-panel-perf-'))
try {
  // One long paper: extraction and one-page-anchored search.
  const longDir = path.join(root, 'long')
  await fsp.mkdir(longDir, { recursive: true })
  const longPdf = await makePdf(120, 'attention transformer gradient estimator convergence bound')
  await fsp.writeFile(path.join(longDir, 'long.pdf'), longPdf)

  const textStart = performance.now()
  const textResponse = await serve(longDir, '/text?path=long.pdf')
  const textMs = performance.now() - textStart
  const textBody = await textResponse.json()
  assert.equal(textBody.ok, true)
  assert.equal(textBody.pages, 120)
  console.log(`long pdf: ${textBody.pages} pages, ${textBody.characters} chars in ${Math.round(textMs)} ms`)

  const searchStart = performance.now()
  const searchResponse = await serve(longDir, '/search?q=gradient')
  const searchMs = performance.now() - searchStart
  const searchBody = await searchResponse.json()
  assert.equal(searchBody.ok, true)
  assert.ok(searchBody.results.length >= 1)
  console.log(`long pdf search: ${searchBody.results.length} hits in ${Math.round(searchMs)} ms`)

  // Many papers: the scan must stay a directory listing, not an extraction.
  const manyDir = path.join(root, 'many')
  await fsp.mkdir(manyDir, { recursive: true })
  const onePage = await makePdf(1, 'one page')
  for (let index = 0; index < 400; index += 1) {
    await fsp.writeFile(path.join(manyDir, `paper-${String(index).padStart(3, '0')}.pdf`), onePage)
  }
  const listStart = performance.now()
  const listResponse = await serve(manyDir, '/library')
  const listMs = performance.now() - listStart
  const listBody = await listResponse.json()
  assert.equal(listBody.ok, true)
  assert.equal(listBody.papers.length, 400)
  console.log(`library scan: ${listBody.papers.length} papers in ${Math.round(listMs)} ms`)

  assert.ok(textMs < 90_000, `long-paper extraction took ${Math.round(textMs)} ms`)
  assert.ok(listMs < 5_000, `library scan took ${Math.round(listMs)} ms`)
  console.log('perf smoke ok')
} finally {
  await fsp.rm(root, { recursive: true, force: true })
}
