/**
 * Per-library settings for the reader.
 *
 * Two independent choices live here:
 *
 * - the conversation length policy, so a reader can trade context for cost;
 * - the model profiles used for chat, so several API routes can be kept and
 *   one picked quickly. `activeId: ''` means "follow the DSH default", which is
 *   read from `agentDefaultModel` on every request instead of being copied.
 */
import { promises as fsp } from 'node:fs'
import path from 'node:path'

export const SETTINGS_VERSION = 1

export const DEFAULT_SETTINGS = {
  version: SETTINGS_VERSION,
  chat: {
    selectionChars: 6000,
    historyTurns: 8,
    historyChars: 7000,
    historyTurnChars: 1200,
    notesChars: 2000,
    contextBudgetTokens: 42000,
  },
  /**
   * Typesetting of the Chinese edition. These are optional overrides for the
   * LaTeX bundle's own row config; an empty string or a zero means "leave the
   * package default (SimSun, synthetic bold 2, leading 1.2) alone".
   */
  font: {
    family: '',
    bold: '',
    boldFactor: 0,
    linespread: 0,
  },
  models: {
    activeId: '',
    profiles: [],
  },
}

const LIMITS = {
  selectionChars: { min: 200, max: 50_000 },
  historyTurns: { min: 1, max: 50 },
  historyChars: { min: 500, max: 100_000 },
  historyTurnChars: { min: 200, max: 20_000 },
  notesChars: { min: 200, max: 20_000 },
  contextBudgetTokens: { min: 4000, max: 200_000 },
}

const MAX_PROFILES = 20

export function settingsPath(libraryDir) {
  return path.join(libraryDir, '.paper-reader', 'settings.json')
}

function clampNumber(value, fallback, range) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(range.max, Math.max(range.min, Math.round(number)))
}

/** Same clamp without rounding: leading and emboldening are fractional. */
function clampFloat(value, fallback, range) {
  const number = Number(value)
  if (!Number.isFinite(number) || number <= 0) return fallback
  return Math.min(range.max, Math.max(range.min, Math.round(number * 100) / 100))
}

function text(value, limit) {
  return typeof value === 'string' ? value.trim().slice(0, limit) : ''
}

/** Model profiles: `{ id, label, provider, model, reasoningEffort }`. */
export function normalizeProfiles(input) {
  if (!Array.isArray(input)) return []
  const used = new Set()
  const profiles = []
  for (const entry of input.slice(0, MAX_PROFILES)) {
    if (entry === null || typeof entry !== 'object') continue
    const provider = text(entry.provider, 80)
    const model = text(entry.model, 120)
    if (provider === '' || model === '') continue
    let id = text(entry.id, 40)
    if (id === '' || used.has(id)) id = `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    used.add(id)
    profiles.push({
      id,
      label: text(entry.label, 80) || `${provider} · ${model}`,
      provider,
      model,
      reasoningEffort: text(entry.reasoningEffort, 40),
    })
  }
  return profiles
}

/** Clamp a partial settings object onto the defaults. */
export function normalizeSettings(input) {
  const source = input !== null && typeof input === 'object' ? input : {}
  const next = {
    version: SETTINGS_VERSION,
    chat: { ...DEFAULT_SETTINGS.chat },
    font: { ...DEFAULT_SETTINGS.font },
    models: { activeId: '', profiles: normalizeProfiles(source.models?.profiles) },
  }
  for (const [key, range] of Object.entries(LIMITS)) {
    next.chat[key] = clampNumber(source.chat?.[key], DEFAULT_SETTINGS.chat[key], range)
  }
  next.font.family = text(source.font?.family, 80)
  next.font.bold = text(source.font?.bold, 80)
  next.font.boldFactor = clampFloat(source.font?.boldFactor, 0, { min: 1, max: 5 })
  next.font.linespread = clampFloat(source.font?.linespread, 0, { min: 1, max: 2 })
  const activeId = text(source.models?.activeId, 40)
  next.models.activeId = next.models.profiles.some((profile) => profile.id === activeId) ? activeId : ''
  return next
}

export async function loadSettings(libraryDir) {
  try {
    const parsed = JSON.parse(await fsp.readFile(settingsPath(libraryDir), 'utf8'))
    return normalizeSettings(parsed)
  } catch {
    return normalizeSettings(null)
  }
}

/**
 * Read-modify-write on one file, serialized per library.
 *
 * Settings are written from two routes (the length policy and the model
 * profiles); two concurrent writers would otherwise read the same snapshot and
 * the later one would erase the other's change.
 */
const writeQueues = new Map()

export async function saveSettings(libraryDir, patch) {
  const previous = writeQueues.get(libraryDir) ?? Promise.resolve()
  const next = previous.catch(() => {}).then(() => writeSettings(libraryDir, patch))
  writeQueues.set(libraryDir, next)
  try {
    return await next
  } finally {
    if (writeQueues.get(libraryDir) === next) writeQueues.delete(libraryDir)
  }
}

async function writeSettings(libraryDir, patch) {
  const current = await loadSettings(libraryDir)
  const models = patch !== null && typeof patch?.models === 'object' ? patch.models : {}
  const merged = {
    version: SETTINGS_VERSION,
    chat: { ...current.chat, ...(patch !== null && typeof patch?.chat === 'object' ? patch.chat : {}) },
    font: { ...current.font, ...(patch !== null && typeof patch?.font === 'object' ? patch.font : {}) },
    models: {
      activeId: models.activeId === undefined ? current.models.activeId : models.activeId,
      profiles: models.profiles === undefined ? current.models.profiles : models.profiles,
    },
  }
  const next = normalizeSettings(merged)
  const target = settingsPath(libraryDir)
  await fsp.mkdir(path.dirname(target), { recursive: true })
  const temporary = `${target}.${process.pid}.tmp`
  await fsp.writeFile(temporary, JSON.stringify(next, null, 2), 'utf8')
  await fsp.rename(temporary, target)
  return next
}
