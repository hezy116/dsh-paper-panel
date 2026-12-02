/**
 * LaTeX compilation.
 *
 * The translated source is compiled with XeLaTeX, because only an 8-bit engine
 * cannot typeset Chinese while keeping the paper's own fonts, math and layout.
 * `ctex` supplies the CJK line-breaking rules and word spacing; the body font is
 * the system Song typeface the reader asked for.
 *
 * TeX is not bundled with the plugin: it is detected on the machine, and when it
 * is missing the caller falls back to the plain re-flow PDF. MiKTeX is asked to
 * install missing packages on demand, which is what makes an arbitrary arXiv
 * source compile on a stock install.
 */
import { spawn } from 'node:child_process'
import { promises as fsp } from 'node:fs'
import path from 'node:path'

const ENGINE_NAMES = process.platform === 'win32' ? ['xelatex.exe', 'xelatex'] : ['xelatex']
const LATEX_TIMEOUT_MS = 240_000

/** Candidate directories that hold a TeX distribution's binaries. */
function engineDirectories() {
  const env = process.env
  const found = []
  if (process.platform === 'win32') {
    const local = env.LOCALAPPDATA
    const programFiles = env.ProgramFiles
    const programFilesX86 = env['ProgramFiles(x86)']
    for (const root of [local, programFiles, programFilesX86]) {
      if (typeof root !== 'string' || root === '') continue
      found.push(path.join(root, 'Programs', 'MiKTeX', 'miktex', 'bin', 'x64'))
      found.push(path.join(root, 'MiKTeX', 'miktex', 'bin', 'x64'))
      found.push(path.join(root, 'MiKTeX', 'miktex', 'bin'))
    }
  } else {
    found.push('/Library/TeX/texbin', '/usr/local/bin', '/usr/bin', '/opt/homebrew/bin')
  }
  for (const dir of (env.PATH ?? '').split(path.delimiter)) {
    if (dir !== '') found.push(dir)
  }
  return found
}

async function isFile(candidate) {
  try {
    const info = await fsp.stat(candidate)
    return info.isFile()
  } catch {
    return false
  }
}

/**
 * Locate `xelatex`.
 *
 * @param {string|undefined} configured absolute path from the plugin config
 * @returns {Promise<string|null>}
 */
export async function findTexEngine(configured) {
  if (typeof configured === 'string' && configured.trim() !== '') {
    const direct = configured.trim()
    if (await isFile(direct)) return direct
    for (const dir of engineDirectories()) {
      for (const name of ENGINE_NAMES) {
        const candidate = path.join(dir, name)
        if (path.basename(candidate) === path.basename(direct) && (await isFile(candidate))) return candidate
      }
    }
  }
  for (const dir of engineDirectories()) {
    for (const name of ENGINE_NAMES) {
      const candidate = path.join(dir, name)
      if (await isFile(candidate)) return candidate
    }
    // TeX Live keeps binaries below `bin/<platform>/`.
    const texlive = path.join(dir, 'texlive')
    try {
      const years = await fsp.readdir(texlive)
      for (const year of years) {
        const bin = path.join(texlive, year, 'bin')
        const platforms = await fsp.readdir(bin).catch(() => [])
        for (const platform of platforms) {
          for (const name of ENGINE_NAMES) {
            const candidate = path.join(bin, platform, name)
            if (await isFile(candidate)) return candidate
          }
        }
      }
    } catch {
      // no TeX Live here
    }
  }
  return null
}

/** `bibtex` next to the engine, or on the PATH. */
async function findBibtex(engine) {
  const dir = path.dirname(engine)
  for (const name of process.platform === 'win32' ? ['bibtex.exe', 'bibtex'] : ['bibtex']) {
    const candidate = path.join(dir, name)
    if (await isFile(candidate)) return candidate
  }
  for (const candidate of engineDirectories()) {
    for (const name of process.platform === 'win32' ? ['bibtex.exe', 'bibtex'] : ['bibtex']) {
      const full = path.join(candidate, name)
      if (await isFile(full)) return full
    }
  }
  return null
}

