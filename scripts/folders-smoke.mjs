/**
 * Offline smoke test for the library features added after the first release:
 * folder creation (empty folders stay visible), moving a paper with its chat and
 * notes, deleting folders, editing a note, and the display label of the library
 * folder.
 */
import assert from 'node:assert/strict'
import { promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../index.js'

const libraryDir = path.join(os.tmpdir(), 'dsh-paper-panel-tests', 'folders')
await fsp.rm(libraryDir, { recursive: true, force: true })
await fsp.mkdir(libraryDir, { recursive: true })
await fsp.writeFile(path.join(libraryDir, 'sample.pdf'), '%PDF-1.4\n% test\n')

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
assert.ok(web, 'a prefix resource route must be registered')

const request = (endpoint, init) => web.resource(new Request(`http://127.0.0.1:1/paper-reader${endpoint}`, init))
const getJson = async (endpoint, init) => {
  const response = await request(endpoint, init)
  return { status: response.status, body: await response.json() }
}
const postJson = (endpoint, payload) =>
  getJson(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })

// The sidebar shows `~/…` instead of the absolute path.
const info = await getJson('/library-dir')
assert.equal(info.status, 200)
assert.equal(info.body.libraryDir, libraryDir)
assert.ok(info.body.defaultDir.endsWith(path.join('Documents', 'DSH Papers')), 'default folder is <home>/Documents/DSH Papers')
assert.ok(info.body.libraryLabel.startsWith('~/'), `label is home-relative: ${info.body.libraryLabel}`)

// An empty folder exists as soon as it is created, before it holds anything.
const created = await postJson('/folders', { name: '扩散模型' })
assert.equal(created.status, 200, JSON.stringify(created.body))
assert.equal(created.body.path, '扩散模型')
let listing = (await getJson('/library')).body
assert.deepEqual(
  listing.folders.map((folder) => [folder.path, folder.count]),
  [['扩散模型', 0]],
  'the empty folder is listed with a zero count',
)
assert.ok(await fsp.stat(path.join(libraryDir, '扩散模型')).then(() => true, () => false), 'the directory exists on disk')

// Nested names use `/`, and each segment is sanitized.
const nested = await postJson('/folders', { name: 'a/b:c' })
assert.equal(nested.status, 200)
assert.equal(nested.body.path, 'a/b c')

// Notes can be edited after they were saved.
const added = await postJson('/notes/add', { path: 'sample.pdf', page: 3, text: 'selected words', note: '# drafts' })
assert.equal(added.status, 200)
const noteId = added.body.note.id
const edited = await postJson('/notes/edit', { path: 'sample.pdf', id: noteId, note: '## rewritten\n\n| a | b |' })
assert.equal(edited.status, 200)
assert.equal(edited.body.note.note, '## rewritten\n\n| a | b |')
assert.equal(edited.body.note.page, 3, 'the page survives an edit')

// Moving a paper keeps its notes (they are keyed by the path hash).
import { createHash } from 'node:crypto'
const revisionKey = (relative, stat) =>
  createHash('sha1').update(`${relative}\u0000${stat.size}\u0000${Math.trunc(stat.mtimeMs)}`).digest('hex').slice(0, 24)
const before = await fsp.stat(path.join(libraryDir, 'sample.pdf'))
await fsp.mkdir(path.join(libraryDir, '.paper-reader', 'translation'), { recursive: true })
await fsp.writeFile(
  path.join(libraryDir, '.paper-reader', 'translation', `${revisionKey('sample.pdf', before)}.pdf`),
  '%PDF- translated',
)

const moved = await postJson('/move', { path: 'sample.pdf', dir: '扩散模型' })
assert.equal(moved.status, 200, JSON.stringify(moved.body))
assert.equal(moved.body.moved, true)
assert.equal(moved.body.id, '扩散模型/sample.pdf')
let notes = (await getJson('/notes?path=' + encodeURIComponent('扩散模型/sample.pdf'))).body
assert.equal(notes.notes.length, 1, 'notes follow the paper')
assert.equal(notes.notes[0].note, '## rewritten\n\n| a | b |')
assert.equal((await getJson('/notes?path=' + encodeURIComponent('sample.pdf'))).body.notes.length, 0)
assert.equal(await fsp.stat(path.join(libraryDir, '扩散模型', 'sample.pdf')).then(() => true, () => false), true)

// The optional Chinese edition export is named after the path + size + mtime, so
// it follows the file too.
const after = await fsp.stat(path.join(libraryDir, '扩散模型', 'sample.pdf'))
assert.equal(
  await fsp
    .stat(path.join(libraryDir, '.paper-reader', 'translation', `${revisionKey('扩散模型/sample.pdf', after)}.pdf`))
    .then(() => true, () => false),
  true,
  'the translated PDF follows a moved paper',
)

listing = (await getJson('/library')).body
assert.deepEqual(listing.papers.map((paper) => paper.id), ['扩散模型/sample.pdf'])
assert.equal(listing.folders.find((folder) => folder.path === '扩散模型').count, 1)

// A folder that still holds a paper cannot be deleted.
const refused = await postJson('/folders/delete', { path: '扩散模型' })
assert.equal(refused.status, 400)

// Back to the root, then the folder can go.
const back = await postJson('/move', { path: '扩散模型/sample.pdf', dir: '' })
assert.equal(back.status, 200)
assert.equal(back.body.id, 'sample.pdf')
const removed = await postJson('/folders/delete', { path: '扩散模型' })
assert.equal(removed.status, 200)
assert.equal(await fsp.stat(path.join(libraryDir, '扩散模型')).then(() => true, () => false), false)

// A display name for a folder is metadata only; the directory keeps its name.
const renamed = await postJson('/rename', { kind: 'folder', path: 'a/b c', name: '分类 B' })
assert.equal(renamed.status, 200)
listing = (await getJson('/library')).body
assert.equal(listing.folders.find((folder) => folder.path === 'a/b c').displayName, '分类 B')

// `..` segments are dropped, so a folder name can never leave the library.
const escape = await postJson('/move', { path: 'sample.pdf', dir: '../../outside' })
assert.equal(escape.status, 200)
assert.equal(escape.body.id, 'outside/sample.pdf')
assert.equal((await postJson('/move', { path: '..\\..\\win.ini', dir: '' })).status, 400)

await fsp.rm(libraryDir, { recursive: true, force: true })
console.log('folders smoke ok: create/move/notes-edit/delete + home-relative label')
