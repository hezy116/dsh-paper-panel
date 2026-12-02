/**
 * TeX-aware prose extraction and restoration.
 *
 * A paper's LaTeX source is the only faithful description of its typography, so
 * the Chinese edition is produced by translating the source and recompiling it
 * instead of re-flowing extracted text. That only works if the rewritten source
 * is still valid TeX, which means the translator may never see — let alone
 * touch — math, macros, labels, citations, code or figures.
 *
 * `extractUnits` walks the source and produces an ordered list of parts:
 *
 *   { type: 'raw',  text }   — bytes that must survive verbatim
 *   { type: 'unit', unit }   — a prose paragraph to translate
 *
 * A unit keeps a template in which every structural token inside the paragraph
 * is replaced by a numbered placeholder `⟦0⟧`, plus the original slice behind
 * each placeholder. The model therefore translates one coherent paragraph and
 * can only move text: the markup comes back from `restoreUnit`, never from the
 * model. A unit whose placeholders do not come back intact is left in English
 * rather than risking a broken document.
 */

/** Environments whose body is code, a picture or a verbatim listing. */
const PROTECTED_ENVS = new Set([
  'verbatim',
  'verbatim*',
  'Verbatim',
  'Verbatim*',
  'lstlisting',
  'minted',
  'comment',
  'filecontents',
  'filecontents*',
  'tikzpicture',
  'pgfpicture',
  'picture',
  'pspicture',
  'axis',
])

/** Display-math environments: never translated, and they break a paragraph. */
const MATH_ENVS = new Set([
  'math',
  'displaymath',
  'equation',
  'equation*',
  'align',
  'align*',
  'alignat',
  'alignat*',
  'gather',
  'gather*',
  'multline',
  'multline*',
  'eqnarray',
  'eqnarray*',
  'flalign',
  'flalign*',
  'split',
  'cases',
  'matrix',
  'pmatrix',
  'bmatrix',
  'Bmatrix',
  'vmatrix',
  'Vmatrix',
  'smallmatrix',
  'array',
])

const SECTION_CMDS = new Set([
  'part',
  'chapter',
  'section',
  'subsection',
  'subsubsection',
  'paragraph',
  'subparagraph',
])

/** Formatting commands whose single braced argument is prose. */
const TEXT_WRAP = new Set([
  'emph',
  'textbf',
  'textit',
  'textsc',
  'textsl',
  'textup',
  'textrm',
  'textsf',
  'textnormal',
  'underline',
  'uline',
  'mbox',
  'enquote',
])

/** Commands with `n` leading braced arguments before the prose argument. */
const FIRST_ARG_TEXT = new Map([
  ['href', 1],
  ['hyperlink', 1],
  ['hypertarget', 1],
  ['textcolor', 1],
  ['colorbox', 1],
])

/** Commands whose single braced argument is prose, translated in place. */
const PROSE_ARG_CMDS = new Set(['footnote', 'thanks', 'date', 'institution'])

/** Plain-TeX commands that take an unbraced length argument. */
const DIMENSION_CMDS = new Set(['vskip', 'hskip', 'kern', 'mskip', 'mkern', 'penalty', 'skip', 'raise', 'lower'])

const DIMENSION_RE = /^[ \t]*[-+]?(?:\d+\.?\d*|\.\d+)[ \t]*(?:pt|cm|mm|in|em|ex|bp|pc|sp|dd|cc|fil)/

/** Placeholder markers; chosen so a model is unlikely to retypeset them. */
const PH_OPEN = '\u27e6'
const PH_CLOSE = '\u27e7'
const PLACEHOLDER_RE = /\u27e6(\d+)\u27e7/g

const STRUCTURAL = new Set(['\\', '{', '}', '$', '%', '&', '#', '_', '^', '~'])

function isAsciiLetter(ch) {
  const cp = ch.codePointAt(0)
  return (cp >= 65 && cp <= 90) || (cp >= 97 && cp <= 122)
}

function isSpace(ch) {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r'
}

function isCjk(cp) {
  return (
    (cp >= 0x3040 && cp <= 0x30ff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xac00 && cp <= 0xd7af)
  )
}

/** How many letters (Latin or CJK) the text contains. */
export function countLetters(text) {
  let count = 0
  for (const ch of text) {
    const cp = ch.codePointAt(0)
    if ((cp >= 65 && cp <= 90) || (cp >= 97 && cp <= 122)) count += 1
    else if (cp >= 0xc0 && cp <= 0x24f) count += 1
    else if (isCjk(cp)) count += 1
  }
  return count
}

