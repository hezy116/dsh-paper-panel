/**
 * Offline smoke test for the streaming chat route.
 *
 * Uses a fake `llm` service that emits reasoning deltas, answer deltas, usage
 * and a finish chunk, then asserts that the SSE route forwards every step in
 * order and stores the finished turn (including the reasoning) in the chat file.
 * Writes only into a scratch directory outside the user's library.
 */
import assert from 'node:assert/strict'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { apply } from '../index.js'
import { freshScratch } from './scratch.mjs'

const libraryDir = await freshScratch('chat-stream')
const source = path.resolve('C:\\Users\\T14\\Desktop\\Papers')
const pdf = (await fsp.readdir(source)).find((name) => name.toLowerCase().endsWith('.pdf'))
assert.ok(pdf, 'a sample PDF must exist in the workspace')
await fsp.copyFile(path.join(source, pdf), path.join(libraryDir, pdf))

const requests = []
function fakeLlm(chunks) {
  return {
    async resolveModelInfo() {
      return { provider: 'fake', id: 'fake-1', name: 'Fake', reasoning: { efforts: [{ id: 'high' }, { id: 'low' }], defaultEffort: 'high' } }
    },
    stream(options) {
      requests.push(options)
      return (async function* stream() {
        for (const chunk of chunks) yield chunk
      })()
    },
  }
}

const chunks = [
  { type: 'block-start', index: 0, blockType: 'reasoning' },
  { type: 'reasoning-delta', index: 0, text: 'First read the abstract.' },
  { type: 'reasoning-delta', index: 0, text: ' Then the setup.' },
  { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'First read the abstract. Then the setup.' } },
  { type: 'block-start', index: 1, blockType: 'text' },
  { type: 'text-delta', index: 1, text: 'The paper studies ' },
  { type: 'text-delta', index: 1, text: 'test-time training [p.1].' },
  { type: 'usage', usage: { inputTokens: 900, outputTokens: 12, totalTokens: 912 } },
  { type: 'finish', reason: { kind: 'stop' } },
]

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
    if (name === 'llm') return fakeLlm(chunks)
    if (name === 'agentDefaultModel') {
      return { currentSelection: () => ({ provider: 'fake', model: 'fake-1', reasoningEffort: 'high' }) }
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

const response = await web.resource(
  new Request(`http://127.0.0.1:1/paper-reader/chat?path=${encodeURIComponent(pdf)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ q: 'What is it about?' }),
  }),
)
assert.equal(response.status, 200)
assert.match(response.headers.get('content-type') ?? '', /text\/event-stream/)

const reader = response.body.getReader()
const decoder = new TextDecoder()
const events = []
let buffer = ''
while (true) {
  const { done, value } = await reader.read()
  if (done) break
  buffer += decoder.decode(value, { stream: true })
  let index
  while ((index = buffer.indexOf('\n\n')) >= 0) {
    const frame = buffer.slice(0, index)
    buffer = buffer.slice(index + 2)
    for (const line of frame.split('\n')) {
      if (line.startsWith('data: ')) events.push(JSON.parse(line.slice(6)))
    }
  }
}

const phases = events.filter((event) => typeof event.phase === 'string').map((event) => event.phase)
assert.deepEqual(phases, ['reading', 'thinking', 'writing'], `unexpected phases: ${JSON.stringify(phases)}`)

const meta = events.find((event) => event.meta !== undefined)?.meta
assert.equal(meta.model, 'fake-1')
assert.equal(meta.provider, 'fake')
assert.ok(meta.pages > 0)
assert.ok(meta.contextTokens > 0)

const reasoning = events.map((event) => event.reasoning ?? '').join('')
assert.equal(reasoning, 'First read the abstract. Then the setup.')
const answer = events.map((event) => event.delta ?? '').join('')
assert.equal(answer, 'The paper studies test-time training [p.1].')

const usage = events.find((event) => event.usage !== undefined)?.usage
assert.equal(usage.totalTokens, 912)

const done = events.find((event) => event.done === true)
assert.equal(done.reason, 'stop')
assert.ok(events.some((event) => event.error !== undefined) === false, 'no error frame expected')

assert.equal(requests.length, 1)
assert.equal(requests[0].provider, 'fake')
assert.equal(requests[0].reasoningEffort, 'high', 'the supported reasoning effort is forwarded')
assert.match(JSON.stringify(requests[0].messages), /paper-text/)

/**
 * Regression: the second question must still be ONE user turn. Replaying the
 * earlier assistant turn as a Message lost the model metadata DSH requires and
 * made every follow-up question fail, so the transcript is plain text instead.
 */
async function ask(question, selection) {
  const reply = await web.resource(
    new Request(`http://127.0.0.1:1/paper-reader/chat?path=${encodeURIComponent(pdf)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ q: question, sel: selection }),
    }),
  )
  assert.equal(reply.status, 200)
  await reply.text()
}