/** `kpsewhich`, usually beside the engine binary. */
async function findKpsewhich(engine) {
  const names = process.platform === 'win32' ? ['kpsewhich.exe', 'kpsewhich'] : ['kpsewhich']
  const dirs = [path.dirname(engine), ...engineDirectories()]
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = path.join(dir, name)
      if (await isFile(candidate)) return candidate
    }
  }
  return null
}

/** Does the engine actually start? Catches a broken installation early. */
export async function probeEngine(engine, options = {}) {
  if (typeof engine !== 'string' || engine === '') return false
  const result = await run(engine, ['--version'], {
    cwd: options.cwd ?? path.dirname(engine),
    timeoutMs: 20_000,
  })
  return result.code === 0
}

/** Does this TeX installation provide the CJK package the translator injects? */
export async function hasCtex(engine) {
  const kpsewhich = await findKpsewhich(engine)
  if (kpsewhich === null) return null
  // Plain form only: `-n` is ambiguous for kpsewhich and exits non-zero.
  const result = await run(kpsewhich, ['ctex.sty'], {
    cwd: path.dirname(kpsewhich),
    timeoutMs: 20_000,
  })
  return result.code === 0
}

/** Page count from the last run's log ("Output written on main.pdf (16 pages"). */
export function countPagesFromLog(log) {
  const match = /Output written on [^(]*\((\d+) pages?/.exec(log)
  if (match === null) return null
  const pages = Number(match[1])
  return Number.isFinite(pages) && pages > 0 ? pages : null
}

/**
 * Compile a copy of the untouched source.
 *
 * Used twice: to prove a paper compiles before the button is offered, and to
 * tell "the paper itself does not compile" from "our rewrite broke it".
 */
export async function compileBaselineCopy({ baselineDir, filesDir, main, engine, signal, onPhase }) {
  await fsp.rm(baselineDir, { recursive: true, force: true })
  await fsp.mkdir(baselineDir, { recursive: true })
  await fsp.cp(filesDir, baselineDir, { recursive: true })
  return compileDocument({ workDir: baselineDir, main, engine, signal, onPhase })
}

function run(command, args, options) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(command, args, {
        cwd: options.cwd,
        // Output is written to files by TeX itself; not reading pipes keeps this
        // independent of how the Host's stdio handles are set up.
        stdio: 'ignore',
        windowsHide: true,
        env: { ...process.env, ...(options.env ?? {}) },
      })
    } catch (error) {
      resolve({ code: -1, error: String(error?.message ?? error) })
      return
    }
    const signal = options.signal
    let timer = null
    const finish = (result) => {
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
      signal?.removeEventListener('abort', onAbort)
      resolve(result)
    }
    const onAbort = () => {
      child.kill()
      finish({ code: -3, error: '已取消' })
    }
    timer = setTimeout(() => {
      child.kill()
      finish({ code: -2, error: '编译超时' })
    }, options.timeoutMs)
    if (signal !== undefined) {
      if (signal.aborted) {
        onAbort()
        return
      }
      signal.addEventListener('abort', onAbort, { once: true })
    }
    child.on('error', (error) => finish({ code: -1, error: String(error?.message ?? error) }))
    child.on('close', (code) => finish({ code: code ?? -1, error: null }))
  })
}

export const CJK_FONT_DEFAULTS = {
  font: 'SimSun',
  // The Song typeface has no bold face, and fontspec's default substitution
  // (a Hei face) makes an emphasised word look like a different font. Synthetic
  // emboldening keeps one typeface, which is what "宋体加粗" is in print.
  boldFactor: 2,
  // A Chinese body needs slightly more leading than the Latin 12pt, but ctex's
  // default 1.3 stretches the paper visibly; 1.2 keeps the page count of the
  // original on the papers tested and lets the introduction start on page 1.
  linespread: 1.2,
  sans: 'SimHei',
  mono: 'FangSong',
}

