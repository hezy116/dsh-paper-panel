/**
 * Offline smoke test for browser PDF uploads.
 *
 * The route accepts a raw PDF body, stores it inside the library, and refuses
 * anything that is not a PDF. All writes go to a scratch directory.
 */
import assert from 'node:assert/strict'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import pdfLib from 'pdf-lib'
import { apply } from '../index.js'
import { freshScratch } from './scratch.mjs'

const libraryDir = await freshScratch('upload')
const routes = []
const connections = []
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
    if (name === 'connection') {
      return {
        fetch: {
          register(route) {
            connections.push(route)
            return () => {}
          },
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

const document = await pdfLib.PDFDocument.create()
document.addPage([300, 400])
const bytes = await document.save()

const upload = (body, name) =>
  web.resource(
    new Request(`http://127.0.0.1:1/paper-reader/upload?name=${encodeURIComponent(name)}`, {
      method: 'POST',
      body,
      headers: { 'content-type': 'application/pdf' },
    }),
  )

const first = await upload(bytes, 'My Upload')
assert.equal(first.status, 200)
const firstBody = await first.json()
assert.equal(firstBody.ok, true)
assert.equal(firstBody.id, 'My Upload.pdf')
const stored = await fsp.readFile(path.join(libraryDir, firstBody.id))
assert.equal(stored.length, bytes.length)

const second = await upload(bytes, 'My Upload')
const secondBody = await second.json()
assert.equal(secondBody.id, 'My Upload (2).pdf', 'a name collision keeps both files')

const listing = await (await web.resource(new Request('http://127.0.0.1:1/paper-reader/library'))).json()
assert.equal(listing.papers.length, 2)

const notPdf = await upload(new TextEncoder().encode('hello'), 'notes')
assert.equal(notPdf.status, 400)

const empty = await upload(new Uint8Array(0), 'empty')
assert.equal(empty.status, 400)

const wrongMethod = await web.resource(new Request('http://127.0.0.1:1/paper-reader/upload'))
assert.equal(wrongMethod.status, 405)

// The API carrier must publish the route as a POST route with a buffered body.
const uploadRoute = connections.find((route) => route.path === '/api/paper-reader/upload')
assert.ok(uploadRoute, 'the upload route is registered on the API carrier')
assert.deepEqual(uploadRoute.methods, ['POST'])
assert.equal(uploadRoute.requestBody, 'buffered')

await fsp.rm(libraryDir, { recursive: true, force: true })
console.log(`upload smoke ok: ${firstBody.id}, ${secondBody.id}`)
