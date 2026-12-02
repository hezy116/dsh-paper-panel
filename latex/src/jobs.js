/**
 * Background translation jobs and the exported Chinese PDF.
 *
 * There is exactly one engine: the paper's LaTeX source is translated and
 * recompiled, so the Chinese edition keeps the authors' own layout, figures,
 * formulas and citation links. A paper whose source cannot be fetched or
 * compiled is not translated at all — `capability.js` explains why before the
 * reader even offers the button, and a failed compile is recorded so the panel
 * can say what went wrong instead of silently producing something worse.
 *
 * The job runs in the background and the reader polls its progress; sources,
 * paragraph translations and the export are cached beside the library so a
 * re-run resumes.
 */
import { createHash } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { forgetCapability } from './capability.js'
import { buildChineseSource } from './pipeline.js'

export const TRANSLATION_EXPORT_VERSION = 3

const jobs = new Map()
const MAX_JOBS = 40

/**
 * This bundle's own configuration row (`texPath`, `cjkFont`).
 *
 * The core package never passes engine settings: the optional bundle owns them,
 * so a user who installs only the core does not need to understand TeX at all.
 */
let backendConfig = {}

export function configure(next) {
  backendConfig = next !== null && typeof next === 'object' ? next : {}
}

function jobKey(libraryDir, relative) {
  return `${libraryDir}\u0000${relative}`
}

/** Stable name for one revision of one paper (size and mtime included). */
function revisionKey(relative, stat) {
  return createHash('sha1')
    .update(`${relative}\u0000${stat.size}\u0000${Math.trunc(stat.mtimeMs)}`)
    .digest('hex')
    .slice(0, 24)
}

/** Where the translated PDF and its metadata live for this exact PDF revision. */
export function exportPaths(libraryDir, relative, stat) {
  const key = revisionKey(relative, stat)
  const dir = path.join(libraryDir, '.paper-reader', 'translation')
  return { key, pdf: path.join(dir, `${key}.pdf`), meta: path.join(dir, `${key}.meta.json`) }
}

function snapshot(job) {
  return {
    status: job.status,
    phase: job.phase,
    completed: job.completed,
    total: job.total,
    failed: job.failed.length,
    cached: job.cached,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt ?? null,
    error: job.error ?? null,
    code: job.code ?? null,
    problems: job.problems ?? [],
    pages: job.pages ?? null,
  }
}

async function readExportMeta(file) {
  try {
    const parsed = JSON.parse(await fsp.readFile(file, 'utf8'))
    if (parsed?.version === TRANSLATION_EXPORT_VERSION) return parsed
  } catch {
    // no finished translation yet
  }
  return null
}

/** Status of the current revision: running job, finished export, or none. */
export async function translationStatus(libraryDir, relative, stat) {
  const running = jobs.get(jobKey(libraryDir, relative))
  if (running !== undefined && running.status === 'running') return snapshot(running)
  const paths = exportPaths(libraryDir, relative, stat)
  const meta = await readExportMeta(paths.meta)
  if (meta !== null) {
    try {
      const info = await fsp.stat(paths.pdf)
      if (info.size > 0) {
        return {
          status: 'ready',
          phase: 'done',
          completed: meta.units ?? 0,
          total: meta.units ?? 0,
          failed: Number.isFinite(meta.failed) ? meta.failed : 0,
          cached: 0,
          startedAt: meta.createdAt ?? null,
          finishedAt: meta.createdAt ?? null,
          error: null,
          problems: Array.isArray(meta.problems) ? meta.problems : [],
          pages: meta.pages ?? null,
          model: meta.model,
          bytes: info.size,
        }
      }
    } catch {
      // metadata outlived its PDF: treat it as missing
    }
  }
  if (running !== undefined) return snapshot(running)
  return { status: 'none', phase: null, completed: 0, total: 0, failed: 0, error: null, pages: null }
}

export function translatedPdfPath(libraryDir, relative, stat) {
  return exportPaths(libraryDir, relative, stat).pdf
}

export function cancelTranslation(libraryDir, relative) {
  const job = jobs.get(jobKey(libraryDir, relative))
  if (job === undefined || job.status !== 'running') return false
  job.controller.abort()
  return true
}

/**
 * Start (or reuse) one background translation.
 *
 * @returns {{started:boolean, status:object}} the job snapshot right after start
 */
export function startTranslation(input) {
  const key = jobKey(input.libraryDir, input.relative)
  const existing = jobs.get(key)
  if (existing !== undefined && existing.status === 'running') {
    return { started: false, status: snapshot(existing) }
  }

  const job = {
    status: 'running',
    phase: 'source',
    completed: 0,
    total: 0,
    cached: 0,
    failed: [],
    problems: [],
    startedAt: Date.now(),
    finishedAt: null,
    error: null,
    pages: null,
    controller: new AbortController(),
  }
  jobs.set(key, job)
  if (jobs.size > MAX_JOBS) {
    for (const [oldKey, oldJob] of jobs) {
      if (jobs.size <= MAX_JOBS) break
      if (oldJob.status !== 'running') jobs.delete(oldKey)
    }
  }

  runJob(job, input).catch((error) => {
    job.status = 'error'
    job.error = String(error?.message ?? error)
    job.finishedAt = Date.now()
  })

  return { started: true, status: snapshot(job) }
}

