/**
 * Checks the TeX scanner against real paper sources.
 *
 * The important property is lossless round-tripping: with no translations the
 * rewritten file must be byte-identical to the input, because compilation only
 * succeeds if the unmodified markup survives exactly.
 */
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { collectUnits, extractUnits, renderParts, restoreUnit } from '../latex/src/tex.js'

const root =
  process.argv[2] ?? path.join(process.cwd(), '..', '.paper-reader', 'source', '2512.01643', 'files')

async function texFiles(dir) {
  const found = []
  for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) found.push(...(await texFiles(full)))
    else if (entry.name.endsWith('.tex')) found.push(full)
  }
  return found.sort()
}

let failures = 0
let totalUnits = 0
let totalChars = 0
const samples = []

for (const file of await texFiles(root)) {
  const source = await fsp.readFile(file, 'utf8')
  const parts = extractUnits(source)
  const round = renderParts(parts, () => null)
  const units = collectUnits(parts)
  totalUnits += units.length
  for (const unit of units) totalChars += unit.template.length

  const identical = round === source
  if (!identical) {
    failures += 1
    const at = firstDifference(source, round)
    console.error(`✗ ${path.relative(root, file)}: output differs at ${at}`)
    console.error(`  source: ${JSON.stringify(source.slice(Math.max(0, at - 60), at + 60))}`)
    console.error(`  output: ${JSON.stringify(round.slice(Math.max(0, at - 60), at + 60))}`)
  } else {
    console.log(`✓ ${path.relative(root, file)}: ${units.length} units, ${source.length} chars`)
  }
  if (samples.length < 4) {
    for (const unit of units.slice(0, 2)) samples.push({ file: path.relative(root, file), unit })
  }
}

// A placeholder that survives translation must come back as the original markup.
const probe = extractUnits('We use $x$ and \\cite{a} here.')
const probeUnit = probe.find((part) => part.type === 'unit')?.unit
if (probeUnit !== undefined) {
  const template = probeUnit.template
  const translated = template.replace(/We use/, '我们使用').replace(/ and /, ' 并且 ')
  const restored = restoreUnit(probeUnit, translated)
  console.log(`placeholders: ${JSON.stringify(template)} -> ${JSON.stringify(restored)}`)
  if (restored === null || !restored.includes('$x$') || !restored.includes('\\cite{a}')) {
    failures += 1
    console.error('✗ placeholder restoration failed')
  }
  const broken = restoreUnit(probeUnit, '我们使用 并且')
  if (broken !== null) {
    failures += 1
    console.error('✗ a translation with missing placeholders was accepted')
  }
}

// Translated prose may contain characters that are special in TeX: a raw `%`
// would comment out the rest of the paragraph.
const escaping = [
  ['Accuracy reaches 82.1% on ImageNet.', '准确率达到 82.1% 的 ImageNet 水平。', '\\%'],
  ['We compare A and B.', '我们比较 A&B 与 loss_x。', '\\&'],
  ['Use the value $x$ here.', '这里用 $ 符与 a_b 说明⟦0⟧。', '\\_'],
]
for (const [source, translation, escaped] of escaping) {
  const unit = extractUnits(source).find((part) => part.type === 'unit')?.unit
  const restored = unit === undefined ? null : restoreUnit(unit, translation)
  if (restored === null || !restored.includes(escaped)) {
    failures += 1
    console.error(`✗ escaping failed for ${JSON.stringify(translation)}: ${JSON.stringify(restored)}`)
  } else {
    console.log(`escape: ${JSON.stringify(restored)}`)
  }
}

console.log(`\n${totalUnits} units, ${totalChars} chars of prose, ${failures} failure(s)`)
for (const sample of samples) {
  console.log(`\n--- ${sample.file} [${sample.unit.kind}] ${sample.unit.placeholders.length} placeholders`)
  console.log(sample.unit.template.slice(0, 300).replace(/\n/g, '⏎'))
}
process.exit(failures === 0 ? 0 : 1)

function firstDifference(a, b) {
  const limit = Math.min(a.length, b.length)
  for (let i = 0; i < limit; i += 1) if (a[i] !== b[i]) return i
  return limit
}