/**
 * Add the CJK preamble right after `\documentclass`.
 *
 * Loading `ctex` there (rather than at `\begin{document}`) means the paper's own
 * packages still see a Chinese-capable setup, which `hyperref` and caption
 * packages depend on.
 */
export function injectCtex(source, options = {}) {
  if (/\\usepackage(\[[^\]]*\])?\{ctex\}/.test(source) || /\\documentclass(?:\[[^\]]*\])?\{ctex/.test(source)) {
    return { source, injected: false }
  }
  if (!/\\begin\{document\}/.test(source)) return { source, injected: false }

  const font = options.font ?? CJK_FONT_DEFAULTS.font
  const isDefaultFont = font === CJK_FONT_DEFAULTS.font
  const sans = options.sans ?? (isDefaultFont ? CJK_FONT_DEFAULTS.sans : '')
  const mono = options.mono ?? (isDefaultFont ? CJK_FONT_DEFAULTS.mono : '')
  const italic = options.italic ?? ''
  const bold = options.bold ?? ''
  const boldFactor = Number.isFinite(Number(options.boldFactor))
    ? Number(options.boldFactor)
    : isDefaultFont
      ? CJK_FONT_DEFAULTS.boldFactor
      : 0
  const linespread = Number.isFinite(Number(options.linespread))
    ? Number(options.linespread)
    : isDefaultFont
      ? CJK_FONT_DEFAULTS.linespread
      : 0

  const variants = []
  if (bold !== '') variants.push(`BoldFont=${bold}`)
  else if (boldFactor > 0 && isDefaultFont) variants.push(`AutoFakeBold=${boldFactor}`)
  if (italic !== '') variants.push(`ItalicFont=${italic}`)

  const ctexOptions = ['UTF8', 'fontset=none']
  if (linespread > 0) ctexOptions.push(`linespread=${linespread}`)

  const lines = [
    '',
    '% ==== dsh-paper-panel: Chinese typesetting ====',
    `\\usepackage[${ctexOptions.join(',')}]{ctex}`,
    `\\setCJKmainfont{${font}}${variants.length > 0 ? `[${variants.join(',')}]` : ''}`,
  ]
  if (sans !== '') lines.push(`\\setCJKsansfont{${sans}}`)
  if (mono !== '') lines.push(`\\setCJKmonofont{${mono}}`)
  // Names the document class prints on its own (Abstract, Contents …) are not
  // in the source, so they are localized here instead of going to the model.
  // `\AtBeginDocument` keeps packages that define the same names from clashing.
  lines.push('\\makeatletter')
  lines.push('\\AtBeginDocument{%')
  for (const [name, value] of [
    ['abstractname', '摘要'],
    ['contentsname', '目录'],
    ['refname', '参考文献'],
    ['figurename', '图'],
    ['tablename', '表'],
    ['appendixname', '附录'],
    ['keywordsname', '关键词'],
  ]) {
    lines.push(`  \\providecommand{\\${name}}{${value}}\\renewcommand{\\${name}}{${value}}%`)
  }
  lines.push('}')
  lines.push('\\makeatother')
  lines.push('')

  const match = /\\documentclass\s*(?:\[[^\]]*\])?\s*\{[^}]*\}/.exec(source)
  if (match === null) {
    // No preamble anchor: fall back to just before `\begin{document}`.
    return {
      source: source.replace(/\\begin\{document\}/, `${lines.join('\n')}\n\\begin{document}`),
      injected: true,
    }
  }
  const end = match.index + match[0].length
  return { source: `${source.slice(0, end)}\n${lines.join('\n')}${source.slice(end)}`, injected: true }
}

/** Does the document ask for a bibliography generated from `.bib` files? */
function bibliographyNames(source) {
  const names = []
  const pattern = /\\bibliography\s*\{([^}]*)\}/g
  let match
  while ((match = pattern.exec(source)) !== null) {
    for (const name of match[1].split(',')) {
      const trimmed = name.trim()
      if (trimmed !== '') names.push(trimmed)
    }
  }
  return names
}

