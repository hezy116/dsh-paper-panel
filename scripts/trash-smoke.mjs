/**
 * Offline smoke test for the plugin trash: delete moves the file, the manifest
 * lists it, restore puts it back (renaming on collision), bad paths are refused.
 */
import assert from 'node:assert/strict'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { apply } from '../index.js'
import { freshScratch } from './scratch.mjs'

const libraryDir = await freshScratch('trash')
const source = path.resolve('C:\\Users\\T14\\Desktop\\Papers')
const pdf = (await fsp.readdir(source)).find((name) => name.toLowerCase().endsWith('.pdf'))
assert.ok(pdf, 'a sample PDF must exist in the workspace')
await fsp.copyFile(path.join(source, pdf), path.join(libraryDir, pdf))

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
const get = (endpoint, init) => web.resource(new Request(`http://127.0.0.1:1/paper-reader${endpoint}`, init))
const post = (endpoint, body) =>
  get(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

assert.equal((await (await get('/trash')).json()).items.length, 0)

const deleted = await (await post('/delete', { path: pdf })).json()
assert.equal(deleted.ok, true)
assert.ok(deleted.id)
await assert.rejects(fsp.stat(path.join(libraryDir, pdf)), 'the file left its old place')
const trashed = await (await get('/trash')).json()
assert.equal(trashed.items.length, 1)
assert.equal(trashed.items[0].original, pdf)

const listing = await (await get('/library')).json()
assert.equal(listing.papers.length, 0, 'the library no longer lists it')

// Restore while a file already occupies the original name.
await fsp.copyFile(path.join(source, pdf), path.join(libraryDir, pdf))
const restored = await (await post('/restore', { id: deleted.id })).json()
assert.equal(restored.ok, true)
assert.notEqual(restored.restored, pdf, 'restore picks a free name instead of overwriting')
assert.ok(await fsp.stat(path.join(libraryDir, restored.restored)).then(() => true))
const after = await (await get('/library')).json()
assert.equal(after.papers.length, 2)
assert.equal((await (await get('/trash')).json()).items.length, 0)

const badDelete = await post('/delete', { path: '../escape.pdf' })
assert.equal(badDelete.status, 400)
const badRestore = await post('/restore', { id: 'nope' })
assert.equal(badRestore.status, 400)

await fsp.rm(libraryDir, { recursive: true, force: true })
console.log(`trash smoke ok: deleted -> ${deleted.id}, restored as ${restored.restored}`)
