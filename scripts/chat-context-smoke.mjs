/**
 * Offline checks for chat context assembly.
 *
 * A small fake paper text stands in for a real one: the assertions cover the
 * full-text vs retrieval decision, BM25 ranking, selection injection and the
 * "one user turn, never replayed assistant Messages" rule that keeps multi-turn
 * conversations working.
 */
import assert from 'node:assert/strict'
import { buildContext, buildMessages, buildNotesBlock, retrieve } from '../src/host/chat.js'

function makeText(blockCount, sentences) {
  const blocks = []
  for (let index = 0; index < blockCount; index += 1) {
    blocks.push({
      id: `p1b${index}`,
      page: 1,
      x: 50,
      y: 800 - index * 20,
      size: 10,
      text: `${sentences[index % sentences.length]} This is paragraph ${index}.`,
    })
  }
  return { version: 1, pages: [{ page: 1, width: 595, height: 842, blocks }], characters: 0, scanned: false }
}

const shortText = makeText(3, ['A short paper about flow matching.'])
assert.equal(buildContext(shortText, 'What is the method?').mode, 'full')
assert.equal(
  buildContext(makeText(400, ['Filler text about training.']), 'What is the method?', { budgetTokens: 200 }).mode,
  'retrieval',
)

const longText = makeText(30, [
  'We minimize the optimal transport distance between generated and real features.',
  'The reconstruction loss keeps the latent space informative.',
  'Classifier-free guidance improves sample quality.',
])
const ranked = retrieve(longText, 'optimal transport distance', 3)
assert.ok(ranked.length > 0)
assert.ok(/optimal transport/i.test(ranked[0].block.text))

const context = buildContext(longText, 'How is the distribution matched?', { budgetTokens: 120 })
assert.equal(context.mode, 'retrieval')
assert.ok(context.body.includes('Relevant passages'))

const assembled = buildMessages({
  paper: { title: 'A paper' },
  text: longText,
  question: 'What loss is used?',
  selection: 'optimal transport distance',
  history: [
    { role: 'user', text: 'Earlier question' },
    { role: 'assistant', text: 'Earlier answer' },
  ],
  budgetTokens: 120,
})
assert.equal(assembled.messages.length, 1, 'the conversation is one user turn, never replayed assistant Messages')
assert.equal(assembled.messages[0].role, 'user')
assert.ok(assembled.system.includes('A paper'))
const last = assembled.messages.at(-1)
assert.ok(last.content[0].text.includes('<selected-passage>'))
assert.ok(last.content[0].text.includes('<question>'))
assert.ok(last.content[0].text.includes('<conversation-so-far>'))
assert.ok(last.content[0].text.includes('Assistant: Earlier answer'))
console.log('chat context ok:', context.mode, context.tokens, 'tokens')

// Saved notes: newest first, page-labelled, and capped.
const notes = [
  { id: 'a', page: 3, text: 'first quote', note: 'older', createdAt: 1000 },
  { id: 'b', page: 1, text: 'second quote', note: 'newer', createdAt: 2000 },
  { id: 'c', page: 9, text: '', note: '', createdAt: 3000 },
]
const notesBlock = buildNotesBlock(notes)
assert.ok(notesBlock.startsWith('[p.1] "second quote" — newer'), notesBlock)
assert.ok(notesBlock.includes('[p.3] "first quote" — older'))
assert.ok(!notesBlock.includes('[p.9]'), 'empty notes are skipped')
assert.equal(buildNotesBlock([]), '')
const capped = buildNotesBlock(
  Array.from({ length: 40 }, (_, index) => ({ page: 1, text: `quote ${index}`.padEnd(120, 'x'), note: 'y', createdAt: index })),
  300,
)
assert.ok(capped.length <= 420, `the notes block is capped, got ${capped.length}`)

const withNotes = buildMessages({ paper: {}, text: shortText, question: 'q', notes })
const prompt = withNotes.messages[0].content[0].text
assert.ok(prompt.includes('<notes>') && prompt.includes('[p.1] "second quote"'))
assert.equal(withNotes.notes, 3)

const withoutNotes = buildMessages({ paper: {}, text: shortText, question: 'q' })
assert.ok(!withoutNotes.messages[0].content[0].text.includes('<notes>'), 'no notes, no block')
assert.equal(withoutNotes.notes, 0)
console.log('notes block ok:', notesBlock.split('\n').length, 'lines')