await ask('And what method does it use?')
assert.equal(requests.length, 2, 'the follow-up question reaches the model')
const followUp = requests[1].messages
assert.equal(followUp.length, 1, 'a follow-up question is still a single user turn')
assert.equal(followUp[0].role, 'user')
assert.ok(
  followUp.every((message) => message.role !== 'assistant'),
  'no assistant Message is replayed',
)
const followUpText = followUp[0].content.map((part) => part.text).join('\n')
assert.match(followUpText, /<conversation-so-far>/)
assert.match(followUpText, /User: What is it about\?/)
assert.match(followUpText, /Assistant: The paper studies test-time training/)
assert.ok(
  followUpText.indexOf('<conversation-so-far>') < followUpText.indexOf('<question>'),
  'the transcript precedes the new question',
)

/**
 * Regression: a long selected passage used to travel in the query string and
 * made the request itself fail (HTTP 431). It now arrives in the POST body.
 */
const bigSelection = 'Q'.repeat(20_000)
await ask('Summarize the selected passage', bigSelection)
assert.equal(requests.length, 3, 'the third question reaches the model')
const thirdText = requests[2].messages
  .flatMap((message) => message.content.map((part) => part.text))
  .join('\n')
assert.ok(thirdText.includes('<selected-passage>'), 'the selection block is present')
assert.ok(
  !thirdText.includes(bigSelection),
  'the Host caps the passage at settings.chat.selectionChars (6000 by default)',
)
assert.ok(thirdText.includes('Q'.repeat(6000)), 'the cap keeps the beginning of the passage')

// Raising the limit lets the whole passage through.
await web.resource(
  new Request('http://127.0.0.1:1/paper-reader/settings', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat: { selectionChars: 30_000 } }),
  }),
)
await ask('Summarize the selected passage again', bigSelection)
const raised = requests.at(-1).messages
  .flatMap((message) => message.content.map((part) => part.text))
  .join('\n')
assert.ok(raised.includes(bigSelection), 'with a larger limit the whole 20k passage arrives')

// Notes carry their passage in the body as well.
const noteReply = await web.resource(
  new Request('http://127.0.0.1:1/paper-reader/notes/add', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path: pdf, page: 3, text: 'N'.repeat(6000), note: '长选区' }),
  }),
)
const noteBody = await noteReply.json()
assert.equal(noteBody.ok, true)
assert.equal(noteBody.note.page, 3)
assert.equal(noteBody.note.text.length, 4000, 'notes keep the stored cap')
const notesList = await (
  await web.resource(new Request(`http://127.0.0.1:1/paper-reader/notes?path=${encodeURIComponent(pdf)}`))
).json()
assert.equal(notesList.notes.length, 1)

// The finished turn is stored, reasoning included.
const chats = await (async () => {
  const route = routes.find((entry) => entry.kind === 'prefix')
  const reply = await route.resource(
    new Request(`http://127.0.0.1:1/paper-reader/chats?path=${encodeURIComponent(pdf)}`),
  )
  return reply.json()
})()
assert.equal(chats.ok, true)
const stored = chats.messages.at(-1)
assert.equal(stored.role, 'assistant')
assert.equal(stored.text, 'The paper studies test-time training [p.1].')
assert.equal(stored.reasoning, 'First read the abstract. Then the setup.')
assert.equal(stored.usage.totalTokens, 912)

// A failing model becomes an error frame rather than a hang.
const errorRoutes = []
const errorCtx = {
  get(name) {
    if (name === 'webServer') {
      return {
        register(route) {
          errorRoutes.push(route)
          return () => {}
        },
      }
    }
    if (name === 'llm') {
      return {
        stream() {
          return (async function* stream() {
            yield { type: 'text-delta', index: 1, text: 'partial' }
            yield { type: 'finish', reason: { kind: 'error', failure: { message: 'rate limited', code: 'rate-limit' } } }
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
apply(errorCtx, { libraryDir })
const errorWeb = errorRoutes.find((route) => route.kind === 'prefix')
const errorResponse = await errorWeb.resource(
  new Request(`http://127.0.0.1:1/paper-reader/chat?path=${encodeURIComponent(pdf)}&q=hi`),
)
const errorText = await errorResponse.text()
assert.match(errorText, /rate limited/)

await fsp.rm(libraryDir, { recursive: true, force: true })
console.log(`chat stream smoke ok: ${events.length} frames, phases ${phases.join(' > ')}, usage ${usage.totalTokens}`)
