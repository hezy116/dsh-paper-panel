/**
 * Seed the unit cache with translations produced outside the plugin.
 *
 * Paragraphs are paired with the source by their hash, never by position in the
 * file, so a mistyped marker cannot attach a translation to the wrong paragraph:
 * it fails validation instead. Every translation is run through `restoreUnit`,
 * which is the same check the live pipeline applies.
 *
 *   node scripts/seed-units.mjs <libraryDir> <arxivId> <zhDir> [--build]
 */
import assert from 'node:assert/strict'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { decodeText, documentFiles, ensureSource } from '../latex/src/eprint.js'
import { buildChineseSource } from '../latex/src/pipeline.js'
import { collectUnits, extractUnits, restoreUnit } from '../latex/src/tex.js'
import { UNIT_CACHE_VERSION, unitHash } from '../latex/src/units.js'

const [libraryDir, arxivId, zhDir] = process.argv.slice(2)
const shouldBuild = process.argv.includes('--build')
if (libraryDir === undefined || arxivId === undefined || zhDir === undefined) {
  console.error('usage: node scripts/seed-units.mjs <libraryDir> <arxivId> <zhDir> [--build]')
  process.exit(2)
}

const source = await ensureSource({ libraryDir, arxivId })
const files = await documentFiles(source.files, source.main)
const units = []
const seen = new Set()
for (const file of files) {
  const text = decodeText(await fsp.readFile(path.join(source.files, file)))
  for (const unit of collectUnits(extractUnits(text))) {
    const hash = unitHash(unit)
    if (seen.has(hash)) continue
    seen.add(hash)
    units.push({ index: units.length, hash, file, unit })
  }
}
console.log(`${units.length} units in ${source.main}`)

const translations = new Map()
for (const name of (await fsp.readdir(zhDir)).filter((entry) => /^zh-[a-z]+\.txt$/.test(entry)).sort()) {
  const text = await fsp.readFile(path.join(zhDir, name), 'utf8')
  const blocks = text.split(/^@@@ /m).slice(1)
  let count = 0
  for (const block of blocks) {
    const newline = block.indexOf('\n')
    const index = Number.parseInt(block.slice(0, newline).trim().split(/\s+/)[0], 10)
    const body = block.slice(newline + 1).trim()
    if (!Number.isInteger(index) || translations.has(index)) continue
    translations.set(index, body)
    count += 1
  }
  console.log(`${name}: ${count} blocks`)
}

const problems = []
for (const entry of units) {
  const text = translations.get(entry.index)
  if (text === undefined || text === '') {
    problems.push(`#${entry.index} [${entry.file}] 缺少译文`)
    continue
  }
  const restored = restoreUnit(entry.unit, text)
  if (restored === null) {
    const found = [...text.matchAll(/\u27e6(\d+)\u27e7/g)].map((match) => match[1])
    problems.push(
      `#${entry.index} [${entry.file}] 占位符不匹配：应有 ${entry.unit.placeholders.length} 个，译文里有 ${found.length} 个（${found.join(',')}）`,
    )
  }
}
if (problems.length > 0) {
  console.error(`\n${problems.length} 段有问题：`)
  for (const problem of problems) console.error(`  ${problem}`)
  process.exit(1)
}

const cache = { version: UNIT_CACHE_VERSION, units: {} }
for (const entry of units) cache.units[entry.hash] = translations.get(entry.index)
const cachePath = path.join(source.dir, 'units.json')
await fsp.writeFile(cachePath, JSON.stringify(cache), 'utf8')
console.log(`seeded ${units.length} translations -> ${cachePath}`)

if (!shouldBuild) process.exit(0)

const neverCalled = {
  resolveModelInfo: async () => ({ provider: 'seed', id: 'seed', name: 'seed' }),
  // Every paragraph must come from the cache; a call here means the seed missed one.
  stream() {
    throw new Error('the seeded cache missed a paragraph')
  },
}

const built = await buildChineseSource({
  libraryDir,
  arxivId,
  llm: neverCalled,
  provider: 'seed',
  model: 'seed',
  title: 'ViT3',
  onPhase: (phase, a, b) => console.log(`phase ${phase} ${a ?? ''}/${b ?? ''}`),
})
assert.ok(built.pdfPath.endsWith('.pdf'))
console.log(built)

if (process.argv.includes('--publish')) {
  // Hand the compiled edition to the reader as if the plugin had exported it,
  // so the panel shows 原文 / 中文 straight away.
  const metaPath = path.join(libraryDir, '.paper-reader', 'library.json')
  const library = JSON.parse(await fsp.readFile(metaPath, 'utf8'))
  const relative = Object.keys(library.papers ?? {}).find(
    (key) => library.papers[key]?.arxivId === arxivId,
  )
  assert.ok(relative !== undefined, `no library entry claims arXiv ${arxivId}`)
  const stat = await fsp.stat(path.join(libraryDir, relative))
  const { exportPaths, TRANSLATION_EXPORT_VERSION } = await import('../latex/src/jobs.js')
  const pdfLib = await import('pdf-lib')
  const paths = exportPaths(libraryDir, relative, stat)
  await fsp.mkdir(path.dirname(paths.pdf), { recursive: true })
  await fsp.copyFile(built.pdfPath, paths.pdf)
  const parsed = await pdfLib.PDFDocument.load(await fsp.readFile(paths.pdf))
  const meta = {
    version: TRANSLATION_EXPORT_VERSION,
    source: relative,
    sourceSize: stat.size,
    sourceModified: stat.mtimeMs,
    mode: 'latex',
    note: null,
    problems: [],
    engine: built.engine,
    provider: 'seed',
    model: 'seeded',
    createdAt: Date.now(),
    pages: parsed.getPageCount(),
    bytes: (await fsp.stat(paths.pdf)).size,
    units: built.units,
    chunks: built.units,
    failed: [],
  }
  await fsp.writeFile(paths.meta, JSON.stringify(meta, null, 2), 'utf8')
  console.log(`published -> ${paths.pdf} (${meta.pages} pages)`)
}