/**
 * True when a paragraph has enough real words to be worth translating.
 *
 * Lengths, dimensions and numbers spell short units such as `-0.05in`; counting
 * letters alone would classify those as prose and send them to the model.
 */
export function looksLikeProse(text) {
  if (/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/.test(text)) return true
  const words = text.match(/[A-Za-z\u00c0-\u024f]+/g) ?? []
  if (words.length === 0) return false
  const longest = words.reduce((best, word) => (word.length > best.length ? word : best), '')
  const letters = words.reduce((total, word) => total + word.length, 0)
  return longest.length >= 3 && letters >= 4
}

/** Consume ` -0.05in`, optionally followed by `plus`/`minus` clauses. */
function skipDimension(source, from, end) {
  let next = from
  for (let i = 0; i < 4; i += 1) {
    const window = source.slice(next, Math.min(end, next + 48))
    const match = DIMENSION_RE.exec(window)
    if (match === null) break
    next += match[0].length
    const filler = /^[ \t]*(?:plus|minus)[ \t]*/.exec(source.slice(next, Math.min(end, next + 16)))
    if (filler === null) break
    next += filler[0].length
  }
  return next
}

function skipSpaces(source, from, end) {  let i = from
  while (i < end && isSpace(source[i])) i += 1
  return i
}

/** True when the line break at `index` starts a blank line (paragraph break). */
function blankLineAt(source, index, end) {
  let i = index
  while (i < end && (source[i] === '\n' || source[i] === '\r')) i += 1
  let j = i
  while (j < end && (source[j] === ' ' || source[j] === '\t')) j += 1
  return j < end ? source[j] === '\n' || source[j] === '\r' : false
}

class TexScanner {
  constructor(source) {
    this.src = source
    this.parts = []
    this.raw = ''
    this.unit = null
  }

  pushRaw(text) {
    if (text !== '') this.raw += text
  }

  flushRaw() {
    if (this.raw !== '') {
      this.parts.push({ type: 'raw', text: this.raw })
      this.raw = ''
    }
  }

  openUnit(kind) {
    if (this.unit === null) this.unit = { kind: kind ?? 'body', pieces: [] }
    else if (kind !== undefined && this.unit.kind === 'body') this.unit.kind = kind
  }

  addPiece(piece) {
    const last = this.unit.pieces[this.unit.pieces.length - 1]
    if (last !== undefined && last.text !== undefined && piece.text !== undefined) {
      last.text += piece.text
      return
    }
    if (last !== undefined && last.ph !== undefined && piece.ph !== undefined) {
      last.ph += piece.ph
      return
    }
    this.unit.pieces.push(piece)
  }

  /** A structural token inside a paragraph becomes a placeholder. */
  addRaw(text) {
    if (text === '') return
    this.openUnit()
    this.addPiece({ ph: text })
  }

  addText(text) {
    if (text === '') return
    this.openUnit()
    this.addPiece({ text })
  }

  closeUnit() {
    const unit = this.unit
    if (unit === null) return
    this.unit = null
    const literal = unit.pieces.map((piece) => piece.text ?? '').join('')
    if (!looksLikeProse(literal)) {
      // Nothing worth translating (a lone number, a skippable macro block).
      for (const piece of unit.pieces) this.pushRaw(piece.text ?? piece.ph)
      return
    }
    this.flushRaw()
    this.parts.push({ type: 'unit', unit: finalizeUnit(unit) })
  }

  scan(start, end) {
    const source = this.src
    let i = start
    while (i < end) {
      const ch = source[i]

      if (ch === '\\') {
        const token = this.parseControl(i, end)
        i = this.handleControl(token, end)
        continue
      }

      if (ch === '%') {
        let stop = source.indexOf('\n', i)
        if (stop === -1 || stop > end) stop = end
        // A comment can hide the rest of the line: end the paragraph first so
        // translated text never lands behind a `%`.
        this.closeUnit()
        this.pushRaw(source.slice(i, stop))
        i = stop
        continue
      }

      if (ch === '$') {
        const stop = this.findMathEnd(i, end)
        this.addRaw(source.slice(i, stop))
        i = stop
        continue
      }

      if (ch === '{' || ch === '}') {
        this.addRaw(ch)
        i += 1
        continue
      }

      if (ch === '&') {
        // A table cell boundary: the next cell is its own paragraph.
        this.closeUnit()
        this.pushRaw(ch)
        i += 1
        continue
      }

      if (ch === '#' || ch === '_' || ch === '^' || ch === '~') {
        this.addRaw(ch)
        i += 1
        continue
      }

      if (isSpace(ch)) {
        const from = i
        let blank = false
        while (i < end && isSpace(source[i])) {
          if ((source[i] === '\n' || source[i] === '\r') && blankLineAt(source, i, end)) blank = true
          i += 1
        }
        const text = source.slice(from, i)
        if (blank) {
          this.closeUnit()
          this.pushRaw(text)
        } else if (this.unit !== null) {
          this.addText(text)
        } else {
          this.pushRaw(text)
        }
        continue
      }

      // Running text: everything up to the next structural character or blank line.
      const from = i
      while (i < end) {
        const current = source[i]
        if (STRUCTURAL.has(current)) break
        if (isSpace(current)) {
          if ((current === '\n' || current === '\r') && blankLineAt(source, i, end)) break
          i += 1
          continue
        }
        i += 1
      }
      if (i > from) this.addText(source.slice(from, i))
    }
  }

