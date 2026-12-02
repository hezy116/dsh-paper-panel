/**
 * Chat context assembly for one paper.
 *
 * The reader's chat is its own conversation (not a DSH Session): the Host keeps
 * the messages, and every question is answered against the paper's extracted
 * text. Short papers are sent whole; long ones fall back to an outline plus
 * BM25 retrieval over blocks, so "read the whole paper" still holds within a
 * model's context window.
 */
import { createHash } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { plainText } from './text.js'

export const CONTEXT_BUDGET_TOKENS = 42_000

const CJK = /[\u3400-\u9fff\uf900-\ufaff]/

export function estimateTokens(text) {
  let cjk = 0
  for (const char of text) if (CJK.test(char)) cjk += 1
  return Math.ceil(cjk + (text.length - cjk) / 3.6)
}

function tokenize(text) {
  const tokens = []
  const latin = text.toLowerCase().match(/[a-z0-9]{2,}/g) ?? []
  tokens.push(...latin)
  const cjk = text.match(/[\u3400-\u9fff\uf900-\ufaff]/g) ?? []
  for (let index = 0; index < cjk.length - 1; index += 1) tokens.push(cjk[index] + cjk[index + 1])
  return tokens
}

/** BM25 over page blocks. */
export function retrieve(text, query, limit = 18) {
  const blocks = text.pages.flatMap((page) => page.blocks)
  const documents = blocks.map((block) => tokenize(block.text))
  const averageLength = documents.reduce((sum, tokens) => sum + tokens.length, 0) / Math.max(1, documents.length)
  const documentFrequency = new Map()
  for (const tokens of documents) {
    for (const token of new Set(tokens)) documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1)
  }
  const queryTokens = tokenize(query)
  const k1 = 1.5
  const b = 0.75
  const scored = blocks.map((block, index) => {
    const tokens = documents[index]
    const frequency = new Map()
    for (const token of tokens) frequency.set(token, (frequency.get(token) ?? 0) + 1)
    let score = 0
    for (const token of queryTokens) {
      const df = documentFrequency.get(token)
      if (df === undefined) continue
      const idf = Math.log(1 + (documents.length - df + 0.5) / (df + 0.5))
      const tf = frequency.get(token) ?? 0
      if (tf === 0) continue
      score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * tokens.length) / Math.max(1, averageLength))))
    }
    return { block, index, score }
  })
  return scored
    .filter((entry) => entry.score > 0)
    .sort((a, b2) => b2.score - a.score)
    .slice(0, limit)
}

function outline(text) {
  const blocks = text.pages.flatMap((page) => page.blocks)
  const sizes = blocks.map((block) => block.size).sort((a, b) => a - b)
  const median = sizes[Math.floor(sizes.length / 2)] ?? 10
  return blocks
    .filter((block) => block.size > median * 1.12 && block.text.length < 160)
    .slice(0, 60)
    .map((block) => `[p.${block.page}] ${block.text}`)
    .join('\n')
}

function pageText(text) {
  return text.pages
    .map((page) => `[[p.${page.page}]]\n${page.blocks.map((block) => block.text).join('\n')}`)
    .join('\n\n')
}

/**
 * Choose what the model sees for one question.
 * @returns {{ mode: 'full'|'retrieval', body: string, tokens: number, blockIds: string[] }}
 */
export function buildContext(text, question, options = {}) {
  const budget = options.budgetTokens ?? CONTEXT_BUDGET_TOKENS
  const full = pageText(text)
  const fullTokens = estimateTokens(full)
  if (fullTokens <= budget) {
    return {
      mode: 'full',
      body: full,
      tokens: fullTokens,
      blockIds: text.pages.flatMap((page) => page.blocks.map((block) => block.id)),
    }
  }

  const ranked = retrieve(text, question, options.limit ?? 24)
  const selected = new Map()
  for (const entry of ranked) {
    selected.set(entry.block.id, entry.block)
    // Include the neighbouring block so a split paragraph stays readable.
    const siblings = text.pages.find((page) => page.page === entry.block.page)?.blocks ?? []
    const position = siblings.findIndex((block) => block.id === entry.block.id)
    for (const neighbour of [siblings[position - 1], siblings[position + 1]]) {
      if (neighbour !== undefined) selected.set(neighbour.id, neighbour)
    }
  }
  const body = [
    'Outline:',
    outline(text),
    '',
    'Relevant passages:',
    ...[...selected.values()]
      .sort((a, b) => (a.page === b.page ? a.y - b.y : a.page - b.page))
      .map((block) => `[p.${block.page}] ${block.text}`),
  ].join('\n')

  return { mode: 'retrieval', body, tokens: estimateTokens(body), blockIds: [...selected.keys()] }
}

