/**
 * Offline checks for chat model profiles.
 *
 * A fake `llm` service stands in for the real adapters: it advertises one
 * provider and one model, so the assertions can prove that `/models` reports the
 * DSH default, that a saved profile is remembered and can be activated, and that
 * `/chat` really switches the route it streams with.
 */
import assert from 'node:assert/strict'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { apply } from '../index.js'
import { freshScratch } from './scratch.mjs'

const workspace = 'C:\\Users\\T14\\Desktop\\Papers'
const sample = (await fsp.readdir(workspace)).find((name) => name.toLowerCase().endsWith('.pdf'))
assert.ok(sample, 'a sample PDF must exist in the workspace')

const libraryDir = await freshScratch('models')
const paper = 'sample-paper.pdf'
await fsp.copyFile(path.join(workspace, sample), path.join(libraryDir, paper))

const streams = []
function fakeLlm() {
  return {
    listProviders: () => [{ id: 'fake', name: 'Fake API' }],
    async listModels() {
      return [{ provider: 'fake', id: 'fake-1', name: 'Fake One' }]
    },
    async resolveModelInfo(provider, model) {
      return {
        provider,
        id: model,
        name: 'Fake One',
        reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }], defaultEffort: 'low' },
      }
    },
    stream(options) {
      streams.push({ provider: options.provider, model: options.model })
      return (async function* stream() {
        yield { type: 'text-delta', index: 0, text: 'answer' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
}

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
    if (name === 'llm') return fakeLlm()
    if (name === 'agentDefaultModel') {
      return { currentSelection: () => ({ provider: 'fake', model: 'fake-1', reasoningEffort: 'low' }) }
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
const call = (endpoint, init) => web.resource(new Request(`http://127.0.0.1:1/paper-reader${endpoint}`, init))

const overview = await (await call('/models')).json()
assert.equal(overview.ok, true)
assert.equal(overview.default.name, 'Fake One', 'the DSH default is reported')
assert.equal(overview.default.reasoningEffort, 'low')
assert.deepEqual(overview.providers, [{ id: 'fake', name: 'Fake API' }])
assert.equal(overview.profiles.length, 0)
assert.equal(overview.activeId, '')
assert.equal(overview.active, null)
console.log(`default: ${overview.default.provider} · ${overview.default.name}`)

const providerModels = await (await call('/models?provider=fake')).json()
assert.equal(providerModels.models[0].id, 'fake-1')

const info = await (await call('/models?provider=fake&model=fake-1')).json()
assert.equal(info.info.name, 'Fake One')
assert.equal(info.info.efforts.length, 2)

// Saving a profile keeps it, without changing the default selection.
const saved = await (
  await call('/models', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      profiles: [{ label: 'Cheap chat', provider: 'fake', model: 'fake-1', reasoningEffort: 'high' }],
    }),
  })
).json()
assert.equal(saved.ok, true)
assert.equal(saved.profiles.length, 1)
assert.equal(saved.profiles[0].label, 'Cheap chat')
assert.equal(saved.profiles[0].name, 'Fake One')
assert.equal(saved.activeId, '', 'saving a profile does not activate it')
const profileId = saved.profiles[0].id

const activated = await (
  await call('/models', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ activeId: profileId }),
  })
).json()
assert.equal(activated.activeId, profileId)
assert.equal(activated.active.label, 'Cheap chat')

const stored = JSON.parse(await fsp.readFile(path.join(libraryDir, '.paper-reader', 'settings.json'), 'utf8'))
assert.equal(stored.models.activeId, profileId, 'the choice is stored beside the library')

// `/chat` now uses the profile's route, and its effort is validated through the
// same `resolveModelInfo` the adapters expose.
const chat = await call(`/chat?path=${encodeURIComponent(paper)}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ q: 'What is this paper about?', sel: '' }),
})
assert.equal(chat.status, 200)
const text = await chat.text()
assert.ok(text.includes('"meta"'), `chat must stream its meta frame: ${text.slice(0, 120)}`)
const meta = JSON.parse(text.split('\n').find((line) => line.startsWith('data: ') && line.includes('"meta"')).slice(6))
assert.equal(meta.meta.provider, 'fake')
assert.equal(meta.meta.model, 'fake-1')
assert.equal(meta.meta.reasoningEffort, 'high')
assert.equal(streams.at(-1).provider, 'fake')
console.log(`chat routed through ${streams.at(-1).provider}/${streams.at(-1).model} at effort ${meta.meta.reasoningEffort}`)

// Invalid profiles are dropped and a dangling active id falls back to the default.
const cleaned = await (
  await call('/models', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ profiles: [{ label: 'broken' }], activeId: 'nope' }),
  })
).json()
assert.equal(cleaned.profiles.length, 0)
assert.equal(cleaned.activeId, '')
assert.equal(cleaned.active, null)

// Back to the DSH default: the route follows the selection again.
const back = await (
  await call('/models', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ activeId: '' }),
  })
).json()
assert.equal(back.activeId, '')
assert.equal(back.default.model, 'fake-1')

console.log('models smoke test ok')
