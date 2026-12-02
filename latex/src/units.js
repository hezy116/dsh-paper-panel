/**
 * Batch translation of the paragraphs found by the TeX scanner.
 *
 * Paragraphs are sent in batches to keep the request count sane, with `<<<n>>>`
 * separators so a batch can be split back apart safely. Every translation is
 * cached by the hash of its source paragraph: a re-run after a crash, a model
 * switch or an edit to a single section re-translates only what changed.
 *
 * A paragraph whose placeholders come back damaged is retried alone and, if it
 * fails again, left in English — never fed to LaTeX.
 */
import { createHash } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { restoreUnit } from './tex.js'

export const UNIT_CACHE_VERSION = 1

const BATCH_CHARS = 1600
const BATCH_UNITS = 8
const MAX_ATTEMPTS = 2

export function unitHash(unit) {
  return createHash('sha1').update(`${unit.kind}\u0000${unit.source}`).digest('hex').slice(0, 24)
}

export function planBatches(units) {
  const batches = []
  let current = []
  let size = 0
  for (const entry of units) {
    const weight = entry.unit.template.length + 12
    if (current.length > 0 && (size + weight > BATCH_CHARS || current.length >= BATCH_UNITS)) {
      batches.push(current)
      current = []
      size = 0
    }
    current.push(entry)
    size += weight
  }
  if (current.length > 0) batches.push(current)
  return batches
}

function systemPrompt(title) {
  return [
    '你是一位专业的学术论文译者，把英文论文翻译成准确、通顺的简体中文。',
    '你会收到若干编号段落。段落里的 ⟦0⟧、⟦1⟧ 是占位符，代表原文中的公式、引用、图表编号、脚注等排版标记。',
    '规则：',
    '1. 逐段完整翻译，不概括、不省略、不加解释。',
    '2. 每个段落以 <<<编号>>> 开头，输出必须保留同样的编号，顺序一致，既不合并也不拆分段落。',
    '3. ⟦k⟧ 占位符必须原样保留，数量不增不减；它在句中通常紧贴在对应内容之后或之前，请放回自然的位置。',
    '4. 数学符号、变量名、方法名与缩写（如 ViT、TTT、MLP）保持英文；人名保持原文。',
    '5. 只输出翻译结果，不要输出标题、说明或代码块。',
    title === undefined || title === '' ? '' : `论文标题：${title}`,
  ]
    .filter(Boolean)
    .join('\n')
}

/** Collect the model's text output for one request. */
async function streamText({ llm, provider, model, system, prompt, signal }) {
  let output = ''
  for await (const chunk of llm.stream({
    provider,
    model,
    system,
    messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
    signal,
    temperature: 0.1,
  })) {
    if (chunk.type === 'text-delta' && typeof chunk.text === 'string') output += chunk.text
    if (chunk.type === 'finish' && chunk.reason?.kind === 'error') {
      const failure = chunk.reason?.failure?.message ?? '翻译请求失败'
      throw new Error(failure)
    }
  }
  return output.trim()
}

/** Split a batch answer back into `<<<n>>>` blocks. */
export function parseBatch(text, ids) {
  const result = new Map()
  const pattern = /<<<\s*(\d+)\s*>>>/g
  const marks = []
  let match
  while ((match = pattern.exec(text)) !== null) {
    marks.push({ id: Number(match[1]), markerStart: match.index, start: match.index + match[0].length })
  }
  for (let index = 0; index < marks.length; index += 1) {
    const end = index + 1 < marks.length ? marks[index + 1].markerStart : text.length
    const body = text.slice(marks[index].start, end).trim()
    if (ids.includes(marks[index].id) && !result.has(marks[index].id)) result.set(marks[index].id, body)
  }
  return result
}

/**
 * Translate every unit, reusing the cache.
 *
 * @param {{units: Array<{unit: object}>, llm: object, provider: string, model: string,
 *          cachePath: string, signal?: AbortSignal, title?: string,
 *          onProgress?: (completed: number, total: number) => void, concurrency?: number}} options
 * @returns {Promise<{translations: Map<string,string>, failed: Array<{unit:object,error:string}>, cached: number, total: number}>}
 */
export async function translateUnits(options) {
  const { units, llm, provider, model, cachePath } = options
  const signal = options.signal
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : () => {}
  const concurrency = Math.max(1, Math.min(options.concurrency ?? 2, 4))
  const title = options.title

  let cache = { version: UNIT_CACHE_VERSION, units: {} }
  try {
    const parsed = JSON.parse(await fsp.readFile(cachePath, 'utf8'))
    if (parsed?.version === UNIT_CACHE_VERSION && parsed.units !== undefined) cache = parsed
  } catch {
    // start from scratch
  }

  const translations = new Map()
  const pending = []
  let cached = 0
  for (const entry of units) {
    const hash = unitHash(entry.unit)
    const hit = cache.units[hash]
    if (typeof hit === 'string' && hit !== '') {
      translations.set(hash, hit)
      cached += 1
    } else {
      pending.push({ ...entry, hash })
    }
  }
  let completed = cached
  const total = units.length
  onProgress(completed, total)

  const failed = []
  let dirty = false
  const persist = async () => {
    if (!dirty) return
    dirty = false
    const next = { version: UNIT_CACHE_VERSION, units: {} }
    for (const [hash, text] of translations) next.units[hash] = text
    await fsp.mkdir(path.dirname(cachePath), { recursive: true })
    await fsp.writeFile(cachePath, JSON.stringify(next), 'utf8')
  }

  const batches = planBatches(pending)
  let cursor = 0

  const accept = (entry, text) => {
    if (restoreUnit(entry.unit, text) === null) return false
    translations.set(entry.hash, text)
    dirty = true
    return true
  }

  const runSingle = async (entry) => {
    const system = systemPrompt(title)
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      if (signal?.aborted === true) return false
      try {
        const answer = await streamText({
          llm,
          provider,
          model,
          system,
          prompt: entry.unit.template,
          signal,
        })
        if (accept(entry, answer)) return true
      } catch (error) {
        if (signal?.aborted === true) return false
        if (attempt === MAX_ATTEMPTS - 1) {
          failed.push({ unit: entry.unit, error: String(error?.message ?? error) })
          return false
        }
        continue
      }
    }
    failed.push({ unit: entry.unit, error: '占位符在翻译中丢失' })
    return false
  }

  const runBatch = async (batch) => {
    const ids = batch.map((entry, index) => index)
    const prompt = batch
      .map((entry, index) => `<<<${index}>>>\n${entry.unit.template}`)
      .join('\n\n')
    const system = systemPrompt(title)
    let answer = null
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      if (signal?.aborted === true) return
      try {
        answer = await streamText({ llm, provider, model, system, prompt, signal })
        break
      } catch (error) {
        if (signal?.aborted === true) return
        if (attempt === MAX_ATTEMPTS - 1) {
          answer = null
          break
        }
      }
    }
    const parsed = answer === null ? new Map() : parseBatch(answer, ids)
    for (let index = 0; index < batch.length; index += 1) {
      const entry = batch[index]
      const text = parsed.get(index)
      if (text === undefined || text === '' || !accept(entry, text)) {
        // One damaged paragraph must not damage the batch: retry it alone.
        await runSingle(entry)
      }
      completed += 1
      onProgress(completed, total)
    }
    await persist().catch(() => {})
  }

  const worker = async () => {
    while (cursor < batches.length) {
      const batch = batches[cursor]
      cursor += 1
      if (signal?.aborted === true) return
      await runBatch(batch)
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, batches.length) }, () => worker()))
  await persist().catch(() => {})

  return { translations, failed, cached, total }
}
