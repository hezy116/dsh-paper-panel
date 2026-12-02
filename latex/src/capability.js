/**
 * "Can this paper be translated?" — for the optional LaTeX translation bundle.
 *
 * The reader only offers a translate button when the LaTeX source is present AND
 * the exact package compiles with this machine's TeX installation. The last check
 * is a real compile of the untouched source, cached as `compile-ok.json`; a
 * cached `compile-failed.json` blocks the button with the compiler's own message.
 *
 * Checks, cheapest first: arXiv id (metadata → source URL → file name → arXiv
 * title search), a working `xelatex`, `ctex`, the unpacked e-print with a main
 * `.tex`, then the trial compile. The trial is asynchronous: the first request
 * answers `probing`, the caller polls until it settles.
 */
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { compileBaselineCopy, findTexEngine, hasCtex, probeEngine } from './compile.js'
import { SourceError, documentFiles, ensureSource, resolveArxivId } from './eprint.js'

const CACHE_MS = 5 * 60 * 1000
const PROBE_TIMEOUT_MS = 6 * 60 * 1000
const cache = new Map()
const probing = new Map()

function cacheKey(libraryDir, relative, stat) {
  return `${libraryDir}\u0000${relative}\u0000${stat?.size ?? 0}\u0000${Math.trunc(stat?.mtimeMs ?? 0)}`
}

/** Drop what this module remembers about one paper (after a job or a retry). */
export function forgetCapability(relative) {
  for (const key of cache.keys()) {
    if (key.includes(`\u0000${relative}\u0000`)) cache.delete(key)
  }
}

/** The id the library already knows, without asking the network. */
export function paperArxivId(record, relative) {
  if (typeof record?.arxivId === 'string' && record.arxivId !== '') return record.arxivId
  const fromUrl = normalizeArxivId(record?.sourceUrl ?? '')
  if (fromUrl !== null) return fromUrl
  return normalizeArxivId(path.basename(relative))
}

/** Same rule the core uses for arXiv imports (kept local: this package is standalone). */
export function normalizeArxivId(input) {
  const value = String(input ?? '').trim()
  const match = /(?:arxiv\.org\/(?:abs|pdf)\/)?(\d{4}\.\d{4,5})(v\d+)?/i.exec(value)
  if (match !== null) return `${match[1]}${match[2] ?? ''}`
  if (/^[a-z-]+(\.[A-Z]{2})?\/\d{7}(v\d+)?$/i.test(value)) return value
  return null
}

function blocked(code, reason, extra = {}) {
  return { status: 'blocked', code, reason, reasonDetail: reason, arxivId: null, retryable: false, ...extra }
}

export function failureMarkerPath(dir) {
  return path.join(dir, 'compile-failed.json')
}

export function okMarkerPath(dir) {
  return path.join(dir, 'compile-ok.json')
}

/** Record why the last compile of this source failed (survives restarts). */
export async function writeCompileFailure(dir, payload) {
  try {
    await fsp.rm(okMarkerPath(dir), { force: true })
    await fsp.writeFile(
      failureMarkerPath(dir),
      JSON.stringify({ at: Date.now(), message: payload.message, problems: payload.problems ?? [] }, null, 2),
      'utf8',
    )
  } catch {
    // a marker is a convenience, not a requirement
  }
}

export async function clearCompileFailure(dir) {
  await fsp.rm(failureMarkerPath(dir), { force: true }).catch(() => {})
}

export async function readCompileFailure(dir) {
  try {
    const parsed = JSON.parse(await fsp.readFile(failureMarkerPath(dir), 'utf8'))
    if (typeof parsed?.message === 'string') return parsed
  } catch {
    // none
  }
  return null
}

/** Record that this exact source compiled once with this engine. */
async function writeCompileOk(dir, payload) {
  try {
    await fsp.rm(failureMarkerPath(dir), { force: true })
    await fsp.writeFile(okMarkerPath(dir), JSON.stringify({ at: Date.now(), ...payload }, null, 2), 'utf8')
  } catch {
    // ignore
  }
}

async function readCompileOk(dir) {
  try {
    const parsed = JSON.parse(await fsp.readFile(okMarkerPath(dir), 'utf8'))
    if (typeof parsed?.engine === 'string') return parsed
  } catch {
    // none
  }
  return null
}

/**
 * @param {{libraryDir:string, relative:string, stat:{size:number,mtimeMs:number},
 *          record?:object, config?:object}} input
 * @returns {Promise<{status:'ready'|'blocked'|'probing', code:string, reason:string|null,
 *          retryable:boolean, arxivId:string|null, engine?:string, main?:string,
 *          problems?:string[], resolvedFrom?:string|null}>}
 */
