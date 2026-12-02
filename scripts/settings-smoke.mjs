/**
 * Offline smoke test for settings (length policy) and display-name renaming.
 *
 * Settings must clamp out-of-range values, merge partial patches, and actually
 * change the chat context mode. Renaming must not touch files on disk.
 */
import assert from 'node:assert/strict'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { apply } from '../index.js'
import { freshScratch } from './scratch.mjs'

const libraryDir = await freshScratch('settings')
const source = path.resolve('C:\\Users\\T14\\Desktop\\Papers')
const pdf = (await fsp.readdir(source)).find((name) => name.toLowerCase().endsWith('.pdf'))
assert.ok(pdf, 'a sample PDF must exist in the workspace')
await fsp.copyFile(path.join(source, pdf), path.join(libraryDir, pdf))
await fsp.mkdir(path.join(libraryDir, 'topic'), { recursive: true })
await fsp.copyFile(path.join(source, pdf), path.join(libraryDir, 'topic', pdf))

const routes = []
const requests = []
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
    if (name === 'llm') {
      return {
        async resolveModelInfo() {
          return { provider: 'fake', id: 'fake-1', name: 'Fake' }
        },
        stream(options) {
          requests.push(options)
          return (async function* stream() {
            yield { type: 'text-delta', index: 0, text: 'ok' }
            yield { type: 'finish', reason: { kind: 'stop' } }
          })()
        },
      }
    }
    if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'fake', model: 'fake-1' }) }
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
const postJson = (endpoint, body) =>
  get(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

const initial = await (await get('/settings')).json()
assert.equal(initial.ok, true)
assert.equal(initial.settings.chat.selectionChars, 6000)
assert.equal(initial.settings.chat.contextBudgetTokens, 42000)
assert.equal(initial.settings.chat.notesChars, 2000)
assert.equal(initial.defaults.chat.historyTurns, 8)

// Out-of-range values are clamped, not rejected.
const clamped = await (
  await postJson('/settings', {
    chat: { selectionChars: 999_999, historyTurns: 0, historyChars: 1, notesChars: 1, contextBudgetTokens: 10 },
  })
).json()
assert.equal(clamped.ok, true)
assert.equal(clamped.settings.chat.selectionChars, 50_000)
assert.equal(clamped.settings.chat.historyTurns, 1)
assert.equal(clamped.settings.chat.historyChars, 500)
assert.equal(clamped.settings.chat.notesChars, 200)
assert.equal(clamped.settings.chat.contextBudgetTokens, 4000)
assert.equal(clamped.settings.chat.historyTurnChars, 1200, 'untouched fields keep their value')

// A partial patch merges onto what is stored.
const merged = await (await postJson('/settings', { chat: { historyTurns: 12 } })).json()
assert.equal(merged.settings.chat.historyTurns, 12)
assert.equal(merged.settings.chat.selectionChars, 50_000, 'previous value survives')

// Typesetting overrides for the Chinese edition clamp like the length policy;
// zero and empty mean "leave the LaTeX bundle's own defaults alone".
const fontSaved = await (
  await postJson('/settings', { font: { family: 'Sarasa Song', bold: 'SimHei', boldFactor: 9, linespread: 0.5 } })
).json()
assert.equal(fontSaved.settings.font.family, 'Sarasa Song')
assert.equal(fontSaved.settings.font.bold, 'SimHei')
assert.equal(fontSaved.settings.font.boldFactor, 5)
assert.equal(fontSaved.settings.font.linespread, 1)
const fontCleared = await (await postJson('/settings', { font: { family: '', bold: '', boldFactor: 0, linespread: 0 } })).json()
assert.equal(fontCleared.settings.font.family, '')
assert.equal(fontCleared.settings.font.boldFactor, 0)
assert.equal(fontCleared.settings.font.linespread, 0)
assert.equal(fontCleared.settings.chat.historyTurns, 12, 'the chat policy is untouched by a font patch')

// Saved notes travel with the question; the total is capped by `notesChars`.
await postJson('/notes/add', { path: pdf, page: 4, text: 'policy gradient estimator', note: '这个估计量看起来有偏' })
await postJson('/settings', { chat: { notesChars: 200 } })
await (
  await get(`/chat?path=${encodeURIComponent(pdf)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ q: '我的笔记里说对了吗？' }),
  })
).text()
const withNotes = requests.at(-1).messages[0].content[0].text
assert.ok(withNotes.includes('<notes>'), 'saved notes are sent with the question')
assert.ok(withNotes.includes('p.4'), 'the note carries its page')
assert.ok(withNotes.includes('看起来有偏'), 'the note body reaches the model')

// A tiny budget must switch the chat to retrieval mode for the long paper.
const chatReply = await get(`/chat?path=${encodeURIComponent(pdf)}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ q: 'What is it about?' }),
})
assert.equal(chatReply.status, 200)
await chatReply.text()
assert.ok(requests.length >= 1, 'the model was called')
const message = requests[0].messages[0].content[0].text
assert.match(message, /Relevant passages/, 'retrieval mode was used')

// A large budget restores full-text mode.
await postJson('/settings', { chat: { contextBudgetTokens: 200_000 } })
await (
  await get(`/chat?path=${encodeURIComponent(pdf)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ q: 'What is it about?' }),
  })
).text()
const full = requests.at(-1).messages[0].content[0].text
assert.ok(full.includes('[[p.1]]'), 'full text mode includes page markers')

// Display names: rename the paper and its folder, files stay untouched.
const paperRename = await (await postJson('/rename', { kind: 'paper', path: pdf, name: '我的论文' })).json()
assert.equal(paperRename.ok, true)
assert.equal(paperRename.displayName, '我的论文')
let listing = await (await get('/library')).json()
assert.equal(listing.papers.find((paper) => paper.id === pdf).displayName, '我的论文')

const folderRename = await (await postJson('/rename', { kind: 'folder', path: 'topic', name: '主题' })).json()
assert.equal(folderRename.ok, true)
listing = await (await get('/library')).json()
assert.equal(listing.folders.find((folder) => folder.path === 'topic').displayName, '主题')
assert.ok(await fsp.stat(path.join(libraryDir, 'topic', pdf)).then(() => true))

const badRename = await postJson('/rename', { kind: 'paper', path: '../escape.pdf', name: 'x' })
assert.equal(badRename.status, 400)

await fsp.rm(libraryDir, { recursive: true, force: true })
console.log(
  `settings smoke ok: clamped budget=${clamped.settings.chat.contextBudgetTokens}, rename paper+folder, retrieval/full modes`,
)