async function runJob(job, input) {
  const paths = exportPaths(input.libraryDir, input.relative, input.stat)
  const aborted = () => job.controller.signal.aborted

  // The latex row owns the defaults; the panel's settings may override any of
  // them per translation, so it can retune typography without editing YAML.
  const configuredFont = {
    family: typeof backendConfig.cjkFont === 'string' ? backendConfig.cjkFont.trim() : '',
    bold: typeof backendConfig.cjkBold === 'string' ? backendConfig.cjkBold.trim() : '',
    boldFactor:
      Number.isFinite(Number(backendConfig.cjkBoldFactor)) && Number(backendConfig.cjkBoldFactor) > 0
        ? Number(backendConfig.cjkBoldFactor)
        : undefined,
    linespread:
      Number.isFinite(Number(backendConfig.cjkLinespread)) && Number(backendConfig.cjkLinespread) > 0
        ? Number(backendConfig.cjkLinespread)
        : undefined,
  }
  const overrides = input.fontOptions !== null && typeof input.fontOptions === 'object' ? input.fontOptions : {}
  const font = {
    family: typeof overrides.family === 'string' ? overrides.family : configuredFont.family,
    bold: typeof overrides.bold === 'string' ? overrides.bold : configuredFont.bold,
    boldFactor: Number.isFinite(overrides.boldFactor) ? overrides.boldFactor : configuredFont.boldFactor,
    linespread: Number.isFinite(overrides.linespread) ? overrides.linespread : configuredFont.linespread,
  }

  try {
    const built = await buildChineseSource({
      libraryDir: input.libraryDir,
      arxivId: input.arxivId,
      llm: input.llm,
      provider: input.provider,
      model: input.model,
      title: input.title,
      signal: job.controller.signal,
      enginePath:
        typeof backendConfig.texPath === 'string' && backendConfig.texPath.trim() !== ''
          ? backendConfig.texPath.trim()
          : undefined,
      font: font.family === '' ? undefined : { font: font.family },
      // Optional typography overrides for the Chinese edition. Without them the
      // Song body is emboldened (auto fake bold) and CJK leading stays at the
      // 1.2 ratio the preamble uses by default.
      fontOptions: {
        bold: font.bold === '' ? undefined : font.bold,
        boldFactor: font.boldFactor,
        linespread: font.linespread,
      },
      fresh: input.fresh === true,
      concurrency: input.concurrency ?? 2,
      onPhase: (phase, done, total) => {
        if (phase === 'source') {
          job.phase = 'source'
        } else if (phase === 'translate') {
          job.phase = 'translate'
          job.total = total ?? job.total
          if (typeof done === 'number') job.completed = done
        } else if (phase === 'compile') {
          job.phase = 'compile'
          job.completed = typeof done === 'number' ? done : 0
          job.total = total ?? 4
        }
      },
    })

    if (aborted()) {
      job.status = 'cancelled'
      job.error = '已取消'
      job.finishedAt = Date.now()
      return
    }

    const bytes = new Uint8Array(await fsp.readFile(built.pdfPath))
    await fsp.mkdir(path.dirname(paths.pdf), { recursive: true })
    const temporary = `${paths.pdf}.${process.pid}.tmp`
    await fsp.writeFile(temporary, bytes)
    await fsp.rename(temporary, paths.pdf)

    const info = await fsp.stat(paths.pdf)
    const meta = {
      version: TRANSLATION_EXPORT_VERSION,
      source: input.relative,
      sourceSize: input.stat.size,
      sourceModified: input.stat.mtimeMs,
      engine: built.engine,
      provider: input.provider,
      model: input.model,
      createdAt: Date.now(),
      pages: built.pages ?? null,
      bytes: info.size,
      units: built.units,
      failed: built.failed,
      problems: built.problems ?? [],
    }
    await fsp.writeFile(paths.meta, JSON.stringify(meta, null, 2), 'utf8')

    job.status = 'ready'
    job.phase = 'done'
    job.pages = meta.pages
    job.problems = meta.problems
    job.completed = built.units
    job.total = built.units
    job.cached = built.cached
    job.finishedAt = Date.now()
    forgetCapability(input.relative)
  } catch (error) {
    forgetCapability(input.relative)
    if (aborted()) {
      job.status = 'cancelled'
      job.error = '已取消'
    } else {
      job.status = 'error'
      job.error = String(error?.message ?? error)
      job.problems = Array.isArray(error?.problems) ? error.problems : []
      job.code = error?.code ?? 'error'
    }
    job.finishedAt = Date.now()
  }
}
