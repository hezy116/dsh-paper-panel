/**
 * Source-based Chinese edition: fetch the arXiv LaTeX package, translate only
 * the prose, and compile the result with XeLaTeX.
 *
 * The output keeps everything the paper's authors typeset — two-column layout,
 * figure placement, equation numbering, cross-reference links, bibliography
 * style — because the source is recompiled rather than re-flowed.
 */
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { CJK_FONT_DEFAULTS, compileBaselineCopy, compileDocument, findTexEngine, injectCtex } from './compile.js'
import { clearCompileFailure, writeCompileFailure } from './capability.js'
import { decodeText, documentFiles, ensureSource } from './eprint.js'
import { collectUnits, extractUnits, renderParts } from './tex.js'
import { translateUnits, unitHash } from './units.js'

/**
 * @param {{libraryDir: string, arxivId: string, llm: object, provider: string,
 *          model: string, title?: string, signal?: AbortSignal, enginePath?: string,
 *          font?: object, onPhase?: (phase: string, a?: number, b?: number) => void}} options
 * @returns {Promise<{pdfPath: string, workDir: string, units: number, failed: number,
 *          cached: number, problems: string[], runs: number, engine: string}>}
 */
export async function buildChineseSource(options) {
  const report = typeof options.onPhase === 'function' ? options.onPhase : () => {}
  const signal = options.signal

  report('source')
  const source = await ensureSource({
    libraryDir: options.libraryDir,
    arxivId: options.arxivId,
    signal,
    onProgress: (step) => report('source', step === 'download' ? 0 : 1, 2),
  })

  const files = await documentFiles(source.files, source.main)
  const documents = []
  const entries = []
  const seen = new Set()
  for (const file of files) {
    let text
    try {
      text = decodeText(await fsp.readFile(path.join(source.files, file)))
    } catch {
      continue
    }
    const parts = extractUnits(text)
    documents.push({ file, parts })
    for (const unit of collectUnits(parts)) {
      const hash = unitHash(unit)
      if (seen.has(hash)) continue
      seen.add(hash)
      entries.push({ unit, hash })
    }
  }
  if (entries.length === 0) {
    throw new Error('源码里没有找到可翻译的正文')
  }

  report('translate', 0, entries.length)
  const cachePath = path.join(source.dir, 'units.json')
  if (options.fresh === true) await fsp.rm(cachePath, { force: true })
  const result = await translateUnits({
    units: entries,
    llm: options.llm,
    provider: options.provider,
    model: options.model,
    title: options.title,
    signal,
    cachePath,
    concurrency: options.concurrency ?? 2,
    onProgress: (completed, total) => report('translate', completed, total),
  })
  if (signal?.aborted === true) throw new Error('已取消')

  const translations = result.translations
  if (translations.size === 0) {
    throw new Error('没有成功翻译任何段落')
  }
  const work = path.join(source.dir, 'work')
  await fsp.rm(work, { recursive: true, force: true })
  await fsp.mkdir(work, { recursive: true })
  await fsp.cp(source.files, work, { recursive: true })

  // `font` may arrive as a family name or as the `{ font }` settings object.
  const fontName =
    typeof options.font === 'string'
      ? options.font
      : typeof options.font?.font === 'string'
        ? options.font.font
        : CJK_FONT_DEFAULTS.font

  // Only the files the document actually includes are rewritten; drafts and
  // unused experiments keep their English text and are never compiled anyway.
  for (const document of documents) {
    const translated = renderParts(document.parts, (unit) => translations.get(unitHash(unit)) ?? null)
    const next =
      document.file === source.main
        ? injectCtex(translated, { ...options.fontOptions, font: fontName })
        : { source: translated, injected: false }
    await fsp.writeFile(path.join(work, document.file), next.source, 'utf8')
  }

  if (signal?.aborted === true) throw new Error('已取消')

  report('compile')
  const engine = await findTexEngine(options.enginePath)
  if (engine === null) {
    throw new TexMissingError('没有找到 xelatex：请先安装 MiKTeX 或 TeX Live（含 ctex 中文支持）')
  }
  const compiled = await compileDocument({
    workDir: work,
    main: source.main,
    engine,
    signal,
    onPhase: (phase, run) => report('compile', phase === 'bibtex' ? 0 : run, 4),
  })
  await fsp.writeFile(path.join(source.dir, 'build.log'), compiled.log ?? '', 'utf8').catch(() => {})

  if (!compiled.ok) {
    if (signal?.aborted === true) throw new Error('已取消')
    // Was it the translation or the paper? Compiling the untouched source in a
    // separate directory turns "编译失败" into an answer the reader can act on.
    const baseline = await compileBaseline(source, engine, signal)
    const detail = (compiled.problems[0] ?? '未生成 PDF').toString()
    const message = baseline.ok
      ? `翻译后的源码无法编译（原文可以编译）：${detail}`
      : `这份源码本身无法编译：${(baseline.problems[0] ?? detail).toString()}`
    await writeCompileFailure(source.dir, {
      message,
      problems: compiled.problems,
      baseline: baseline.problems,
    })
    const error = new CompileFailedError(message, compiled.problems)
    error.code = baseline.ok ? 'compile-translated' : 'compile-source'
    throw error
  }

  await clearCompileFailure(source.dir)

  const warnings = [...compiled.problems]
  if (result.failed.length > 0) warnings.push(`${result.failed.length} 段未能翻译，已保留英文`)

  return {
    pdfPath: compiled.pdfPath,
    workDir: work,
    units: result.total,
    failed: result.failed.length,
    cached: result.cached,
    problems: warnings,
    runs: compiled.runs,
    pages: compiled.pages ?? null,
    engine,
  }
}

/** Compile the untouched source, to tell a broken paper from a broken rewrite. */
async function compileBaseline(source, engine, signal) {
  try {
    return await compileBaselineCopy({
      baselineDir: path.join(source.dir, 'baseline'),
      filesDir: source.files,
      main: source.main,
      engine,
      signal,
    })
  } catch (error) {
    return { ok: false, problems: [`无法准备原文编译：${String(error?.message ?? error)}`] }
  }
}

/** TeX (or its Chinese support) is not installed. */
export class TexMissingError extends Error {
  constructor(message) {
    super(message)
    this.name = 'TexMissingError'
    this.code = 'no-tex'
  }
}

/** The translated source did not compile. */
export class CompileFailedError extends Error {
  constructor(message, problems = []) {
    super(message)
    this.name = 'CompileFailedError'
    this.code = 'compile'
    this.problems = problems
  }
}

/** Is this source package already unpacked? */
export async function hasSource(libraryDir, arxivId) {
  const { sourceDir } = await import('./eprint.js')
  try {
    const info = await fsp.stat(path.join(sourceDir(libraryDir, arxivId), 'files'))
    return info.isDirectory()
  } catch {
    return false
  }
}