/** Errors and warnings worth showing the reader. */
export function readProblems(logText) {
  const problems = []
  const lines = logText.split(/\r?\n/)
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (/^! /.test(line)) {
      const detail = lines[index + 1]?.trim() ?? ''
      problems.push(`${line.trim()}${detail === '' ? '' : ` ${detail}`}`.slice(0, 300))
      if (problems.length >= 8) break
      continue
    }
    if (/^[^:]+\.(?:tex|sty|cls):\d+: /.test(line) && /error|undefined|missing|runaway|emergency/i.test(line)) {
      problems.push(line.trim().slice(0, 300))
      if (problems.length >= 8) break
    }
  }
  return problems
}

function wantsRerun(logText) {
  return (
    logText.includes('Rerun to get') ||
    logText.includes('Label(s) may have changed') ||
    logText.includes('There were undefined references')
  )
}

/**
 * Compile a document in place.
 *
 * @returns {Promise<{ok:boolean, pdfPath:string|null, runs:number, problems:string[], log:string}>}
 */
export async function compileDocument(options) {
  const { workDir, main } = options
  const engine = options.engine
  if (typeof engine !== 'string' || engine === '') {
    return { ok: false, pdfPath: null, runs: 0, problems: ['没有找到 xelatex'], log: '' }
  }
  const jobName = path.basename(main, '.tex')
  const logPath = path.join(workDir, `${jobName}.log`)
  const pdfPath = path.join(workDir, `${jobName}.pdf`)
  const isMiktex = /miktex/i.test(engine)
  const args = isMiktex
    ? ['--enable-installer', '-interaction=nonstopmode', '-file-line-error', main]
    : ['-interaction=nonstopmode', '-file-line-error', main]

  const onPhase = typeof options.onPhase === 'function' ? options.onPhase : () => {}
  const timeoutMs = options.timeoutMs ?? LATEX_TIMEOUT_MS
  let runs = 0
  let log = ''

  const latex = async () => {
    if (options.signal?.aborted === true) return { code: -3, error: '已取消' }
    runs += 1
    onPhase('latex', runs)
    const result = await run(engine, args, { cwd: workDir, timeoutMs, signal: options.signal })
    log = await fsp.readFile(logPath, 'utf8').catch(() => '')
    return result
  }

  const first = await latex()
  if (first.code === -1 && first.error !== null) {
    return { ok: false, pdfPath: null, runs, problems: [first.error], log }
  }

  const mainText = await fsp.readFile(path.join(workDir, main), 'utf8').catch(() => '')
  const needsBib = bibliographyNames(mainText).length > 0 && !(await exists(path.join(workDir, `${jobName}.bbl`)))
  if (needsBib) {
    const bibtex = options.bibtex ?? (await findBibtex(engine))
    if (bibtex !== null) {
      onPhase('bibtex', 0)
      await run(bibtex, [jobName], { cwd: workDir, timeoutMs: 120_000 })
    }
  }

  let result = await latex()
  if (result.code === -2) return { ok: false, pdfPath: null, runs, problems: ['编译超时'], log }
  for (let extra = 0; extra < 2 && wantsRerun(log); extra += 1) result = await latex()

  const problems = readProblems(log)
  const size = await fsp
    .stat(pdfPath)
    .then((info) => info.size)
    .catch(() => 0)
  const fatal = log.includes('Fatal error occurred') || log.includes('no output PDF file produced')
  const pages = countPagesFromLog(log)
  if (size === 0 || fatal) {
    return {
      ok: false,
      pdfPath: null,
      runs,
      pages: null,
      problems: problems.length > 0 ? problems : ['编译没有生成 PDF'],
      log,
    }
  }
  return { ok: true, pdfPath, runs, pages, problems, log }
}

async function exists(candidate) {
  try {
    await fsp.stat(candidate)
    return true
  } catch {
    return false
  }
}
