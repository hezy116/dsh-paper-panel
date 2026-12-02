/**
 * Lifecycle smoke: mount the Host half on the app's own Cordis, provide the web
 * carriers *after* apply (the boot order that broke the panel), and prove that
 * routes are registered anyway.
 *
 * Needs the Electron runtime: run it with
 *   ELECTRON_RUN_AS_NODE=1 "<DeepSeek Harness.exe>" --expose-internals <this file>
 */
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { apply as applyPlugin } from '../index.js'
import { freshScratch } from './scratch.mjs'

const cordisPath =
  'C:/Users/T14/AppData/Local/Programs/DeepSeek Harness/resources/app.asar/dsh/node_modules/@deepseek-ai/cordis/lib/index.js'
const { Context } = await import(pathToFileURL(cordisPath).href)

const libraryDir = await freshScratch('lifecycle')
const registrations = { fetch: [], web: [] }
const log = []
const t0 = Date.now()
const at = (message) => log.push(`${String(Date.now() - t0).padStart(5)}ms ${message}`)

const root = new Context()
root.provide('logger', { info: () => {}, warn: () => {} })

// The web carriers come from *other rows* (siblings), provided later — this is
// the arrangement the panel failed under.
root.plugin({
  name: 'web-runtime-row',
  apply(ctx) {
    setTimeout(() => {
      at('providing connection/webServer from a sibling row')
      ctx.provide('connection', {
        fetch: {
          register(route) {
            registrations.fetch.push(route)
            return () => {}
          },
        },
      })
      ctx.provide('webServer', {
        register(route) {
          registrations.web.push(route)
          return () => {}
        },
      })
    }, 300)
  },
})

root.plugin({
  name: 'paper-reader-under-test',
  apply(ctx) {
    at('plugin apply')
    applyPlugin(ctx, { libraryDir })
    at('plugin apply returned')
  },
})

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
await wait(1200)

console.log(log.join('\n'))
assert.equal(registrations.fetch.length, 28, `fetch routes registered: ${registrations.fetch.length}`)
assert.equal(registrations.web.length, 1, `web prefix registered: ${registrations.web.length}`)
assert.equal(registrations.web[0].path, '/paper-reader')
console.log(`lifecycle smoke ok: ${registrations.fetch.length} fetch routes, ${registrations.web.length} web route`)
process.exit(0)
