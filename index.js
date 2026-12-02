/**
 * dsh-paper-panel — Host half.
 *
 * Owns the paper library directory, exposes it to the browser half over
 * authenticated HTTP routes, and (later milestones) extraction, translation and
 * chat. This file has no dependencies beyond Node built-ins so a local install
 * works without an install step for the Host side.
 */
import { createReadStream, promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
// First import on purpose: its evaluation records that this row was loaded.
import { bootTrace } from './src/host/boot-trace.js'
import {
  createFolder,
  deleteFolder,
  importArxiv,
  importBytes,
  importUrl,
  listLibrary,
  movePaper,
  paperArxivId,
  readMeta,
  renameFolder,
  renamePaper,
  resolveInside,
  writeMeta,
} from './src/host/library.js'
import {
  describeEfforts,
  describeModel,
  listModels,
  listProviders,
  resolveChatModel,
} from './src/host/models.js'
import { loadPaperText } from './src/host/text.js'
import { searchLibrary } from './src/host/search.js'
import { buildMessages, loadChat, pickReasoningEffort, saveChat, streamAnswer } from './src/host/chat.js'
import { addNote, deleteNote, loadNotes, updateNote } from './src/host/notes.js'
import { loadSettings, normalizeSettings, saveSettings } from './src/host/settings.js'
import { listTrash, moveToTrash, restoreTrash } from './src/host/trash.js'

/**
 * The Chinese-edition feature lives in the optional `dsh-paper-panel-latex`
 * bundle, because it needs a local TeX installation. That bundle provides a
 * service; this one only routes to it. Without the bundle every translate route
 * explains that the extension is missing instead of failing obscurely.
 */
const TRANSLATION_SERVICE = 'paperReaderTranslation'

export const name = 'dsh-paper-panel'

const API_PREFIX = '/api/paper-reader'
const WEB_PREFIX = '/paper-reader'

function defaultLibraryDir() {
  return path.join(os.homedir(), 'Documents', 'DSH Papers')
}

function resolveLibraryDir(config) {
  const configured = typeof config?.libraryDir === 'string' ? config.libraryDir.trim() : ''
  return path.resolve(configured.length > 0 ? configured : defaultLibraryDir())
}

/**
 * The panel can point the library somewhere else without editing the plugin
 * row: the choice lands in a small file outside the library (settings cannot
 * live inside a directory that does not exist yet).
 */
function overridePath() {
  return path.join(os.homedir(), '.paper-reader', 'config.json')
}

async function readLibraryOverride() {
  try {
    const parsed = JSON.parse(await fsp.readFile(overridePath(), 'utf8'))
    const value = typeof parsed?.libraryDir === 'string' ? parsed.libraryDir.trim() : ''
    return {
      dir: value === '' ? null : path.resolve(value),
      // First-run guidance: the panel asks once where the library should live and
      // remembers the answer even when it is the built-in default.
      onboarded: parsed?.onboarded === true,
    }
  } catch {
    return { dir: null, onboarded: false }
  }
}

async function writeLibraryOverride(dir, onboarded = null) {
  const current = await readLibraryOverride()
  const target = overridePath()
  await fsp.mkdir(path.dirname(target), { recursive: true })
  const temporary = `${target}.${process.pid}.tmp`
  const body = {
    version: 1,
    libraryDir: dir,
    onboarded: onboarded === null ? current.onboarded : onboarded === true,
  }
  await fsp.writeFile(temporary, JSON.stringify(body, null, 2), 'utf8')
  await fsp.rename(temporary, target)
}

/** `~/Documents/DSH Papers` instead of an absolute path in the sidebar. */
function displayDirectory(dir) {
  const home = os.homedir()
  if (dir === home) return '~'
  if (dir.startsWith(home + path.sep)) {
    return `~/${dir.slice(home.length + 1).split(path.sep).filter(Boolean).join('/')}`
  }
  return dir
}

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

function textResponse(text, status = 200) {
  return new Response(text, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  })
}

async function servePdfFile(file, request) {
  let stat
  try {
    stat = await fsp.stat(file)
  } catch {
    return textResponse('Not found', 404)
  }
  if (!stat.isFile()) return textResponse('Not found', 404)

  const total = stat.size
  const headers = {
    'content-type': 'application/pdf',
    'accept-ranges': 'bytes',
    'cache-control': 'no-store',
  }
  const range = request.headers.get('range')
  if (typeof range === 'string' && range.length > 0) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim())
    if (match === null) {
      return new Response(null, { status: 416, headers: { 'content-range': `bytes */${total}` } })
    }
    let start = match[1] === '' ? null : Number(match[1])
    let end = match[2] === '' ? null : Number(match[2])
    if (start === null && end === null) {
      return new Response(null, { status: 416, headers: { 'content-range': `bytes */${total}` } })
    }
    if (start === null) {
      start = Math.max(0, total - end)
      end = total - 1
    } else if (end === null || end >= total) {
      end = total - 1
    }
    if (start > end || start >= total) {
      return new Response(null, { status: 416, headers: { 'content-range': `bytes */${total}` } })
    }
    const stream = Readable.toWeb(createReadStream(file, { start, end }))
    return new Response(stream, {
      status: 206,
      headers: {
        ...headers,
        'content-range': `bytes ${start}-${end}/${total}`,
        'content-length': String(end - start + 1),
      },
    })
  }

  const stream = Readable.toWeb(createReadStream(file))
  return new Response(stream, {
    status: 200,
    headers: { ...headers, 'content-length': String(total) },
  })
}