export async function checkCompilable(input) {
  const key = cacheKey(input.libraryDir, input.relative, input.stat)
  const hit = cache.get(key)
  if (hit !== undefined && Date.now() - hit.at < CACHE_MS) return hit.value
  const value = await compute(input)
  // Never cache `probing`: the caller polls until the trial compile settles.
  if (value.status === 'probing') return value
  cache.set(key, { at: Date.now(), value })
  return value
}

async function compute(input) {
  const { libraryDir, relative, record, config } = input
  const title =
    typeof record?.title === 'string' && record.title !== '' ? record.title : path.basename(relative, '.pdf')

  let arxivId = paperArxivId(record, relative)
  let resolvedFrom = arxivId === null ? null : 'metadata'
  if (arxivId === null) {
    const found = await resolveArxivId(title).catch(() => null)
    if (found !== null) {
      arxivId = found.id
      resolvedFrom = 'title'
    }
  }
  if (arxivId === null) {
    return blocked('no-arxiv', '没有找到这篇论文的 arXiv 编号，因此无法取得 LaTeX 源码', { resolvedFrom: null })
  }

  const engine = await findTexEngine(config?.texPath)
  if (engine === null) {
    return blocked('no-tex', '本机没有找到 xelatex：安装 MiKTeX 或 TeX Live 后才能编译中文版', { arxivId })
  }
  if (!(await probeEngine(engine))) {
    return blocked('no-tex-run', `xelatex 无法运行：${engine}`, { arxivId, engine })
  }
  const ctex = await hasCtex(engine)
  if (ctex === false) {
    return blocked('no-ctex', '本机 TeX 缺少 ctex（中文排版）宏包', { arxivId, engine })
  }

  let source
  try {
    source = await ensureSource({ libraryDir, arxivId })
  } catch (error) {
    if (error instanceof SourceError) {
      if (error.code === 'unpack') {
        return blocked('no-source', 'arXiv 上这个条目没有 LaTeX 源码（作者只提交了 PDF）', { arxivId })
      }
      if (error.code === 'main') {
        return blocked('no-main', '源码包里没有找到可编译的主 tex 文件', { arxivId })
      }
      if (error.code === 'network' || error.code === 'timeout' || error.code === 'http') {
        return blocked('network', `下载 arXiv 源码失败：${error.message}`, { arxivId, retryable: true })
      }
      return blocked('source', error.message, { arxivId, retryable: true })
    }
    return blocked('source', String(error?.message ?? error), { arxivId, retryable: true })
  }

  // A freshly unpacked package has never been compiled here.
  if (source.cached !== true) await fsp.rm(okMarkerPath(source.dir), { force: true }).catch(() => {})

  const documents = await documentFiles(source.files, source.main).catch(() => [])
  if (documents.length === 0) {
    return blocked('no-main', '源码包里没有正文 tex 文件', { arxivId })
  }

  const failure = await readCompileFailure(source.dir)
  if (failure !== null) {
    return {
      status: 'blocked',
      code: 'compile-failed',
      reason: `上次编译失败：${failure.message}`,
      reasonDetail: failure.message,
      arxivId,
      engine,
      retryable: true,
      problems: failure.problems ?? [],
      resolvedFrom,
    }
  }

  const ok = await readCompileOk(source.dir)
  if (ok !== null && ok.engine === engine && ok.main === source.main) {
    return { status: 'ready', code: 'ok', reason: null, retryable: false, arxivId, resolvedFrom, engine, main: source.main }
  }

  // The package compiles in principle; prove it before offering the button.
  startProbe(source, engine)
  return {
    status: 'probing',
    code: 'probing',
    reason: '正在用当前 TeX 验证这份源码能否编译（首次约 30–60 秒）…',
    reasonDetail: '正在用当前 TeX 验证这份源码能否编译',
    arxivId,
    resolvedFrom,
    engine,
    main: source.main,
    retryable: false,
  }
}

/**
 * Compile the untouched source once in the background.
 *
 * Its result decides whether the translate button may appear at all: a paper
 * that does not compile as authored cannot be made to compile by translating it.
 */
function startProbe(source, engine) {
  const key = `${source.dir}\u0000${engine}`
  if (probing.has(key)) return
  const task = (async () => {
    try {
      const result = await compileBaselineCopy({
        baselineDir: path.join(source.dir, 'probe'),
        filesDir: source.files,
        main: source.main,
        engine,
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      })
      if (result.ok) {
        await writeCompileOk(source.dir, { engine, main: source.main, pages: result.pages ?? null })
      } else {
        const detail = result.problems[0] ?? '未生成 PDF'
        await writeCompileFailure(source.dir, {
          message: `这份源码本身无法编译：${detail}`,
          problems: result.problems,
        })
      }
    } catch (error) {
      await writeCompileFailure(source.dir, {
        message: `这份源码本身无法编译：${String(error?.message ?? error)}`,
        problems: [],
      })
    } finally {
      probing.delete(key)
      // Drop the cached `probing` answer so the next poll recomputes.
      cache.clear()
    }
  })()
  probing.set(key, task)
}
