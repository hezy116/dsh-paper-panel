/**
 * Offline checks for the "can this paper be translated?" gate.
 *
 * Translation means "rewrite the LaTeX source and recompile it". When that is
 * impossible the panel must explain why instead of offering a button, so these
 * assertions cover each refusal reason and the fact that `/translate` refuses
 * the same way.
 */
import assert from 'node:assert/strict'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { apply } from '../index.js'
import { apply as latexApply } from '../latex/index.js'
import { failureMarkerPath, forgetCapability } from '../latex/src/capability.js'
import { freshScratch } from './scratch.mjs'

const workspace = 'C:\\Users\\T14\\Desktop\\Papers'
const arxivId = '2512.01643'
const sourceFiles = path.join(workspace, '.paper-reader', 'source', arxivId, 'files')
const sample = (await fsp.readdir(workspace)).find((name) => name.toLowerCase().endsWith('.pdf'))
assert.ok(sample, 'a sample PDF must exist in the workspace')
assert.ok(
  await fsp.stat(sourceFiles).then((info) => info.isDirectory()).catch(() => false),
  'the unpacked source of the sample paper must be cached in the library',
)

const libraryDir = await freshScratch('capability')
const known = 'Unlocking Test-Time Training in Vision.pdf'
const unknown = 'zzz local scan.pdf'

for (const name of [known, unknown]) {
  await fsp.copyFile(path.join(workspace, sample), path.join(libraryDir, name))
}
await fsp.mkdir(path.join(libraryDir, '.paper-reader'), { recursive: true })
await fsp.writeFile(
  path.join(libraryDir, '.paper-reader', 'library.json'),
  JSON.stringify({ version: 1, papers: { [known]: { arxivId, title: 'ViT3' } }, folders: {} }),
  'utf8',
)
await fsp.mkdir(path.join(libraryDir, '.paper-reader', 'source', arxivId), { recursive: true })
await fsp.cp(sourceFiles, path.join(libraryDir, '.paper-reader', 'source', arxivId, 'files'), { recursive: true })

const fakeLlm = {
  resolveModelInfo: async () => ({ provider: 'fake', id: 'fake', name: 'Fake' }),
  stream() {
    return (async function* stream() {})()
  },
}

const routes = []
const services = new Map()
const ctx = {
  get(name) {
    if (services.has(name)) return services.get(name)
    if (name === 'webServer') {
      return {
        register(route) {
          routes.push(route)
          return () => {}
        },
      }
    }
    if (name === 'llm') return fakeLlm
    if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'fake', model: 'fake' }) }
    return undefined
  },
  provide(name, value) {
    services.set(name, value)
  },
  effect(effect) {
    return effect()
  },
  logger: { info() {}, warn() {} },
}

// The core plugin routes translation to the optional bundle's service.
apply(ctx, { libraryDir })
latexApply(ctx, {})
const web = routes.find((route) => route.kind === 'prefix')
assert.ok(web, 'a prefix resource route must be registered')
const call = (endpoint) => web.resource(new Request(`http://127.0.0.1:1/paper-reader${endpoint}`))
const capabilityOf = async (name) => (await call(`/capability?path=${encodeURIComponent(name)}`)).json()

// A paper with a known id and a cached source package is translatable — but only
// after the untouched source has actually compiled once.
const first = await capabilityOf(known)
assert.equal(first.ok, true)
assert.equal(first.arxivId, arxivId)
assert.ok(['probing', 'ready'].includes(first.status), JSON.stringify(first))
let ready = first
const probeDeadline = Date.now() + 240_000
while (ready.status === 'probing' && Date.now() < probeDeadline) {
  await new Promise((resolve) => setTimeout(resolve, 2000))
  ready = await capabilityOf(known)
}
assert.equal(ready.status, 'ready', `the trial compile must pass: ${JSON.stringify(ready)}`)
assert.equal(typeof ready.engine, 'string')
console.log(`ready: ${ready.arxivId} via ${ready.resolvedFrom}, engine ${path.basename(ready.engine)}`)

// A local PDF with no id and no plausible title is refused, with a reason.
const blocked = await capabilityOf(unknown)
assert.equal(blocked.ok, true)
assert.equal(blocked.status, 'blocked')
assert.equal(blocked.code, 'no-arxiv')
assert.ok(blocked.reason.length > 0)
assert.equal(blocked.retryable, false)
console.log(`blocked: ${blocked.code} — ${blocked.reason}`)

// `/translate` must refuse the same paper instead of starting a worse job.
const refused = await call(`/translate?path=${encodeURIComponent(unknown)}`)
assert.equal(refused.status, 409)
const refusedBody = await refused.json()
assert.equal(refusedBody.ok, false)
assert.equal(refusedBody.code, 'no-arxiv')
console.log(`translate refused: ${refusedBody.error}`)

// A recorded compile failure blocks the button but keeps a retry path.
const marker = failureMarkerPath(path.join(libraryDir, '.paper-reader', 'source', arxivId))
await fsp.writeFile(
  marker,
  JSON.stringify({ at: Date.now(), message: '这份源码本身无法编译：! LaTeX Error: File `foo.sty\' not found.', problems: [] }),
  'utf8',
)
forgetCapability(known)
const failed = await capabilityOf(known)
assert.equal(failed.status, 'blocked')
assert.equal(failed.code, 'compile-failed')
assert.equal(failed.retryable, true, 'a compile failure is retryable')
assert.match(failed.reason, /上次编译失败/)
console.log(`compile failure: ${failed.reason}`)

await fsp.rm(marker, { force: true })
forgetCapability(known)
const recovered = await capabilityOf(known)
assert.equal(recovered.status, 'ready', 'clearing the failure restores the button')

console.log('capability smoke test ok')
