/**
 * Checks e-print retrieval: download, unpack, find the main document and the
 * files reachable from it.
 */
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { documentFiles, ensureSource, sourceDir } from '../latex/src/eprint.js'

const libraryDir = process.argv[2] ?? path.join(process.cwd(), '.tmp-library')
const arxivId = process.argv[3] ?? '2512.01643'

const source = await ensureSource({
  libraryDir,
  arxivId,
  onProgress: (phase) => console.log(`phase: ${phase}`),
})
console.log('source:', source)

const files = await documentFiles(source.files, source.main)
console.log('document files:', files)

const entries = []
for (const entry of await fsp.readdir(source.files, { withFileTypes: true })) {
  entries.push(`${entry.isDirectory() ? 'dir ' : 'file'} ${entry.name}`)
}
console.log(`unpacked into ${sourceDir(libraryDir, arxivId)}:`)
console.log(entries.sort().join('\n'))

const mainText = await fsp.readFile(path.join(source.files, source.main), 'utf8')
console.log('main has documentclass:', mainText.includes('\\documentclass'))
console.log('main has document env:', mainText.includes('\\begin{document}'))
