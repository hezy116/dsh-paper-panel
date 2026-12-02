import DOMPurify from 'dompurify'
import katex from 'katex'
import { marked } from 'marked'
import katexCss from '../generated/katex-css.js'

export { katexCss }

const MATH = /(\$\$[\s\S]+?\$\$)|(\\\[[\s\S]+?\\\])|(\\\([\s\S]+?\\\))|(\$[^$\n]+?\$)/g

function extractMath(text, store) {
  return text.replace(MATH, (match) => {
    let tex = ''
    let display = false
    if (match.startsWith('$$')) {
      tex = match.slice(2, -2)
      display = true
    } else if (match.startsWith('\\[')) {
      tex = match.slice(2, -2)
      display = true
    } else if (match.startsWith('\\(')) {
      tex = match.slice(2, -2)
    } else {
      tex = match.slice(1, -1)
    }
    tex = tex.trim()
    if (tex === '') return match
    const id = store.length
    store.push({ tex, display })
    return `@@MATH${id}@@`
  })
}

/** Render one assistant answer as sanitized Markdown with typeset math. */
export function renderMarkdown(text) {
  const store = []
  const withPlaceholders = extractMath(String(text ?? ''), store)
  let html = marked.parse(withPlaceholders, { gfm: true, breaks: true })
  html = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['style', 'form', 'input', 'button'],
    FORBID_ATTR: ['style', 'onerror', 'onload'],
  })
  return html.replace(/@@MATH(\d+)@@/g, (_, index) => {
    const item = store[Number(index)]
    if (item === undefined) return ''
    try {
      return katex.renderToString(item.tex, {
        displayMode: item.display,
        throwOnError: false,
        strict: 'ignore',
        output: 'htmlAndMathml',
      })
    } catch {
      return ''
    }
  })
}
