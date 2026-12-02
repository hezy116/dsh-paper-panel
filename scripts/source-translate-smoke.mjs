/**
 * End-to-end check of the source pipeline through the real HTTP routes.
 *
 * A scratch library gets a paper whose metadata names an arXiv id, plus an
 * already-unpacked source package, so the test never touches the network. A fake
 * model supplies Chinese text; everything else — extraction, batching, caching,
 * rewriting the source, compiling with XeLaTeX and serving the PDF — is the code
 * the plugin runs in production.
 */
import assert from 'node:assert/strict'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { apply } from '../index.js'
import { apply as latexApply } from '../latex/index.js'
import { freshScratch } from './scratch.mjs'

const workspace = 'C:\\Users\\T14\\Desktop\\Papers'
const arxivId = '2512.01643'
// The library keeps the unpacked package of a paper that was already
// translated, which is enough to run this test without the network.
const sourceRoot = path.join(workspace, '.paper-reader', 'source', arxivId)
const libraryDir = await freshScratch('source-translate')
const paper = `arXiv-${arxivId}.pdf`

const sample = (await fsp.readdir(workspace)).find((name) => name.toLowerCase().endsWith('.pdf'))
assert.ok(sample, 'a sample PDF must exist in the workspace')
await fsp.copyFile(path.join(workspace, sample), path.join(libraryDir, paper))
await fsp.mkdir(path.join(libraryDir, '.paper-reader'), { recursive: true })
await fsp.writeFile(
  path.join(libraryDir, '.paper-reader', 'library.json'),
  JSON.stringify({ version: 1, papers: { [paper]: { arxivId, title: 'ViT3' } }, folders: {} }, null, 2),
  'utf8',
)
// Reuse an unpacked package so the test is offline and deterministic.
await fsp.mkdir(path.join(libraryDir, '.paper-reader', 'source', arxivId), { recursive: true })
await fsp.cp(path.join(sourceRoot, 'files'), path.join(libraryDir, '.paper-reader', 'source', arxivId, 'files'), {
  recursive: true,
})

/** Replace English words with Chinese, leaving ⟦n⟧ placeholders untouched. */
function chinese(text) {
  return text.replace(/[A-Za-z][A-Za-z'-]*/g, (word) => (word.length > 6 ? '这个术语' : '词语'))
}

const calls = []
const fakeLlm = {
  async resolveModelInfo() {
    return { provider: 'fake', id: 'fake-1', name: 'Fake', reasoning: { efforts: [{ id: 'low' }] } }
  },
  stream(options) {
    calls.push(options)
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
    if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'fake', model: 'fake-1' }) }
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

// The button path: capability must settle on `ready` (which means the untouched
// source compiled here) before `/translate` accepts the request.
let capability = await (await call(`/capability?path=${encodeURIComponent(paper)}`)).json()
const probeDeadline = Date.now() + 300_000
while (capability.status === 'probing' && Date.now() < probeDeadline) {
  await new Promise((resolve) => setTimeout(resolve, 2000))
  capability = await (await call(`/capability?path=${encodeURIComponent(paper)}`)).json()
}
assert.equal(capability.status, 'ready', `capability must be ready: ${JSON.stringify(capability)}`)
console.log(`capability: ${capability.status} (${capability.code})`)

// The panel's own typography overrides must reach the compiler: a non-default
// leading and emboldening amount are set through /settings and asserted in the
// rewritten preamble below.
const savedFont = await web.resource(
  new Request('http://127.0.0.1:1/paper-reader/settings', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ font: { family: '', bold: '', boldFactor: 3, linespread: 1.35 } }),
  }),
)
const savedFontBody = await savedFont.json()
assert.equal(savedFontBody.ok, true)
assert.equal(savedFontBody.settings.font.boldFactor, 3)

const started = await call(`/translate?path=${encodeURIComponent(paper)}`)
assert.equal(started.status, 200, `translate must accept the paper: ${started.status}`)
const startBody = await started.json()
assert.equal(startBody.ok, true)
console.log(`started: status=${startBody.status} phase=${startBody.phase}`)

let status = startBody
const deadline = Date.now() + 240_000
while (status.status === 'running' && Date.now() < deadline) {
  await new Promise((resolve) => setTimeout(resolve, 500))
  const response = await call(`/translation?path=${encodeURIComponent(paper)}`)
  status = await response.json()
}
console.log(`finished: status=${status.status} phase=${status.phase} pages=${status.pages}`)
assert.equal(status.status, 'ready', `translation must finish: ${JSON.stringify(status.error)}`)
assert.ok(status.pages >= 10, `the compiled edition keeps the paper's page count, got ${status.pages}`)

const pdfResponse = await call(`/translated?path=${encodeURIComponent(paper)}`)
assert.equal(pdfResponse.status, 200)
const bytes = new Uint8Array(await pdfResponse.arrayBuffer())
assert.equal(new TextDecoder().decode(bytes.subarray(0, 5)), '%PDF-')
console.log(`pdf: ${Math.round(bytes.length / 1024)} KiB, ${status.pages} pages, ${calls.length} model calls`)

const metaFiles = await fsp.readdir(path.join(libraryDir, '.paper-reader', 'translation'))
const metaName = metaFiles.find((name) => name.endsWith('.meta.json'))
assert.ok(metaName !== undefined, 'the export must record its metadata')
const meta = JSON.parse(await fsp.readFile(path.join(libraryDir, '.paper-reader', 'translation', metaName), 'utf8'))
assert.equal(meta.pages, status.pages)
assert.ok(meta.units > 40, `the whole paper is translated, got ${meta.units} units`)

const work = path.join(libraryDir, '.paper-reader', 'source', arxivId, 'work')
const intro = await fsp.readFile(path.join(work, 'sec', '1_intro.tex'), 'utf8')
assert.ok(/[\u4e00-\u9fff]/.test(intro), 'the rewritten source must contain Chinese')
assert.ok(intro.includes('\\cite{attention}'), 'citations must survive translation')
assert.ok(intro.includes('figs/fig1_ttt.pdf'), 'figure paths must survive translation')
assert.ok(intro.includes('\\includegraphics'), 'figure commands must survive translation')
const main = await fsp.readFile(path.join(work, 'main.tex'), 'utf8')
assert.ok(main.includes('ctex'), 'the CJK preamble must be injected')
assert.ok(main.includes('\\setCJKmainfont{SimSun}'), 'the body font must be Song')
assert.ok(main.includes('linespread=1.35'), 'the panel leading must reach the ctex options')
assert.ok(main.includes('AutoFakeBold=3'), 'the panel emboldening amount must reach the font options')

console.log(`metadata: ${meta.units} units, ${meta.problems.length} problem(s)`)
console.log('source intact: citations, figures and preamble ok')
console.log('source translate smoke test ok')
