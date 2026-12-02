/**
 * Runs the whole source pipeline with a fake model.
 *
 * The point is not translation quality but mechanics: units are batched and
 * cached, placeholders survive, the rewritten source still compiles, and the
 * resulting PDF is a valid Chinese edition of the paper.
 */
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { buildChineseSource } from '../latex/src/pipeline.js'

const libraryDir = process.argv[2] ?? path.join(process.cwd(), '.tmp-library')
const arxivId = process.argv[3] ?? '2512.01643'

/** Replace every English word with a Chinese one, never touching placeholders. */
function chinese(text) {
  return text.replace(/[A-Za-z][A-Za-z'-]*/g, (word) => (word.length > 6 ? '这个术语' : '词语'))
}

const fakeLlm = {
  async *stream({ messages }) {
    const prompt = messages[0].content[0].text
    const blocks = prompt.split(/<<<\s*(\d+)\s*>>>/)
    let output = ''
    if (blocks.length === 1) {
      output = chinese(prompt)
    } else {
      for (let index = 1; index < blocks.length; index += 2) {
        output += `<<<${blocks[index]}>>>\n${chinese(blocks[index + 1] ?? '')}\n\n`
      }
    }
    yield { type: 'text-delta', text: output }
    yield { type: 'finish', reason: { kind: 'stop' } }
  },
}

const phases = []
const started = Date.now()
const built = await buildChineseSource({
  libraryDir,
  arxivId,
  llm: fakeLlm,
  provider: 'fake',
  model: 'fake-translator',
  title: 'ViT3',
  font: 'SimSun',
  onPhase: (phase, a, b) => {
    if (phase !== 'translate' || b === undefined || a === b) phases.push(`${phase} ${a ?? ''}/${b ?? ''}`)
  },
})
console.log(`built in ${Math.round((Date.now() - started) / 1000)}s`)
console.log(built)
console.log(phases.join('\n'))

const stat = await fsp.stat(built.pdfPath)
console.log(`pdf: ${built.pdfPath} (${Math.round(stat.size / 1024)} KiB)`)
const workFiles = await fsp.readdir(built.workDir)
console.log('work dir:', workFiles.join(', '))
const log = await fsp.readFile(path.join(built.workDir, 'main.log'), 'utf8').catch(() => '')
console.log('log has CJK font:', /SimSun/.test(log))
console.log('log errors:', log.split(/\r?\n/).filter((line) => line.startsWith('!')).slice(0, 5))
const translated = await firstTranslatedTex(built.workDir)
console.log('translated sample:', JSON.stringify(translated.slice(0, 260)))

async function firstTranslatedTex(dir) {
  for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      const found = await firstTranslatedTex(full)
      if (found !== '') return found
    } else if (entry.name.endsWith('.tex')) {
      const text = await fsp.readFile(full, 'utf8')
      if (/[\u4e00-\u9fff]/.test(text)) return text
    }
  }
  return ''
}
