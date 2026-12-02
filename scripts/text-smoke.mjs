/**
 * Offline check: extract text from real library PDFs and verify the cache.
 */
import assert from 'node:assert/strict'
import { TEXT_VERSION, loadPaperText, plainText } from '../src/host/text.js'

const libraryDir = 'C:\\Users\\T14\\Desktop\\Papers'
const relative = 'Unlocking Test-Time Training in Vision.pdf'

const started = performance.now()
const text = await loadPaperText(libraryDir, relative)
const firstMs = Math.round(performance.now() - started)

assert.equal(text.version, TEXT_VERSION)
assert.ok(text.pages.length >= 5, `expected pages, got ${text.pages.length}`)
assert.ok(text.characters > 5000, `expected substantial text, got ${text.characters}`)
assert.equal(text.scanned, false)
assert.ok(text.source.size > 0)

const blocks = text.pages.flatMap((page) => page.blocks)
assert.ok(blocks.length > 20)
assert.ok(blocks.every((block) => typeof block.id === 'string' && block.id.length > 0))
assert.ok(blocks.some((block) => /Unlocking|Test-Time|training/i.test(block.text)))

const second = await loadPaperText(libraryDir, relative)
assert.equal(second.cached, true, 'a second read should hit the cache')
assert.equal(second.characters, text.characters)

const flat = plainText(text)
assert.ok(flat.length > text.characters / 2)

console.log(`text smoke ok: ${text.pages.length} pages, ${text.characters} chars, ${blocks.length} blocks, first read ${firstMs}ms`)
console.log('first page first blocks:')
for (const block of text.pages[0].blocks.slice(0, 4)) {
  console.log(`  [${block.id}] ${block.text.slice(0, 110)}`)
}