  /** Parse `\name`, `\name*`, `\%`, `\\`, `\[` … */
  parseControl(start, end) {
    const source = this.src
    let i = start + 1
    if (i >= end) return { kind: 'char', word: '', from: start, to: i, next: i }
    if (isAsciiLetter(source[i])) {
      const wordStart = i
      while (i < end && isAsciiLetter(source[i])) i += 1
      const word = source.slice(wordStart, i)
      let star = false
      if (i < end && source[i] === '*') {
        i += 1
        star = true
      }
      return { kind: 'word', word, star, from: start, to: i, next: i }
    }
    const word = source[i]
    i += 1
    return { kind: 'char', word, from: start, to: i, next: i }
  }

  /** Handle one control sequence; returns the index to continue at. */
  handleControl(token, end) {
    const source = this.src

    if (token.kind === 'char') {
      if (token.word === '\\') {
        let next = token.next
        const optional = this.readOptional(next, end)
        if (optional !== null) next = optional.next
        else if (source[next] === '*') next += 1
        this.addRaw(source.slice(token.from, next))
        return next
      }
      if (token.word === '[' || token.word === '(') {
        const close = token.word === '[' ? '\\]' : '\\)'
        const stop = source.indexOf(close, token.next)
        this.addRaw(source.slice(token.from, stop === -1 ? end : stop + close.length))
        return stop === -1 ? end : stop + close.length
      }
      // `\&`, `\%`, `\$`, `\_`, `\#`, `\{`, `\}`, `\,`, `\ ` …
      this.addRaw(source.slice(token.from, token.next))
      return token.next
    }

    const word = token.word
    const name = token.star ? `${word}*` : word

    if (word === 'begin') return this.handleBegin(token, end)
    if (word === 'end') {
      const parsed = this.readGroupName(token.to, end)
      const next = parsed === null ? token.next : parsed.next
      this.closeUnit()
      this.pushRaw(source.slice(token.from, next))
      return next
    }
    if (SECTION_CMDS.has(word) || word === 'caption' || word === 'title' || word === 'author') {
      return this.handleHeading(token, end, word)
    }
    if (word === 'item') {
      this.closeUnit()
      let next = token.next
      const optional = this.readOptional(next, end)
      if (optional !== null) next = optional.next
      this.pushRaw(source.slice(token.from, next))
      return next
    }
    if (word === 'verb' || word === 'lstinline') {
      const delimiterIndex = token.next
      const delimiter = source[delimiterIndex]
      if (delimiter !== undefined && delimiter !== '\n' && !isAsciiLetter(delimiter)) {
        const stop = source.indexOf(delimiter, delimiterIndex + 1)
        const next = stop === -1 ? end : stop + 1
        this.addRaw(source.slice(token.from, next))
        return next
      }
    }
    if (TEXT_WRAP.has(name) || word === 'emph') return this.handleWrapper(token, end)
    if (FIRST_ARG_TEXT.has(word)) return this.handleLeadingArgs(token, end, FIRST_ARG_TEXT.get(word))
    if (PROSE_ARG_CMDS.has(word)) return this.handleWrapper(token, end)
    if (DIMENSION_CMDS.has(word)) {
      // `\vskip -0.05in` takes its length without braces.
      const next = skipDimension(source, token.next, end)
      this.addRaw(source.slice(token.from, next))
      return next
    }

    // Unknown command: keep the token and every argument directly after it.
    let next = token.next
    for (;;) {
      const optional = this.readOptional(next, end)
      if (optional !== null) {
        next = optional.next
        continue
      }
      const group = this.readBalanced(next, end)
      if (group !== null) {
        next = group.next
        continue
      }
      break
    }
    this.addRaw(source.slice(token.from, next))
    return next
  }