async function servePdf(root, request) {
  const url = new URL(request.url)
  const rel = url.searchParams.get('path') ?? ''
  if (rel.length === 0) return jsonResponse({ ok: false, error: 'missing path' }, 400)
  const file = resolveInside(root, rel)
  if (file === null) return jsonResponse({ ok: false, error: 'path outside library' }, 400)
  return servePdfFile(file, request)
}

/** Read a JSON POST body, or null for non-POST/malformed requests. */
async function readJsonBody(request) {
  if (request.method !== 'POST') return null
  try {
    const body = await request.json()
    return body !== null && typeof body === 'object' ? body : null
  } catch {
    return null
  }
}

function endpointOf(request) {  let pathname
  try {
    pathname = new URL(request.url).pathname
  } catch {
    return null
  }
  for (const prefix of [API_PREFIX, WEB_PREFIX]) {
    if (pathname === prefix) return '/'
    if (pathname.startsWith(prefix + '/')) return pathname.slice(prefix.length)
  }
  return null
}

function authorize(ctx, request) {
  const connection = ctx.get('connection')
  if (connection === undefined || connection === null || typeof connection.admit !== 'function') return null
  try {
    const admission = connection.admit({ headers: request.headers })
    if (admission !== null && typeof admission === 'object' && admission.rejection !== undefined) {
      return admission.rejection
    }
  } catch {
    return 403
  }
  return null
}

