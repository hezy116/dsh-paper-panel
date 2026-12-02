/**
 * Checks that a paper copied into the library without metadata still finds its
 * arXiv source by title.
 *
 * The lookup is strict on purpose: a wrong id would translate a different paper,
 * so only an almost exact title match is accepted. The test uses the real arXiv
 * API, so it needs network access; the job it starts is cancelled immediately
 * after the assertions.
 */
import assert from 'node:assert/strict'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { apply } from '../index.js'
import { apply as latexApply } from '../latex/index.js'
import { freshScratch } from './scratch.mjs'

const workspace = 'C:\\Users\\T14\\Desktop\\Papers'
const expectedId = '2501.01423'
const title = 'Reconstruction vs. Generation: Taming Optimization Dilemma in Latent Diffusion Models'
const libraryDir = await freshScratch('arxiv-lookup')
const paper = 'Reconstruction vs. Generation Taming Optimization Dilemma in Latent Diffusion Models.pdf'

const sample = (await fsp.readdir(workspace)).find((name) => name.startsWith('Reconstruction') && name.endsWith('.pdf'))
assert.ok(sample, 'the sample paper must exist in the workspace')
await fsp.copyFile(path.join(workspace, sample), path.join(libraryDir, paper))
await fsp.mkdir(path.join(libraryDir, '.paper-reader'), { recursive: true })
// No metadata at all: the file name does not contain an id either.
await fsp.writeFile(path.join(libraryDir, '.paper-reader', 'library.json'), JSON.stringify({ version: 1, papers: {}, folders: {} }), 'utf8')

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

apply(ctx, { libraryDir })
latexApply(ctx, {})
const web = routes.find((route) => route.kind === 'prefix')
assert.ok(web, 'a prefix resource route must be registered')
const call = (endpoint) => web.resource(new Request(`http://127.0.0.1:1/paper-reader${endpoint}`))

const capabilityResponse = await call(`/capability?path=${encodeURIComponent(paper)}`)
const capability = await capabilityResponse.json()
assert.equal(capability.ok, true)
assert.equal(capability.arxivId, expectedId, 'the title lookup finds the paper')
assert.equal(capability.resolvedFrom, 'title')
assert.ok(['probing', 'ready'].includes(capability.status), JSON.stringify(capability))
console.log(`capability=${capability.status} arxivId=${capability.arxivId} via ${capability.resolvedFrom}`)

const meta = JSON.parse(await fsp.readFile(path.join(libraryDir, '.paper-reader', 'library.json'), 'utf8'))
assert.equal(meta.papers[paper]?.arxivId, expectedId, 'the resolved id is written back to the library')

// While the trial compile runs, `/translate` must refuse rather than start.
const started = await call(`/translate?path=${encodeURIComponent(paper)}`)
if (capability.status === 'probing') {
  assert.equal(started.status, 409)
  const body = await started.json()
  assert.equal(body.code, 'probing', 'the trial compile gate is what refuses')
  console.log('translate refused while probing')
} else {
  assert.equal(started.status, 200)
  await call(`/translation/cancel?path=${encodeURIComponent(paper)}`)
}
console.log('arxiv lookup smoke test ok')
