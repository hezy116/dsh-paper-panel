/**
 * Offline check of the "cannot recompile" path.
 *
 * The scratch library gets the sample paper's source with `cvpr.sty` removed, so
 * the paper itself is uncompilable. The job must fail with that explanation
 * (not with "translation broke it"), record it, and the capability check must
 * then refuse the button while still offering a retry.
 */
import assert from 'node:assert/strict'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { apply } from '../index.js'
import { apply as latexApply } from '../latex/index.js'
import { forgetCapability } from '../latex/src/capability.js'
import { freshScratch } from './scratch.mjs'

const workspace = 'C:\\Users\\T14\\Desktop\\Papers'
const arxivId = '2512.01643'
const sourceFiles = path.join(workspace, '.paper-reader', 'source', arxivId, 'files')
const sample = (await fsp.readdir(workspace)).find((name) => name.toLowerCase().endsWith('.pdf'))
assert.ok(sample, 'a sample PDF must exist in the workspace')

const libraryDir = await freshScratch('compile-failure')
const paper = `arXiv-${arxivId}.pdf`
await fsp.copyFile(path.join(workspace, sample), path.join(libraryDir, paper))
await fsp.mkdir(path.join(libraryDir, '.paper-reader'), { recursive: true })
await fsp.writeFile(
  path.join(libraryDir, '.paper-reader', 'library.json'),
  JSON.stringify({ version: 1, papers: { [paper]: { arxivId, title: 'ViT3' } }, folders: {} }),
  'utf8',
)
const target = path.join(libraryDir, '.paper-reader', 'source', arxivId, 'files')
await fsp.cp(sourceFiles, target, { recursive: true })
await fsp.rm(path.join(target, 'cvpr.sty'), { force: true })

/** Replace English words with Chinese, keeping ⟦n⟧ placeholders. */
function chinese(text) {
  return text.replace(/[A-Za-z][A-Za-z'-]*/g, (word) => (word.length > 6 ? '这个术语' : '词语'))
}

const fakeLlm = {
  resolveModelInfo: async () => ({ provider: 'fake', id: 'fake', name: 'Fake' }),
  stream(options) {
    const prompt = options.messages[0].content[0].text
    return (async function* stream() {
      const blocks = prompt.split(/<<<\s*(\d+)\s*>>>/)
      if (blocks.length === 1) {
        yield { type: 'text-delta', text: chinese(prompt) }
      } else {
        for (let index = 1; index < blocks.length; index += 2) {
          yield { type: 'text-delta', text: `<<<${blocks[index]}>>>\n${chinese(blocks[index + 1] ?? '')}\n\n` }
        }
      }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })()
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

apply(ctx, { libraryDir })
latexApply(ctx, {})
const web = routes.find((route) => route.kind === 'prefix')
const call = (endpoint) => web.resource(new Request(`http://127.0.0.1:1/paper-reader${endpoint}`))

// The trial compile is what discovers the missing class file: the static checks
// pass, then the button is withheld with the compiler's own message.
let before = await (await call(`/capability?path=${encodeURIComponent(paper)}`)).json()
const probeDeadline = Date.now() + 300_000
while (before.status === 'probing' && Date.now() < probeDeadline) {
  await new Promise((resolve) => setTimeout(resolve, 1000))
  before = await (await call(`/capability?path=${encodeURIComponent(paper)}`)).json()
}
console.log(`capability after probe: ${before.status} ${before.code ?? ''} — ${before.reason ?? ''}`)
assert.equal(before.status, 'blocked')
assert.equal(before.code, 'compile-failed')
assert.match(String(before.reason), /这份源码本身无法编译/)
assert.match(String(before.reason), /cvpr\.sty/)
assert.equal(before.retryable, true)

// The gate refuses the click...
const refused = await call(`/translate?path=${encodeURIComponent(paper)}`)
assert.equal(refused.status, 409)
assert.equal((await refused.json()).code, 'compile-failed')

// ...and an explicit retry runs the job, which fails with the same diagnosis.
const started = await (await call(`/translate?path=${encodeURIComponent(paper)}&force=1`)).json()
assert.equal(started.ok, true)
let status = started
const deadline = Date.now() + 300_000
while (status.status === 'running' && Date.now() < deadline) {
  await new Promise((resolve) => setTimeout(resolve, 1000))
  status = await (await call(`/translation?path=${encodeURIComponent(paper)}`)).json()
}
console.log(`status=${status.status} code=${status.code} error=${status.error}`)
assert.equal(status.status, 'error')
assert.equal(status.code, 'compile-source', 'the untouched source is what fails to compile')
assert.match(String(status.error), /这份源码本身无法编译/)

const marker = path.join(libraryDir, '.paper-reader', 'source', arxivId, 'compile-failed.json')
assert.ok(await fsp.stat(marker).then(() => true).catch(() => false), 'the failure is recorded')

forgetCapability(paper)
const after = await (await call(`/capability?path=${encodeURIComponent(paper)}`)).json()
assert.equal(after.status, 'blocked')
assert.equal(after.code, 'compile-failed')
assert.equal(after.retryable, true)
assert.match(String(after.reason), /上次编译失败/)
console.log(`after: ${after.reason}`)
console.log('compile failure smoke test ok')
