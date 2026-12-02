/**
 * Per-paper highlights and notes, stored beside the library.
 * Each note: { id, page, text, note, color, createdAt }
 */
import { createHash } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import path from 'node:path'

export function notesPath(libraryDir, relative) {
  const key = createHash('sha1').update(relative).digest('hex').slice(0, 24)
  return path.join(libraryDir, '.paper-reader', 'notes', `${key}.json`)
}

export async function loadNotes(libraryDir, relative) {
  try {
    const parsed = JSON.parse(await fsp.readFile(notesPath(libraryDir, relative), 'utf8'))
    if (Array.isArray(parsed?.notes)) return parsed.notes
  } catch {
    // no notes yet
  }
  return []
}

export async function saveNotes(libraryDir, relative, notes) {
  const target = notesPath(libraryDir, relative)
  await fsp.mkdir(path.dirname(target), { recursive: true })
  const temporary = `${target}.${process.pid}.tmp`
  await fsp.writeFile(temporary, JSON.stringify({ version: 1, notes }, null, 2), 'utf8')
  await fsp.rename(temporary, target)
}

export async function addNote(libraryDir, relative, input) {
  const notes = await loadNotes(libraryDir, relative)
  const note = {
    id: `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    page: Number(input.page) || 1,
    text: String(input.text ?? '').slice(0, 4000),
    note: String(input.note ?? '').slice(0, 4000),
    createdAt: Date.now(),
  }
  notes.push(note)
  await saveNotes(libraryDir, relative, notes)
  return note
}

export async function deleteNote(libraryDir, relative, id) {
  const notes = await loadNotes(libraryDir, relative)
  const next = notes.filter((note) => note.id !== id)
  await saveNotes(libraryDir, relative, next)
  return next.length !== notes.length
}

/** Replace a note's Markdown body (and, optionally, its quoted passage). */
export async function updateNote(libraryDir, relative, id, patch) {
  const notes = await loadNotes(libraryDir, relative)
  const index = notes.findIndex((note) => note?.id === id)
  if (index < 0) return null
  const current = notes[index]
  const next = {
    ...current,
    note: typeof patch?.note === 'string' ? patch.note.slice(0, 4000) : current.note,
    text: typeof patch?.text === 'string' ? patch.text.slice(0, 4000) : current.text,
    updatedAt: Date.now(),
  }
  notes[index] = next
  await saveNotes(libraryDir, relative, notes)
  return next
}
