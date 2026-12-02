/**
 * Offline smoke test for the Host half: route registration, library scan,
 * PDF byte serving, Range support, and path-escape refusal.
 */
import assert from 'node:assert/strict'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { apply } from '../index.js'

const libraryDir = path.resolve('C:\\Users\\T14\\Desktop\\Papers')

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
assert.equal(web.path, '/paper-reader')

const get = async (endpoint, init) => web.resource(new Request(`http://127.0.0.1:1/paper-reader${endpoint}`, init))

const ping = await get('/ping')
assert.equal(ping.status, 200)
const pingBody = await ping.json()
assert.equal(pingBody.ok, true)
assert.equal(pingBody.libraryDir, libraryDir)

const library = await get('/library')
assert.equal(library.status, 200)
const libraryBody = await library.json()
assert.equal(libraryBody.ok, true)
assert.ok(Array.isArray(libraryBody.papers))
assert.ok(libraryBody.papers.length >= 1, 'the workspace contains PDFs')
assert.ok(libraryBody.papers.every((paper) => paper.id.toLowerCase().endsWith('.pdf')))

// First-run guidance: the answer is reported and can be recorded, even while an
// explicit row config owns the folder (nothing is written for that case).
assert.equal(libraryBody.onboarded, false)
const onboard = await get('/onboard', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ done: true }),
})
assert.equal(onboard.status, 200)
const onboardBody = await onboard.json()
assert.equal(onboardBody.ok, true)
assert.equal(onboardBody.onboarded, true)

const first = libraryBody.papers[0]
const fileUrl = `/file?path=${encodeURIComponent(first.id)}`

const whole = await get(fileUrl)
assert.equal(whole.status, 200)
assert.equal(whole.headers.get('content-type'), 'application/pdf')
const wholeBytes = new Uint8Array(await whole.arrayBuffer())
assert.ok(wholeBytes.length > 1000)
assert.equal(new TextDecoder().decode(wholeBytes.subarray(0, 5)), '%PDF-')

const partial = await get(fileUrl, { headers: { range: 'bytes=0-99' } })
assert.equal(partial.status, 206)
assert.equal(partial.headers.get('content-range'), `bytes 0-99/${wholeBytes.length}`)
assert.equal((await partial.arrayBuffer()).byteLength, 100)

const escape = await get('/file?path=' + encodeURIComponent('..\\..\\Windows\\win.ini'))
assert.equal(escape.status, 400)

const missing = await get('/file?path=' + encodeURIComponent('nope.pdf'))
assert.equal(missing.status, 404)

const text = await get('/text?path=' + encodeURIComponent(first.id))
assert.equal(text.status, 200)
const textBody = await text.json()
assert.equal(textBody.ok, true)
assert.ok(textBody.pages > 0)
assert.ok(textBody.characters > 100)
assert.equal(textBody.scanned, false)

const chats = await get('/chats?path=' + encodeURIComponent(first.id))
assert.equal(chats.status, 200)
assert.ok(Array.isArray((await chats.json()).messages))

const chat = await get('/chat?path=' + encodeURIComponent(first.id) + '&q=hello')
assert.equal(chat.status, 503)

// Translation is an optional companion bundle: without it the routes explain
// that instead of failing obscurely (the core must never need TeX).
const capability = await get(`/capability?path=${encodeURIComponent(first.id)}`)
assert.equal(capability.status, 200)
const capabilityBody = await capability.json()
assert.equal(capabilityBody.status, 'blocked')
assert.equal(capabilityBody.code, 'no-extension')
assert.match(capabilityBody.reason, /dsh-paper-panel-latex/)

const refused = await get(`/translate?path=${encodeURIComponent(first.id)}`)
assert.equal(refused.status, 409)
assert.equal((await refused.json()).code, 'no-extension')

const translation = await get(`/translation?path=${encodeURIComponent(first.id)}`)
const translationBody = await translation.json()
assert.equal(translationBody.status, 'none')
assert.equal(translationBody.extension, false)

const translated = await get(`/translated?path=${encodeURIComponent(first.id)}`)
assert.equal(translated.status, 404)

// apply() writes a boot trace for on-site diagnosis; this run must not leave
// one behind in the user's library.
await fsp.rm(path.join(libraryDir, '.paper-reader', 'host.log'), { force: true })

console.log(`host smoke test ok: ${libraryBody.papers.length} papers, first = ${first.id}`)
console.log(`text: ${textBody.pages} pages, ${textBody.characters} chars`)