const HISTORY_TURNS = 8
const HISTORY_CHARS = 7000
const HISTORY_TURN_CHARS = 1200
const NOTES_CHARS = 2000

/**
 * The reader's saved notes, newest first, as one text block.
 *
 * Notes are the reader's own observations, so a question can refer to them
 * ("为什么这里说和我的笔记矛盾？"). They are capped because a paper can collect
 * hundreds of notes and the paper text already takes most of the window.
 */
export function buildNotesBlock(notes, maxChars = NOTES_CHARS) {
  if (!Array.isArray(notes) || notes.length === 0) return ''
  const ordered = [...notes].sort((a, b) => (Number(b?.createdAt) || 0) - (Number(a?.createdAt) || 0))
  const lines = []
  let used = 0
  for (const note of ordered) {
    const page = Number(note?.page) || 1
    // One note is capped at 4000 chars by the store; clip it again so a single
    // long annotation cannot crowd out the paper text.
    const quote = String(note?.text ?? '').trim().slice(0, 600)
    const body = String(note?.note ?? '').trim().slice(0, 800)
    if (quote === '' && body === '') continue
    const line = quote === '' ? `[p.${page}] ${body}` : `[p.${page}] "${quote}"${body === '' ? '' : ` — ${body}`}`
    if (lines.length > 0 && used + line.length > maxChars) break
    lines.push(line)
    used += line.length + 1
  }
  return lines.join('\n')
}

/**
 * Earlier turns as plain text.
 *
 * The conversation is sent as ONE user turn, never as replayed assistant
 * Messages: a replayed assistant turn has to carry the producing model's
 * `source` metadata, and omitting it made every follow-up question fail
 * (the model never answered the second question). A single input turn is the
 * shape the first question already proves works for every provider, and it
 * keeps the same history whether or not the model exposes replay state.
 */
export function buildTranscript(history, limits = {}) {
  const turns = limits.turns ?? HISTORY_TURNS
  const maxChars = limits.chars ?? HISTORY_CHARS
  const turnChars = limits.turnChars ?? HISTORY_TURN_CHARS
  const lines = []
  let used = 0
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const message = history[index]
    const text = String(message?.text ?? '').trim()
    if (text === '') continue
    const clipped = text.length > turnChars ? `${text.slice(0, turnChars)}…` : text
    const block = `${message.role === 'user' ? 'User' : 'Assistant'}: ${clipped}`
    if (used + block.length > maxChars) break
    lines.unshift(block)
    used += block.length + 2
    if (lines.length >= turns) break
  }
  return lines.join('\n\n')
}

export function buildMessages({
  paper,
  text,
  question,
  selection,
  notes = [],
  notesChars,
  history = [],
  budgetTokens,
  historyTurns,
  historyChars,
  historyTurnChars,
}) {
  const context = buildContext(text, `${question}\n${selection ?? ''}`, { budgetTokens })
  const system = [
    'You are a careful research assistant helping the user read one paper.',
    'Answer only from the supplied paper text; if the paper does not say, say so.',
    'Cite pages as [p.<number>]. Keep formulas and symbols exactly as written.',
    'Reply in the language the user writes in.',
    'Earlier questions and answers, when present, appear inside <conversation-so-far>; keep continuity with them.',
    'The reader\'s own annotations appear inside <notes>; treat them as the user\'s opinions and use them when the question refers to them.',
    paper.title === undefined ? '' : `Paper: ${paper.title}`,
  ]
    .filter(Boolean)
    .join('\n')

  const transcript = buildTranscript(history, {
    turns: historyTurns,
    chars: historyChars,
    turnChars: historyTurnChars,
  })
  const parts = []
  if (transcript !== '') parts.push(`<conversation-so-far>\n${transcript}\n</conversation-so-far>`)
  parts.push(`<paper-text>\n${context.body}\n</paper-text>`)
  if (typeof selection === 'string' && selection.trim() !== '') {
    parts.push(`<selected-passage>\n${selection.trim()}\n</selected-passage>`)
  }
  const notesBlock = buildNotesBlock(notes, notesChars)
  if (notesBlock !== '') parts.push(`<notes>\n${notesBlock}\n</notes>`)
  parts.push(`<question>\n${question}\n</question>`)

  const messages = [{ role: 'user', content: [{ type: 'text', text: parts.join('\n\n') }] }]
  return { system, messages, context, turns: transcript === '' ? 0 : countTurns(history), notes: notesBlock === '' ? 0 : notes.length }
}

