/**
 * Offline check of full-text search across the library.
 *
 * The library list only filters the names it already loaded; `/search` reads the
 * extracted text, so the assertion is that a phrase from the paper finds hits
 * with a page and a snippet, and that short queries stay cheap.
 */
import assert from 'node:assert/strict'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { apply } from '../index.js'
import { freshScratch } from './scratch.mjs'

const workspace = 'C:\\Users\\T14\\Desktop\\Papers'
const sample = (await fsp.readdir(workspace)).find((name) => name.toLowerCase().endsWith('.pdf'))
assert.ok(sample, 'a sample PDF must exist in the workspace')

const libraryDir = await freshScratch('search')
const papers = { 'alpha.pdf': 'Alpha Paper', 'nested/beta.pdf': 'Beta Paper' }
for (const name of Object.keys(papers)) {
  const target = path.join(libraryDir, name)
  await fsp.mkdir(path.dirname(target), { recursive: true })
  await fsp.copyFile(path.join(workspace, sample), target)
}
await fsp.mkdir(path.join(libraryDir, '.paper-reader'), { recursive: true })
await fsp.writeFile(
  path.join(libraryDir, '.paper-reader', 'library.json'),
  JSON.stringify({
    version: 1,
    papers: { 'alpha.pdf': { displayName: papers['alpha.pdf'] }, 'nested/beta.pdf': { displayName: papers['nested/beta.pdf'] } },
    folders: {},
  }),
  'utf8',
)

const routes = []
const ctx = {
  get(name) {
    if (name === 'webServer') {
      return {
        register(route) {
          routes.push(route)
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

apply(ctx, { libraryDir })
const web = routes.find((route) => route.kind === 'prefix')
const call = (endpoint) => web.resource(new Request(`http://127.0.0.1:1/paper-reader${endpoint}`))

const hit = await (await call('/search?q=training')).json()
assert.equal(hit.ok, true)
assert.ok(hit.results.length > 0, 'the paper mentions training')
assert.equal(hit.total, 2)
assert.equal(hit.scanned, 2, 'both papers were scanned')
assert.ok(hit.results.length <= 12, `at most 6 hits per paper, got ${hit.results.length}`)
assert.equal(hit.truncated, false, 'two small papers fit in the limits')
const pages = new Set()
for (const result of hit.results) {
  assert.ok(Object.keys(papers).includes(result.path))
  assert.ok(Number.isInteger(result.page) && result.page >= 1)
  assert.ok(result.snippet.toLowerCase().includes('training'), `snippet has the match: ${result.snippet}`)
  assert.ok(result.name === papers[result.path], 'the display name is used')
  const key = `${result.path}#${result.page}`
  assert.ok(!pages.has(key), 'one hit per page')
  pages.add(key)
}
console.log(`search: ${hit.results.length} hits over ${hit.scanned} papers, first=${hit.results[0].path} p.${hit.results[0].page}`)
console.log(`snippet: ${hit.results[0].snippet.slice(0, 100)}`)

const short = await (await call('/search?q=a')).json()
assert.equal(short.ok, true)
assert.equal(short.results.length, 0, 'a one-letter query is not searched')
assert.equal(short.scanned, 0)

const none = await (await call('/search?q=zzzznotinthepaper')).json()
assert.equal(none.ok, true)
assert.equal(none.results.length, 0)

const empty = await (await call('/search')).json()
assert.equal(empty.ok, true)
assert.equal(empty.results.length, 0)

await fsp.rm(libraryDir, { recursive: true, force: true })
console.log('search smoke test ok')