export function apply(ctx, config) {
  const configuredDir = typeof config?.libraryDir === 'string' ? config.libraryDir.trim() : ''
  // The library can move at runtime (the panel's settings dialog), so every
  // handler reads the current value instead of a captured constant.
  let libraryDir = resolveLibraryDir(config)
  let librarySource = configuredDir === '' ? 'default' : 'config'
  fsp.mkdir(libraryDir, { recursive: true }).catch(() => {})

  // A small on-disk trace: when the panel cannot reach the Host, this file says
  // whether apply() ran at all and which registrations failed.
  const tracePath = () => path.join(libraryDir, '.paper-reader', 'host.log')
  const trace = (message) => {
    bootTrace(message)
    try {
      fsp
        .mkdir(path.dirname(tracePath()), { recursive: true })
        .then(() => fsp.appendFile(tracePath(), `${new Date().toISOString()} ${message}\n`, 'utf8'))
        .catch(() => {})
    } catch {
      // diagnostics must never break the plugin
    }
  }
  trace(`apply: libraryDir=${libraryDir}`)

  // A directory chosen from the panel beats the built-in default; an explicit
  // plugin-row config still beats both. `/library` waits for this read, so a
  // first paint never shows the first-run prompt to someone who already answered
  // it.
  let onboarded = false
  let overrideReady = Promise.resolve()
  if (configuredDir === '') {
    overrideReady = readLibraryOverride()
      .then((chosen) => {
        onboarded = chosen.onboarded
        if (chosen.dir !== null && chosen.dir !== libraryDir) {
          libraryDir = chosen.dir
          librarySource = 'override'
          fsp.mkdir(libraryDir, { recursive: true }).catch(() => {})
          trace(`library override: ${libraryDir}`)
        }
      })
      .catch(() => {})
  }

  const libraryInfo = () => ({
    libraryDir,
    libraryLabel: displayDirectory(libraryDir),
    librarySource,
    defaultDir: defaultLibraryDir(),
    onboarded,
  })

  // Looked up per request: the optional bundle may be installed (or removed) any
  // time after this plugin loads.
  const translationBackend = () => {
    const backend = readService(ctx, TRANSLATION_SERVICE)
    return backend !== null && typeof backend?.checkCompilable === 'function' ? backend : null
  }

  /** Remember an arXiv id the extension resolved from the title. */
  const rememberArxivId = async (rel, arxivId) => {
    if (typeof arxivId !== 'string' || arxivId === '') return
    try {
      const meta = await readMeta(libraryDir)
      const record = meta.papers[rel] ?? {}
      if (record.arxivId === arxivId) return
      meta.papers[rel] = { ...record, arxivId }
      await writeMeta(libraryDir, meta)
    } catch {
      // the id still applies to this run
    }
  }

  const handler = async (request) => {
    const rejection = authorize(ctx, request)
    if (rejection !== null) return new Response('Unauthorized', { status: rejection })

    const endpoint = endpointOf(request)
    if (endpoint === null) return textResponse('Not found', 404)

    if (endpoint === '/ping') {
      return jsonResponse({
        ok: true,
        plugin: name,
        version: '0.1.0',
        libraryDir,
        transport: new URL(request.url).pathname.startsWith(API_PREFIX) ? 'api' : 'web',
      })
    }
    if (endpoint === '/search') {
      // Full-text search over the extracted text of every paper. The list filter
      // in the panel stays instant; this answers "which paper mentions …".
      const url = new URL(request.url)
      const query = (url.searchParams.get('q') ?? '').trim()
      if (query === '') return jsonResponse({ ok: true, query, results: [], scanned: 0, total: 0, truncated: false })
      if (query.length < 2) return jsonResponse({ ok: true, query, results: [], scanned: 0, total: 0, truncated: false })
      try {
        const found = await searchLibrary(libraryDir, query, { limit: 60, timeBudgetMs: 8000 })
        return jsonResponse({ ok: true, query, ...found })
      } catch (error) {
        return jsonResponse({ ok: false, error: String(error?.message ?? error) }, 500)
      }
    }
    if (endpoint === '/library') {
      try {
        await overrideReady
        const listing = await listLibrary(libraryDir)
        return jsonResponse({ ok: true, ...listing, ...libraryInfo() })
      } catch (error) {
        return jsonResponse({ ok: false, error: String(error) }, 500)
      }
    }
    if (endpoint === '/library-dir') {
      if (request.method === 'POST') {
        const payload = await readJsonBody(request)
        if (payload === null) return jsonResponse({ ok: false, error: 'invalid body' }, 400)
        const wanted = typeof payload.path === 'string' ? payload.path.trim() : ''
        const next = path.resolve(wanted === '' ? defaultLibraryDir() : wanted)
        try {
          await fsp.mkdir(next, { recursive: true })
        } catch (error) {
          return jsonResponse({ ok: false, error: `无法使用这个目录：${String(error?.message ?? error)}` }, 400)
        }
        try {
          // Choosing a folder (or accepting the default) answers the first-run
          // prompt for good.
          onboarded = true
          await writeLibraryOverride(wanted === '' ? '' : next, true)
        } catch (error) {
          return jsonResponse({ ok: false, error: `无法保存目录设置：${String(error?.message ?? error)}` }, 500)
        }
        libraryDir = next
        librarySource = wanted === '' ? 'default' : 'override'
        trace(`library dir changed: ${libraryDir}`)
        const listing = await listLibrary(libraryDir)
        return jsonResponse({ ok: true, ...listing, ...libraryInfo() })
      }
      return jsonResponse({ ok: true, ...libraryInfo() })
    }
    if (endpoint === '/onboard') {
      // The first-run prompt is answered without touching the folder when the
      // reader accepts the default; it just never asks again.
      if (request.method !== 'POST') return jsonResponse({ ok: false, error: 'method not allowed' }, 405)
      onboarded = true
      try {
        if (configuredDir === '') {
          await writeLibraryOverride(librarySource === 'default' ? '' : libraryDir, true)
        }
      } catch (error) {
        trace(`onboard persist failed: ${String(error?.message ?? error)}`)
      }
      return jsonResponse({ ok: true, ...libraryInfo() })
    }
    if (endpoint === '/text') {
      const rel = new URL(request.url).searchParams.get('path') ?? ''
      const file = resolveInside(libraryDir, rel)
      if (rel === '' || file === null) return jsonResponse({ ok: false, error: 'bad path' }, 400)
      try {
        const text = await loadPaperText(libraryDir, rel)
        return jsonResponse({
          ok: true,
          pages: text.pages.length,
          characters: text.characters,
          scanned: text.scanned,
          cached: text.cached,
        })
      } catch (error) {
        return jsonResponse({ ok: false, error: String(error?.message ?? error) }, 500)
      }
    }
    if (endpoint === '/import') {
      const url = new URL(request.url)
      const arxiv = url.searchParams.get('arxiv')
      const link = url.searchParams.get('url')
      if ((arxiv === null || arxiv === '') && (link === null || link === '')) {
        return jsonResponse({ ok: false, error: 'missing arxiv or url' }, 400)
      }
      try {
        const result = arxiv !== null && arxiv !== ''
          ? await importArxiv(libraryDir, arxiv)
          : await importUrl(libraryDir, link)
        return jsonResponse({ ok: true, ...result })
      } catch (error) {
        return jsonResponse({ ok: false, error: String(error?.message ?? error) }, 500)
      }
    }
    if (endpoint === '/notes') {
      const url = new URL(request.url)
      const rel = url.searchParams.get('path') ?? ''
      if (rel === '' || resolveInside(libraryDir, rel) === null) {
        return jsonResponse({ ok: false, error: 'bad path' }, 400)
      }
      return jsonResponse({ ok: true, notes: await loadNotes(libraryDir, rel) })
    }
    if (endpoint === '/notes/add' || endpoint === '/notes/delete' || endpoint === '/notes/edit') {
      const url = new URL(request.url)
      const body = await readJsonBody(request)
      const rel = url.searchParams.get('path') ?? (typeof body?.path === 'string' ? body.path : '')
      if (rel === '' || resolveInside(libraryDir, rel) === null) {
        return jsonResponse({ ok: false, error: 'bad path' }, 400)
      }
      if (endpoint === '/notes/add') {
        // A selected passage easily exceeds a URL, so the body carries it.
        const note = await addNote(libraryDir, rel, {
          page: body?.page !== undefined ? String(body.page) : (url.searchParams.get('page') ?? '1'),
          text: typeof body?.text === 'string' ? body.text : (url.searchParams.get('text') ?? ''),
          note: typeof body?.note === 'string' ? body.note : (url.searchParams.get('note') ?? ''),
        })
        return jsonResponse({ ok: true, note })
      }
      if (endpoint === '/notes/edit') {
        const id = url.searchParams.get('id') ?? (typeof body?.id === 'string' ? body.id : '')
        if (id === '') return jsonResponse({ ok: false, error: 'missing id' }, 400)
        const note = await updateNote(libraryDir, rel, id, {
          note: typeof body?.note === 'string' ? body.note : undefined,
          text: typeof body?.text === 'string' ? body.text : undefined,
        })
        if (note === null) return jsonResponse({ ok: false, error: 'note not found' }, 404)
        return jsonResponse({ ok: true, note })
      }
      const removed = await deleteNote(libraryDir, rel, url.searchParams.get('id') ?? '')
      return jsonResponse({ ok: true, removed })
    }
    if (endpoint === '/folders') {
      const payload = await readJsonBody(request)
      if (payload === null) return jsonResponse({ ok: false, error: 'invalid body' }, 400)
      try {
        const result = await createFolder(libraryDir, payload.name ?? payload.path ?? '')
        return jsonResponse({ ok: true, ...result })
      } catch (error) {
        return jsonResponse({ ok: false, error: String(error?.message ?? error) }, 400)
      }
    }
    if (endpoint === '/folders/delete') {
      const payload = await readJsonBody(request)
      if (payload === null) return jsonResponse({ ok: false, error: 'invalid body' }, 400)
      try {
        const result = await deleteFolder(libraryDir, payload.path ?? '')
        return jsonResponse({ ok: true, ...result })
      } catch (error) {
        return jsonResponse({ ok: false, error: String(error?.message ?? error) }, 400)
      }
    }
    if (endpoint === '/move') {
      const payload = await readJsonBody(request)
      if (payload === null) return jsonResponse({ ok: false, error: 'invalid body' }, 400)
      const rel = typeof payload.path === 'string' ? payload.path : ''
      if (rel === '' || resolveInside(libraryDir, rel) === null) {
        return jsonResponse({ ok: false, error: 'bad path' }, 400)
      }
      try {
        const target = typeof payload.dir === 'string' ? payload.dir : ''
        if (target.trim() !== '') await createFolder(libraryDir, target)
        const result = await movePaper(libraryDir, rel, target)
        return jsonResponse({ ok: true, ...result })
      } catch (error) {
        return jsonResponse({ ok: false, error: String(error?.message ?? error) }, 400)
      }
    }
    if (endpoint === '/settings') {
      if (request.method === 'POST') {
        const payload = await readJsonBody(request)
        if (payload === null) return jsonResponse({ ok: false, error: 'invalid settings body' }, 400)
        try {
          const settings = await saveSettings(libraryDir, payload)
          return jsonResponse({ ok: true, settings })
        } catch (error) {
          return jsonResponse({ ok: false, error: String(error?.message ?? error) }, 500)
        }
      }
      const settings = await loadSettings(libraryDir)
      return jsonResponse({ ok: true, settings, defaults: normalizeSettings(null) })
    }
    if (endpoint === '/models') {
      // Model profiles for chat: the DSH default route, the API routes DSH has
      // configured, and the profiles this library saved.
      const llm = ctx.get('llm')
      const url = new URL(request.url)
      if (request.method === 'POST') {
        const payload = await readJsonBody(request)
        if (payload === null) return jsonResponse({ ok: false, error: 'invalid models body' }, 400)
        try {
          await saveSettings(libraryDir, {
            models: {
              activeId: typeof payload.activeId === 'string' ? payload.activeId : undefined,
              profiles: Array.isArray(payload.profiles) ? payload.profiles : undefined,
            },
          })
        } catch (error) {
          return jsonResponse({ ok: false, error: String(error?.message ?? error) }, 500)
        }
      }
      const provider = url.searchParams.get('provider') ?? ''
      const model = url.searchParams.get('model') ?? ''
      if (provider !== '' && model !== '') {
        const info = await describeModel(llm, provider, model)
        return jsonResponse({ ok: true, info: { ...info, efforts: describeEfforts({ reasoning: info.reasoning }) } })
      }
      if (provider !== '') {
        return jsonResponse({ ok: true, provider, models: await listModels(llm, provider) })
      }
      const settings = await loadSettings(libraryDir)
      const selected = ctx.get('agentDefaultModel')?.currentSelection?.() ?? null
      const fallback = selected === null ? null : await describeModel(llm, selected.provider, selected.model)
      const profiles = []
      for (const profile of settings.models.profiles) {
        const info = await describeModel(llm, profile.provider, profile.model)
        profiles.push({ ...profile, name: info.name })
      }
      const active =
        settings.models.activeId === ''
          ? null
          : profiles.find((profile) => profile.id === settings.models.activeId) ?? null
      return jsonResponse({
        ok: true,
        providers: listProviders(llm),
        default: fallback === null ? null : { ...fallback, reasoningEffort: selected?.reasoningEffort ?? '' },
        profiles,
        activeId: settings.models.activeId,
        active,
      })
    }
    if (endpoint === '/trash') {
      return jsonResponse({ ok: true, items: await listTrash(libraryDir) })
    }
    if (endpoint === '/delete' || endpoint === '/restore') {
      const payload = await readJsonBody(request)
      if (payload === null) return jsonResponse({ ok: false, error: 'invalid body' }, 400)
      try {
        if (endpoint === '/delete') {
          const rel = typeof payload.path === 'string' ? payload.path : ''
          if (rel === '' || resolveInside(libraryDir, rel) === null) {
            return jsonResponse({ ok: false, error: 'bad path' }, 400)
          }
          return jsonResponse({ ok: true, ...(await moveToTrash(libraryDir, rel)) })
        }
        const id = typeof payload.id === 'string' ? payload.id : ''
        if (id === '') return jsonResponse({ ok: false, error: 'missing id' }, 400)
        return jsonResponse({ ok: true, ...(await restoreTrash(libraryDir, id)) })
      } catch (error) {
        return jsonResponse({ ok: false, error: String(error?.message ?? error) }, 400)
      }
    }
    if (endpoint === '/rename') {
      const payload = await readJsonBody(request)
      if (payload === null) return jsonResponse({ ok: false, error: 'invalid rename body' }, 400)
      const rel = typeof payload.path === 'string' ? payload.path : ''
      const name = typeof payload.name === 'string' ? payload.name : ''
      const kind = payload.kind === 'folder' ? 'folder' : 'paper'
      if (rel === '' || resolveInside(libraryDir, rel) === null) {
        return jsonResponse({ ok: false, error: 'bad path' }, 400)
      }
      try {
        const result =
          kind === 'folder'
            ? await renameFolder(libraryDir, rel, name)
            : await renamePaper(libraryDir, rel, name)
        return jsonResponse({ ok: true, ...result })
      } catch (error) {
        return jsonResponse({ ok: false, error: String(error?.message ?? error) }, 500)
      }
    }
    if (endpoint === '/upload') {
      if (request.method !== 'POST') {
        return jsonResponse({ ok: false, error: 'upload requires POST' }, 405)
      }
      const url = new URL(request.url)
      const name = (url.searchParams.get('name') ?? '').trim()
      let bytes
      try {
        bytes = new Uint8Array(await request.arrayBuffer())
      } catch (error) {
        return jsonResponse({ ok: false, error: String(error?.message ?? error) }, 400)
      }
      if (bytes.length === 0) return jsonResponse({ ok: false, error: 'empty upload' }, 400)
      if (bytes.length > 200 * 1024 * 1024) {
        return jsonResponse({ ok: false, error: 'the file is larger than 200 MB' }, 413)
      }
      try {
        const result = await importBytes(libraryDir, bytes, name)
        return jsonResponse({ ok: true, ...result })
      } catch (error) {
        return jsonResponse({ ok: false, error: String(error?.message ?? error) }, 400)
      }
    }
    if (endpoint === '/translation' || endpoint === '/translation/cancel') {
      const url = new URL(request.url)
      const rel = url.searchParams.get('path') ?? ''
      const file = rel === '' ? null : resolveInside(libraryDir, rel)
      if (file === null) return jsonResponse({ ok: false, error: 'bad path' }, 400)
      let stat
      try {
        stat = await fsp.stat(file)
      } catch {
        return jsonResponse({ ok: false, error: 'paper not found' }, 404)
      }
      const backend = translationBackend()
      if (backend === null) {
        return jsonResponse({
          ok: true,
          status: 'none',
          phase: null,
          completed: 0,
          total: 0,
          failed: 0,
          error: null,
          problems: [],
          pages: null,
          extension: false,
        })
      }
      if (endpoint === '/translation/cancel') {
        const cancelled = backend.cancelTranslation(libraryDir, rel)
        return jsonResponse({ ok: true, cancelled, ...(await backend.translationStatus(libraryDir, rel, stat)) })
      }
      return jsonResponse({ ok: true, ...(await backend.translationStatus(libraryDir, rel, stat)) })
    }
    if (endpoint === '/translate') {
      const url = new URL(request.url)
      const rel = url.searchParams.get('path') ?? ''
      const file = rel === '' ? null : resolveInside(libraryDir, rel)
      if (file === null) return jsonResponse({ ok: false, error: 'bad path' }, 400)
      let stat
      try {
        stat = await fsp.stat(file)
      } catch {
        return jsonResponse({ ok: false, error: 'paper not found' }, 404)
      }
      // Without the optional LaTeX bundle there is nothing to start: say so
      // before asking about models, since that is the actionable answer.
      const backend = translationBackend()
      if (backend === null) {
        return jsonResponse(
          {
            ok: false,
            error: '翻译扩展未安装：中文版需要 LaTeX，请安装可选的 dsh-paper-panel-latex 插件包',
            code: 'no-extension',
          },
          409,
        )
      }
      const llm = ctx.get('llm')
      if (llm === undefined || llm === null || typeof llm.stream !== 'function') {
        return jsonResponse({ ok: false, error: 'No model service is available. Configure a model first.' }, 503)
      }
      const selected = ctx.get('agentDefaultModel')?.currentSelection?.()
      const provider = config?.provider ?? selected?.provider
      const model = config?.model ?? selected?.model
      if (typeof provider !== 'string' || typeof model !== 'string') {
        return jsonResponse({ ok: false, error: 'No default model is configured. Pick one in Settings.' }, 503)
      }
      const meta = await readMeta(libraryDir)
      const record = meta.papers[rel] ?? {}
      const title =
        typeof record.displayName === 'string' && record.displayName !== ''
          ? record.displayName
          : typeof record.title === 'string' && record.title !== ''
            ? record.title
            : path.basename(rel, '.pdf')
      const force = url.searchParams.get('force') === '1'
      // `fresh` also drops the paragraph cache, which is what "translate again"
      // means after switching models; `force` alone only re-runs the export.
      const fresh = url.searchParams.get('fresh') === '1'
      const current = await backend.translationStatus(libraryDir, rel, stat)
      if (!force && (current.status === 'ready' || current.status === 'running')) {
        return jsonResponse({ ok: true, started: false, ...current })
      }
      // Translation means "translate the LaTeX source and recompile it". When
      // that is impossible the panel shows the reason instead of offering the
      // button, so the check gate here is the same one the UI used. `force` is
      // the explicit retry, which bypasses a recorded compile failure.
      const capability = force ? null : await backend.checkCompilable({ libraryDir, relative: rel, stat, record })
      if (capability !== null && capability.status !== 'ready') {
        return jsonResponse({ ok: false, error: capability.reason, code: capability.code, capability }, 409)
      }
      if (capability?.resolvedFrom === 'title') await rememberArxivId(rel, capability.arxivId)
      const arxivId = capability?.arxivId ?? paperArxivId(record, rel)
      if (typeof arxivId !== 'string' || arxivId === '') {
        return jsonResponse({ ok: false, error: '没有找到 arXiv 编号，无法取得源码' }, 409)
      }
      const fontSettings = (await loadSettings(libraryDir)).font
      const started = backend.startTranslation({
        libraryDir,
        relative: rel,
        stat,
        title,
        llm,
        provider,
        model,
        arxivId,
        fresh,
        // The panel's own font choices win over the latex row config, so a user
        // can adjust typesetting without editing YAML.
        fontOptions: {
          family: fontSettings.family === '' ? undefined : fontSettings.family,
          bold: fontSettings.bold === '' ? undefined : fontSettings.bold,
          boldFactor: fontSettings.boldFactor > 0 ? fontSettings.boldFactor : undefined,
          linespread: fontSettings.linespread > 0 ? fontSettings.linespread : undefined,
        },
      })
      return jsonResponse({ ok: true, started: started.started, ...started.status })
    }
    if (endpoint === '/capability') {
      // "Can this paper become a Chinese edition?" — answered before the reader
      // offers the translate button, with a reason when the answer is no.
      const url = new URL(request.url)
      const rel = url.searchParams.get('path') ?? ''
      const file = rel === '' ? null : resolveInside(libraryDir, rel)
      if (file === null) return jsonResponse({ ok: false, error: 'bad path' }, 400)
      let stat
      try {
        stat = await fsp.stat(file)
      } catch {
        return jsonResponse({ ok: false, error: 'paper not found' }, 404)
      }
      const record = (await readMeta(libraryDir)).papers[rel] ?? {}
      const backend = translationBackend()
      if (backend === null) {
        return jsonResponse({
          ok: true,
          status: 'blocked',
          code: 'no-extension',
          reason: '翻译扩展未安装：中文版需要本机 LaTeX 环境，请安装可选的 dsh-paper-panel-latex 插件包',
          retryable: false,
        })
      }
      const capability = await backend.checkCompilable({ libraryDir, relative: rel, stat, record })
      if (capability?.resolvedFrom === 'title') await rememberArxivId(rel, capability.arxivId)
      return jsonResponse({ ok: true, ...capability })
    }
    if (endpoint === '/translated') {
      const url = new URL(request.url)
      const rel = url.searchParams.get('path') ?? ''
      const file = rel === '' ? null : resolveInside(libraryDir, rel)
      if (file === null) return jsonResponse({ ok: false, error: 'bad path' }, 400)
      let stat
      try {
        stat = await fsp.stat(file)
      } catch {
        return textResponse('Not found', 404)
      }
      const backend = translationBackend()
      if (backend === null) return textResponse('Not found', 404)
      return servePdfFile(backend.translatedPdfPath(libraryDir, rel, stat), request)
    }
    if (endpoint === '/file') {
      return servePdf(libraryDir, request)
    }
    if (endpoint === '/chats') {
      const url = new URL(request.url)
      const rel = url.searchParams.get('path') ?? ''
      if (rel === '' || resolveInside(libraryDir, rel) === null) {
        return jsonResponse({ ok: false, error: 'bad path' }, 400)
      }
      return jsonResponse({ ok: true, messages: await loadChat(libraryDir, rel) })
    }
    if (endpoint === '/chat') {
      const url = new URL(request.url)
      const rel = url.searchParams.get('path') ?? ''
      const payload = await readJsonBody(request)
      // The question and the selected passage travel in the POST body: a real
      // selection can exceed the URL limit (HTTP 431 on the third question).
      const question = (typeof payload?.q === 'string' ? payload.q : (url.searchParams.get('q') ?? '')).trim()
      const selection = typeof payload?.sel === 'string' ? payload.sel : (url.searchParams.get('sel') ?? '')
      if (rel === '' || question === '' || resolveInside(libraryDir, rel) === null) {
        return jsonResponse({ ok: false, error: 'missing path or question' }, 400)
      }
      const llm = ctx.get('llm')
      if (llm === undefined || llm === null || typeof llm.stream !== 'function') {
        return jsonResponse({ ok: false, error: 'No model service is available. Configure a model first.' }, 503)
      }
      // The route for this turn: the model profile the reader picked, else the
      // plugin config, else the DSH default selection (read live, never cached).
      const selected = ctx.get('agentDefaultModel')?.currentSelection?.()
      const chatSettings = await loadSettings(libraryDir)
      const route = resolveChatModel({ settings: chatSettings, config, selected })
      const provider = route.provider
      const model = route.model
      if (typeof provider !== 'string' || typeof model !== 'string') {
        return jsonResponse({ ok: false, error: 'No default model is configured. Pick one in Settings.' }, 503)
      }
      const controller = new AbortController()
      request.signal?.addEventListener('abort', () => controller.abort())
      const encoder = new TextEncoder()
      const body = new ReadableStream({
        async start(streamController) {
          const startedAt = Date.now()
          let answer = ''
          let reasoning = ''
          let usage = null
          let finished = false
          let closed = false
          const frame = (value) => {
            if (closed) return
            try {
              streamController.enqueue(encoder.encode(`data: ${JSON.stringify(value)}\n\n`))
            } catch {
              closed = true
            }
          }
          try {
            // Extraction is the first visible step: a cold paper can take a while.
            frame({ phase: 'reading' })
            let text
            try {
              text = await loadPaperText(libraryDir, rel)
            } catch (error) {
              frame({ error: `Cannot read this PDF: ${String(error?.message ?? error)}` })
              return
            }
            if (text.scanned) {
              frame({ error: 'This PDF has no text layer, so it cannot be read.' })
              return
            }
            const history = await loadChat(libraryDir, rel)
            const settings = await loadSettings(libraryDir)
            const notes = await loadNotes(libraryDir, rel)
            const cappedSelection =
              typeof selection === 'string' ? selection.slice(0, settings.chat.selectionChars) : ''
            const assembled = buildMessages({
              paper: { title: rel },
              text,
              question,
              selection: cappedSelection,
              notes,
              notesChars: settings.chat.notesChars,
              history,
              budgetTokens: settings.chat.contextBudgetTokens,
              historyTurns: settings.chat.historyTurns,
              historyChars: settings.chat.historyChars,
              historyTurnChars: settings.chat.historyTurnChars,
            })
            ctx.logger?.info?.(
              `paper-reader: chat ${rel} provider=${provider} model=${model} turns=${assembled.turns} context=${assembled.context.mode}/${assembled.context.tokens}t`,
            )
            frame({ phase: 'thinking' })
            const reasoningEffort = await pickReasoningEffort(llm, provider, model, route.effort).catch(
              () => undefined,
            )
            frame({
              meta: {
                provider,
                model,
                pages: text.pages.length,
                contextMode: assembled.context.mode,
                contextTokens: assembled.context.tokens,
                cached: text.cached === true,
                notes: assembled.notes,
                reasoningEffort,
              },
            })
            for await (const event of streamAnswer({
              llm,
              provider,
              model,
              system: assembled.system,
              messages: assembled.messages,
              signal: controller.signal,
              reasoningEffort,
            })) {
              if (event.type === 'reasoning') {
                reasoning += event.text
                frame({ reasoning: event.text })
              } else if (event.type === 'delta') {
                if (answer === '') frame({ phase: 'writing' })
                answer += event.text
                frame({ delta: event.text })
              } else if (event.type === 'usage') {
                usage = event.usage
                frame({ usage: event.usage })
              } else if (event.type === 'finish') {
                finished = true
                const reason = event.reason ?? { kind: 'stop' }
                frame({
                  done: true,
                  reason: reason.kind ?? 'stop',
                  failure: reason.failure?.message,
                  code: reason.failure?.code,
                })
              }
            }
            if (!finished) frame({ done: true, reason: 'stop' })
            if (answer.trim() !== '') {
              const entry = {
                role: 'assistant',
                text: answer.trim(),
                time: Date.now(),
                ms: Date.now() - startedAt,
                usage,
                meta: {
                  model,
                  provider,
                  contextMode: assembled.context.mode,
                  contextTokens: assembled.context.tokens,
                  reasoningEffort,
                },
              }
              if (reasoning.trim() !== '') entry.reasoning = reasoning.trim()
              await saveChat(libraryDir, rel, [
                ...history,
                { role: 'user', text: question, time: Date.now() },
                entry,
              ]).catch(() => {})
            }
          } catch (error) {
            const message = controller.signal.aborted
              ? '已停止生成'
              : String(error?.message ?? error)
            ctx.logger?.warn?.(`paper-reader: chat failed for ${rel}: ${message}`)
            frame({ error: message })
          } finally {
            closed = true
            try {
              streamController.close()
            } catch {
              // the browser already abandoned this stream
            }
          }
        },
        cancel() {
          controller.abort()
        },
      })
      return new Response(body, {
        headers: {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-store',
          connection: 'keep-alive',
        },
      })
    }
    return textResponse('Not found', 404)
  }

  const disposers = []
  const own = (register) => {
    try {
      const dispose = register()
      if (typeof dispose === 'function') {
        disposers.push(dispose)
        return
      }
      if (dispose !== null && typeof dispose === 'object' && typeof dispose.then === 'function') {
        dispose.then(
          (value) => {
            if (typeof value === 'function') disposers.push(value)
          },
          (error) => {
            trace(`route registration failed: ${String(error)}`)
            ctx.logger?.warn?.(`paper-reader: route registration failed: ${String(error)}`)
          },
        )
      }
    } catch (error) {
      trace(`route registration failed: ${String(error)}`)
      ctx.logger?.warn?.(`paper-reader: route registration failed: ${String(error)}`)
    }
  }

  const connection = ctx.get('connection')
  const webServer = ctx.get('webServer')
  trace(
    `services at apply: connection=${connection?.fetch?.register !== undefined ? 'yes' : 'no'} webServer=${
      webServer?.register !== undefined ? 'yes' : 'no'
    }`,
  )

  const ENDPOINTS = [
    '/ping',
    '/library',
    '/library-dir',
    '/search',
    '/text',
    '/file',
    '/chats',
    '/chat',
    '/import',
    '/notes',
    '/notes/add',
    '/notes/delete',
    '/notes/edit',
    '/folders',
    '/folders/delete',
    '/move',
    '/translation',
    '/translation/cancel',
    '/capability',
    '/translate',
    '/translated',
    '/upload',
    '/settings',
    '/models',
    '/onboard',
    '/rename',
    '/trash',
    '/delete',
    '/restore',
  ]

  const registered = { fetch: false, web: false }

  // Reading an unavailable service as a property throws in Cordis, so every read
  // goes through ctx.get() inside a guard.
  const readService = (target, serviceName) => {
    try {
      return target?.get?.(serviceName) ?? null
    } catch {
      return null
    }
  }

  const registerFetch = (target) => {
    if (registered.fetch) return
    try {
      const carrier = readService(target, 'connection')
      if (carrier?.fetch?.register === undefined) return
      registered.fetch = true
      for (const endpoint of ENDPOINTS) {
        const methods =
        endpoint === '/upload' ||
        endpoint === '/rename' ||
        endpoint === '/delete' ||
        endpoint === '/restore' ||
        endpoint === '/folders' ||
        endpoint === '/folders/delete' ||
        endpoint === '/move' ||
        endpoint === '/onboard'
          ? ['POST']
          : endpoint === '/chat' ||
              endpoint === '/notes/add' ||
              endpoint === '/notes/edit' ||
              endpoint === '/settings' ||
              endpoint === '/models' ||
              endpoint === '/library-dir'
            ? ['GET', 'HEAD', 'POST']
            : ['GET', 'HEAD']
        own(() =>
          carrier.fetch.register({
            path: `${API_PREFIX}${endpoint}`,
            methods,
            requestBody: 'buffered',
            fetch: handler,
          }),
        )
      }
      trace('fetch routes registered')
    } catch (error) {
      trace(`fetch registration failed: ${String(error)}`)
    }
  }

  const registerWeb = (target) => {
    if (registered.web) return
    try {
      const carrier = readService(target, 'webServer')
      if (carrier?.register === undefined) return
      registered.web = true
      own(() => carrier.register({ kind: 'prefix', path: WEB_PREFIX, resource: handler }))
      trace('web prefix registered')
    } catch (error) {
      trace(`web registration failed: ${String(error)}`)
    }
  }

  registerFetch(ctx)
  registerWeb(ctx)

  if (!registered.fetch || !registered.web) {
    // The carriers may mount after this plugin (boot order is not guaranteed),
    // so a one-shot ctx.get() can find nothing and leave the panel unreachable.
    // `ctx.inject` runs this registration whenever the dependency appears; the
    // timer chain is a second net for hosts where inject is unavailable.
    if (typeof ctx.inject === 'function') {
      try {
        if (!registered.fetch) ctx.inject(['connection'], (injectedCtx) => registerFetch(injectedCtx ?? ctx))
        if (!registered.web) ctx.inject(['webServer'], (injectedCtx) => registerWeb(injectedCtx ?? ctx))
        trace('waiting for carriers via ctx.inject')
      } catch (error) {
        trace(`ctx.inject failed: ${String(error)}`)
      }
    }
    try {
      ctx.on('internal/service', (serviceName) => {
        if (serviceName === 'connection') registerFetch(ctx)
        else if (serviceName === 'webServer') registerWeb(ctx)
      })
      trace('listening for carrier services')
    } catch (error) {
      trace(`ctx.on(internal/service) failed: ${String(error)}`)
    }
    const retryDelays = [200, 500, 1000, 2000, 4000, 6000, 8000, 12000]
    retryDelays.forEach((delay, index) => {
      const timer = setTimeout(() => {
        if (registered.fetch && registered.web) return
        registerFetch(ctx)
        registerWeb(ctx)
        if (index === retryDelays.length - 1 && (!registered.fetch || !registered.web)) {
          trace('carriers never appeared')
        }
      }, delay)
      timer.unref?.()
      ctx.effect(() => () => clearTimeout(timer))
    })
  }

  ctx.effect(
    () => () => {
      for (const dispose of disposers.splice(0)) {
        try {
          dispose()
        } catch {
          // A route registered by a torn-down carrier is already gone.
        }
      }
    },
    'paper-reader: routes',
  )

  ctx.logger?.info?.(`paper-reader: library directory is ${libraryDir}`)
}