function countTurns(history) {
  return history.filter((message) => typeof message?.text === 'string' && message.text.trim() !== '').length
}


const reasoningCache = new Map()

/**
 * Pick a reasoning effort the exact model route actually supports.
 *
 * The reader inherits the agent's default selection, which may name an effort
 * this model does not expose; asking for it would make the call fail instead of
 * answering, so the request falls back to the model's own default effort.
 */
export async function pickReasoningEffort(llm, provider, model, desired) {
  if (typeof desired !== 'string' || desired === '') return undefined
  const key = `${provider}\u0000${model}`
  let resolved = reasoningCache.get(key)
  if (resolved === undefined) {
    try {
      resolved = await llm.resolveModelInfo(provider, model)
    } catch {
      resolved = null
    }
    reasoningCache.set(key, resolved)
  }
  const reasoning = resolved?.reasoning
  const efforts = Array.isArray(reasoning?.efforts) ? reasoning.efforts : null
  if (efforts === null) return undefined
  if (efforts.some((effort) => effort?.id === desired)) return desired
  return typeof reasoning?.defaultEffort === 'string' ? reasoning.defaultEffort : undefined
}

/**
 * Stream one answer through the Host's model service.
 *
 * Every observable step of the model call is forwarded, so the reader can show
 * what is happening instead of a generic spinner: reasoning text (when the
 * model streams it), answer text, token usage and the finish reason.
 */
export async function* streamAnswer({
  llm,
  provider,
  model,
  system,
  messages,
  signal,
  temperature = 0.2,
  reasoningEffort,
}) {
  const options = { provider, model, system, messages, signal, temperature }
  if (typeof reasoningEffort === 'string' && reasoningEffort !== '') options.reasoningEffort = reasoningEffort
  const stream = llm.stream(options)
  for await (const chunk of stream) {
    if (chunk.type === 'reasoning-delta') {
      if (typeof chunk.text === 'string' && chunk.text !== '') yield { type: 'reasoning', text: chunk.text }
    } else if (chunk.type === 'text-delta') {
      if (typeof chunk.text === 'string' && chunk.text !== '') yield { type: 'delta', text: chunk.text }
    } else if (chunk.type === 'usage') {
      yield { type: 'usage', usage: chunk.usage }
    } else if (chunk.type === 'finish') {
      yield { type: 'finish', reason: chunk.reason }
    }
  }
}

export { plainText }

/** Per-paper conversation store, beside the library. */
export function chatPath(libraryDir, relative) {
  const key = createHash('sha1').update(relative).digest('hex').slice(0, 24)
  return path.join(libraryDir, '.paper-reader', 'chats', `${key}.json`)
}

export async function loadChat(libraryDir, relative) {
  try {
    const parsed = JSON.parse(await fsp.readFile(chatPath(libraryDir, relative), 'utf8'))
    if (Array.isArray(parsed?.messages)) return parsed.messages
  } catch {
    // no conversation yet
  }
  return []
}

export async function saveChat(libraryDir, relative, messages) {
  const target = chatPath(libraryDir, relative)
  await fsp.mkdir(path.dirname(target), { recursive: true })
  const temporary = `${target}.${process.pid}.tmp`
  await fsp.writeFile(temporary, JSON.stringify({ version: 1, messages }, null, 2), 'utf8')
  await fsp.rename(temporary, target)
}