  /** `\begin{env}`: keep block boundaries, protect code and math. */
  handleBegin(token, end) {
    const source = this.src
    const parsed = this.readGroupName(token.to, end)
    if (parsed === null) {
      this.addRaw(source.slice(token.from, token.next))
      return token.next
    }
    if (MATH_ENVS.has(parsed.name) || PROTECTED_ENVS.has(parsed.name)) {
      this.closeUnit()
      const next = this.findEnvEnd(parsed.name, parsed.next, end)
      this.pushRaw(source.slice(token.from, next))
      return next
    }
    // A block-level environment always ends the current paragraph.
    this.closeUnit()
    let next = parsed.next
    for (;;) {
      const optional = this.readOptional(next, end)
      if (optional !== null) {
        next = optional.next
        continue
      }
      const group = this.readBalanced(next, end)
      if (group !== null) {
        next = group.next
        continue
      }
      break
    }
    this.pushRaw(source.slice(token.from, next))
    return next
  }

  /** `\section{Title}`, `\caption{...}`, `\title{...}`. */
  handleHeading(token, end, word) {
    const source = this.src
    this.closeUnit()
    let next = token.next
    const optional = this.readOptional(next, end)
    if (optional !== null) next = optional.next
    const group = this.readBalanced(next, end)
    if (group === null) {
      this.pushRaw(source.slice(token.from, next))
      return next
    }
    this.pushRaw(source.slice(token.from, group.innerStart))
    const kind = word === 'caption' ? 'caption' : word === 'title' || word === 'author' ? 'meta' : 'heading'
    this.unit = { kind, pieces: [] }
    this.scan(group.innerStart, group.innerEnd)
    this.closeUnit()
    this.pushRaw(source.slice(group.innerEnd, group.next))
    return group.next
  }

  /** `\emph{...}`, `\footnote{...}`: markup stays, the text is translated. */
  handleWrapper(token, end) {
    const source = this.src
    let next = token.next
    for (;;) {
      const optional = this.readOptional(next, end)
      if (optional === null) break
      next = optional.next
    }
    const group = this.readBalanced(next, end)
    if (group === null) {
      this.addRaw(source.slice(token.from, next))
      return next
    }
    this.addRaw(source.slice(token.from, group.innerStart))
    this.scan(group.innerStart, group.innerEnd)
    this.addRaw(source.slice(group.innerEnd, group.next))
    return group.next
  }

  /** `\href{url}{text}`: the URL stays opaque, the label is prose. */
  handleLeadingArgs(token, end, count) {
    const source = this.src
    let next = token.next
    let consumed = 0
    while (consumed < count) {
      const group = this.readBalanced(next, end)
      if (group === null) break
      next = group.next
      consumed += 1
    }
    const text = this.readBalanced(next, end)
    if (text === null) {
      this.addRaw(source.slice(token.from, next))
      return next
    }
    this.addRaw(source.slice(token.from, text.innerStart))
    this.scan(text.innerStart, text.innerEnd)
    this.addRaw(source.slice(text.innerEnd, text.next))
    return text.next
  }

  /** `{name}` after `\begin` / `\end`. */
  readGroupName(from, end) {
    const group = this.readBalanced(from, end)
    if (group === null) return null
    return { name: this.src.slice(group.innerStart, group.innerEnd).trim(), next: group.next }
  }

  /** `[...]`, respecting nested braces and brackets. */
  readOptional(from, end) {
    const source = this.src
    const i = skipSpaces(source, from, end)
    if (source[i] !== '[') return null
    let depth = 0
    let j = i + 1
    while (j < end) {
      const ch = source[j]
      if (ch === '\\') {
        j += 2
        continue
      }
      if (ch === '{') depth += 1
      else if (ch === '}') depth -= 1
      else if (ch === ']' && depth === 0) return { innerStart: i + 1, innerEnd: j, next: j + 1 }
      j += 1
    }
    return null
  }

  /** `{...}` with brace matching; escaped braces do not count. */
  readBalanced(from, end) {
    const source = this.src
    const i = skipSpaces(source, from, end)
    if (source[i] !== '{') return null
    let depth = 0
    let j = i
    while (j < end) {
      const ch = source[j]
      if (ch === '\\') {
        j += 2
        continue
      }
      if (ch === '{') depth += 1
      else if (ch === '}') {
        depth -= 1
        if (depth === 0) return { innerStart: i + 1, innerEnd: j, next: j + 1 }
      }
      j += 1
    }
    return null
  }

