/**
 * Dump the translation units of an unpacked arXiv source to a readable file.
 *
 * Used to hand the paragraphs to a translator (human or agent) outside the
 * plugin, then to seed the unit cache with `seed-units.mjs`.
 */
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { decodeText, documentFiles, findMainTex } from '../latex/src/eprint.js'
import { collectUnits, extractUnits } from '../latex/src/tex.js'
import { unitHash } from '../latex/src/units.js'

const filesDir = process.argv[2]
const output = process.argv[3] ?? path.join(process.cwd(), 'units.txt')
if (filesDir === undefined) {
  console.error('usage: node scripts/dump-units.mjs <unpacked source dir> [output]')
  process.exit(2)
}

const main = await findMainTex(filesDir)
const files = await documentFiles(filesDir, main)
const seen = new Set()
const units = []
for (const file of files) {
  const text = decodeText(await fsp.readFile(path.join(filesDir, file)))
  for (const unit of collectUnits(extractUnits(text))) {
    const hash = unitHash(unit)
    if (seen.has(hash)) continue
    seen.add(hash)
    units.push({ index: units.length, hash, file, kind: unit.kind, template: unit.template })
  }
}

const lines = [`# ${units.length} units from ${main}`, '']
for (const unit of units) {
  lines.push(`@@@ ${unit.index} ${unit.file} [${unit.kind}] ${unit.template.length} chars`)
  lines.push(unit.template)
  lines.push('')
}
await fsp.mkdir(path.dirname(output), { recursive: true })
await fsp.writeFile(output, lines.join('\n'), 'utf8')
await fsp.writeFile(output.replace(/\.txt$/, '.json'), JSON.stringify(units, null, 1), 'utf8')
console.log(`${units.length} units -> ${output}`)
console.log(units.map((unit) => `${unit.index}\t${unit.file}\t${unit.kind}\t${unit.template.length}`).join('\n'))