  /** End of `$…$` or `$$…$$` starting at `from`, as an exclusive index. */
  findMathEnd(from, end) {
    const source = this.src
    const delimiter = source[from + 1] === '$' ? '$$' : '$'
    let i = from + delimiter.length
    while (i < end) {
      if (source[i] === '\\') {
        i += 2
        continue
      }
      if (source.startsWith(delimiter, i)) return i + delimiter.length
      i += 1
    }
    return end
  }

  /** Index just past the matching `\end{name}`. */
  findEnvEnd(name, from, end) {
    const source = this.src
    const beginToken = `\\begin{${name}}`
    const endToken = `\\end{${name}}`
    let depth = 1
    let i = from
    while (i < end) {
      const begin = source.indexOf(beginToken, i)
      const close = source.indexOf(endToken, i)
      if (close === -1) return end
      if (begin !== -1 && begin < close) {
        depth += 1
        i = begin + beginToken.length
        continue
      }
      depth -= 1
      i = close + endToken.length
      if (depth === 0) return i
    }
    return end
  }
}

/** Turn a scanned unit into a template plus its placeholders. */
function finalizeUnit(unit) {
  const placeholders = []
  let template = ''
  let source = ''
  for (const piece of unit.pieces) {
    if (piece.text !== undefined) {
      template += piece.text
      source += piece.text
    } else {
      const index = placeholders.push(piece.ph) - 1
      template += `${PH_OPEN}${index}${PH_CLOSE}`
      source += piece.ph
    }
  }
  return { kind: unit.kind, template, source, placeholders }
}

const TEX_ESCAPES = {
  '\\': '\\textbackslash{}',
  '{': '\\{',
  '}': '\\}',
  $: '\\$',
  '&': '\\&',
  '#': '\\#',
  _: '\\_',
  '%': '\\%',
  '~': '\\textasciitilde{}',
  '^': '\\textasciicircum{}',
}

/**
 * Make translated prose safe for LaTeX.
 *
 * Chinese translations legitimately contain `%`, `&`, `_` and `#` (percentages,
 * names like `ViT_3`, section numbers); dropped in raw they would comment out
 * the rest of the line or break the document. Placeholder content is never
 * escaped — that is the original markup and must reach TeX untouched.
 */
export function escapeTex(text) {
  return text.replace(/[\\{}$&#_%~^]/g, (character) => TEX_ESCAPES[character])
}

/**
 * Repair a unit's translation.
 *
 * Returns the finished TeX text, or null when the model dropped, added or
 * renumbered a placeholder (the caller then keeps the original English).
 */
export function restoreUnit(unit, translated) {
  if (typeof translated !== 'string') return null
  const text = translated.replace(/```[a-z]*\n?/gi, '').trim()
  if (text === '') return null
  const seen = new Map()
  PLACEHOLDER_RE.lastIndex = 0
  let match
  while ((match = PLACEHOLDER_RE.exec(text)) !== null) {
    const index = Number(match[1])
    seen.set(index, (seen.get(index) ?? 0) + 1)
  }
  if (seen.size !== unit.placeholders.length) return null
  for (let i = 0; i < unit.placeholders.length; i += 1) {
    if (seen.get(i) !== 1) return null
  }
  const pattern = new RegExp(PLACEHOLDER_RE.source, 'g')
  let output = ''
  let last = 0
  while ((match = pattern.exec(text)) !== null) {
    output += escapeTex(text.slice(last, match.index))
    output += unit.placeholders[Number(match[1])]
    last = match.index + match[0].length
  }
  output += escapeTex(text.slice(last))
  return output.trim()
}

/**
 * Split a source file into parts.
 *
 * @returns {Array<{type:'raw',text:string}|{type:'unit',unit:object}>}
 */
export function extractUnits(source) {
  const scanner = new TexScanner(source)
  scanner.scan(0, source.length)
  scanner.closeUnit()
  scanner.flushRaw()
  return scanner.parts
}

/**
 * Rebuild a file from its parts, replacing every unit that has a translation.
 *
 * @param {Array} parts
 * @param {(unit: object) => string|null} translate
 */
export function renderParts(parts, translate) {
  let output = ''
  for (const part of parts) {
    if (part.type === 'raw') {
      output += part.text
      continue
    }
    const translated = translate(part.unit)
    const restored = translated === null || translated === undefined ? null : restoreUnit(part.unit, translated)
    output += restored ?? part.unit.source
  }
  return output
}

/** Every unit in a parts list, in document order. */
export function collectUnits(parts) {
  return parts.filter((part) => part.type === 'unit').map((part) => part.unit)
}
