import React from 'react'
import pdfjs from 'pdfjs-dist/legacy/build/pdf.js'

const GAP = 12
const PAD = 16
const MIN_ZOOM = 0.25
const MAX_ZOOM = 4
/** After the last wheel event, wait this long before rasterizing at the new scale. */
const ZOOM_RENDER_DELAY_MS = 180

/** Mark the spans that cover `text` inside a rendered pdf.js text layer. */
function applyHighlight(container, text) {
  const spans = Array.from(container.querySelectorAll('span'))
  for (const span of spans) span.classList.remove('pr-mark')
  const needle = String(text ?? '').replace(/\s+/g, '')
  if (needle === '') return
  const normalized = spans.map((span) => (span.textContent ?? '').replace(/\s+/g, ''))
  const joined = normalized.join('')
  const at = joined.indexOf(needle)
  if (at < 0) return
  const end = at + needle.length
  let cursor = 0
  spans.forEach((span, index) => {
    const length = normalized[index].length
    const start = cursor
    cursor += length
    if (length === 0 || cursor <= at || start >= end) return
    span.classList.add('pr-mark')
  })
}

function Page({ doc, number, scale, top, left, width, height, highlight }) {
  const canvasRef = React.useRef(null)
  const layerRef = React.useRef(null)
  const taskRef = React.useRef(null)
  const [error, setError] = React.useState(null)
  // Rasterizing a page (canvas + text layer) is expensive, so a zoom gesture
  // restretches the bitmap immediately and re-renders only once the wheel has
  // settled.
  const [renderScale, setRenderScale] = React.useState(scale)
  const highlightRef = React.useRef(highlight)
  highlightRef.current = highlight
  const scaleRef = React.useRef(scale)
  scaleRef.current = scale

  React.useEffect(() => {
    if (renderScale === scale) return undefined
    const canvas = canvasRef.current
    if (canvas !== null) {
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
    }
    // The old text layer is positioned for the old scale; hide it until the new
    // one is built so selections cannot land in the wrong place.
    const layer = layerRef.current
    if (layer !== null) layer.style.visibility = 'hidden'
    const timer = window.setTimeout(() => setRenderScale(scale), ZOOM_RENDER_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [scale, renderScale, width, height])

  React.useEffect(() => {
    let cancelled = false
    const render = async () => {
      const previous = taskRef.current
      if (previous !== null) {
        previous.cancel()
        try {
          await previous.promise
        } catch {
          // the next render owns the canvas
        }
        taskRef.current = null
      }
      const page = await doc.getPage(number)
      const viewport = page.getViewport({ scale: renderScale })
      const canvas = canvasRef.current
      const layer = layerRef.current
      if (canvas === null || layer === null || cancelled) return
      // A 400% page at 2× device pixels is a ~4900×6400 canvas, which is slow to
      // rasterize; keep the bitmap under ~16 megapixels instead.
      const area = Math.max(1, viewport.width * viewport.height)
      const dpr = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(16_000_000 / area))
      canvas.width = Math.floor(viewport.width * dpr)
      canvas.height = Math.floor(viewport.height * dpr)
      canvas.style.width = `${viewport.width}px`
      canvas.style.height = `${viewport.height}px`
      const task = page.render({
        canvasContext: canvas.getContext('2d'),
        viewport,
        transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
      })
      taskRef.current = task
      try {
        await task.promise
      } catch (reason) {
        if (reason?.name === 'RenderingCancelledException') return
        throw reason
      }
      if (cancelled) return
      layer.innerHTML = ''
      layer.style.width = `${viewport.width}px`
      layer.style.height = `${viewport.height}px`
      layer.style.setProperty('--scale-factor', String(viewport.scale))
      const textContent = await page.getTextContent()
      await pdfjs.renderTextLayer({
        textContentSource: textContent,
        container: layer,
        viewport,
        textDivs: [],
      }).promise
      if (!cancelled && scaleRef.current === renderScale) {
        layer.style.visibility = ''
        applyHighlight(layer, highlightRef.current ?? '')
      }
    }
    render().catch((reason) => {
      if (!cancelled) setError(String(reason?.message ?? reason))
    })
    return () => {
      cancelled = true
      const task = taskRef.current
      if (task !== null) {
        task.cancel()
        taskRef.current = null
      }
    }
  }, [doc, number, renderScale])

  React.useEffect(() => {
    const layer = layerRef.current
    if (layer !== null) applyHighlight(layer, highlight ?? '')
  }, [highlight])

  return React.createElement(
    'div',
    { className: 'pr-page', style: { position: 'absolute', top, left, width, height } },
    React.createElement('canvas', { ref: canvasRef }),
    React.createElement('div', { className: 'pr-textLayer', ref: layerRef }),
    error !== null ? React.createElement('div', { className: 'pr-page-error' }, error) : null,
  )
}

export function ContinuousViewer({
  base,
  paper,
  source = 'original',
  onSource,
  translation,
  capability,
  onTranslate,
  onCancelTranslate,
  onSelection,
  onPage,
  focus,
}) {
  const scrollRef = React.useRef(null)
  const scaleRef = React.useRef(1)
  const [doc, setDoc] = React.useState(null)
  const [sizes, setSizes] = React.useState([])
  const [zoom, setZoom] = React.useState(null)
  const [width, setWidth] = React.useState(0)
  const [height, setHeight] = React.useState(0)
  const [scrollTop, setScrollTop] = React.useState(0)
  const [loading, setLoading] = React.useState(false)
  const [error, setError] = React.useState(null)
  const [current, setCurrent] = React.useState(1)

  React.useEffect(() => {
    if (base === null || paper === null) return undefined
    let alive = true
    let loaded = null
    setLoading(true)
    setError(null)
    setDoc(null)
    setSizes([])
    setZoom(null)
    setScrollTop(0)
    setCurrent(1)
    ;(async () => {
      const endpoint = source === 'translated' ? 'translated' : 'file'
      const response = await fetch(`${base}/${endpoint}?path=${encodeURIComponent(paper.id)}`, {
        credentials: 'same-origin',
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const bytes = new Uint8Array(await response.arrayBuffer())
      loaded = await pdfjs.getDocument({ data: bytes }).promise
      const collected = []
      for (let number = 1; number <= loaded.numPages; number += 1) {
        const page = await loaded.getPage(number)
        const viewport = page.getViewport({ scale: 1 })
        collected.push({ width: viewport.width, height: viewport.height })
        page.cleanup()
      }
      if (!alive) return
      setDoc(loaded)
      setSizes(collected)
      setLoading(false)
    })().catch((reason) => {
      if (!alive) return
      setLoading(false)
      setError(String(reason?.message ?? reason))
    })
    return () => {
      alive = false
      if (loaded !== null) loaded.destroy()
    }
  }, [base, paper, source])

  React.useEffect(() => {
    const element = scrollRef.current
    if (element === null) return undefined
    const measure = () => {
      setWidth(element.clientWidth)
      setHeight(element.clientHeight)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [paper, doc])

  const fitScale = sizes.length > 0 ? Math.max(MIN_ZOOM, (width - PAD * 2) / sizes[0].width) : 1
  const scale = zoom === null ? fitScale : Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))
  scaleRef.current = scale

  const layout = React.useMemo(() => {
    const items = []
    let top = PAD
    for (const size of sizes) {
      const pageWidth = size.width * scale
      const pageHeight = size.height * scale
      items.push({
        top,
        height: pageHeight,
        width: pageWidth,
        left: Math.max(PAD, (width - pageWidth) / 2),
      })
      top += pageHeight + GAP
    }
    return { items, total: Math.max(top, height) }
  }, [sizes, scale, width, height])

  const range = React.useMemo(() => {
    if (layout.items.length === 0) return [-1, -1]
    const from = Math.max(0, scrollTop - height)
    const to = scrollTop + height * 2
    let first = -1
    let last = -1
    for (let index = 0; index < layout.items.length; index += 1) {
      const item = layout.items[index]
      if (item.top + item.height >= from && item.top <= to) {
        if (first === -1) first = index
        last = index
      }
    }
    return [first, last]
  }, [layout, scrollTop, height])

  React.useEffect(() => {
    const items = layout.items
    if (items.length === 0) return
    let page = 1
    for (let index = 0; index < items.length; index += 1) {
      if (items[index].top <= scrollTop + 48) page = index + 1
      else break
    }
    setCurrent(page)
    if (typeof onPage === 'function') onPage(page)
  }, [scrollTop, layout])

  const anchorRef = React.useRef(null)
  const layoutRef = React.useRef(layout)
  layoutRef.current = layout

  React.useLayoutEffect(() => {
    const anchor = anchorRef.current
    if (anchor === null) return
    anchorRef.current = null
    const element = scrollRef.current
    const item = layout.items[anchor.page]
    if (element === null || item === undefined) return
    element.scrollLeft = item.left + anchor.localX * anchor.ratio - anchor.cursorX
    element.scrollTop = item.top + anchor.localY * anchor.ratio - anchor.cursorY
  }, [layout])

  React.useEffect(() => {
    const element = scrollRef.current
    if (element === null) return undefined
    const onWheel = (event) => {
      if (!(event.ctrlKey || event.metaKey)) return
      event.preventDefault()
      const rect = element.getBoundingClientRect()
      const cursorX = event.clientX - rect.left
      const cursorY = event.clientY - rect.top
      const contentX = element.scrollLeft + cursorX
      const contentY = element.scrollTop + cursorY
      const items = layoutRef.current.items
      let pageIndex = 0
      for (let index = 0; index < items.length; index += 1) {
        if (items[index].top <= contentY) pageIndex = index
        else break
      }
      const item = items[pageIndex]
      if (item === undefined) return
      const baseScale = zoom ?? scaleRef.current
      const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, baseScale * Math.pow(1.0015, -event.deltaY)))
      if (next === baseScale) return
      anchorRef.current = {
        page: pageIndex,
        localX: contentX - item.left,
        localY: contentY - item.top,
        cursorX,
        cursorY,
        ratio: next / baseScale,
      }
      setZoom(next)
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [zoom])

  const jumpTo = (page) => {
    const item = layout.items[page - 1]
    if (item !== undefined && scrollRef.current !== null) {
      scrollRef.current.scrollTo({ top: item.top - 8, behavior: 'smooth' })
    }
  }

  // A typed page number keeps its own draft while the user edits it; leaving the
  // field or pressing Enter jumps and hands the display back to the scroll
  // position, so a wheel scroll never fights the draft.
  const [pageDraft, setPageDraft] = React.useState(null)
  const commitPage = () => {
    const wanted = Number.parseInt(pageDraft ?? '', 10)
    setPageDraft(null)
    if (!Number.isFinite(wanted) || sizes.length === 0) return
    jumpTo(Math.min(sizes.length, Math.max(1, wanted)))
  }

  const onMouseUp = () => {
    const selection = window.getSelection()
    const text = selection === null ? '' : selection.toString().trim()
    // An empty result means the click collapsed the selection: report it, so the
    // panel clears the passage it was keeping for the next question or note.
    if (typeof onSelection === 'function') onSelection(text)
  }

  const focusApplied = React.useRef(0)
  React.useEffect(() => {
    if (focus === null || focus === undefined || focus.nonce === focusApplied.current) return
    focusApplied.current = focus.nonce
    const item = layout.items[(focus.page ?? 1) - 1]
    if (item !== undefined && scrollRef.current !== null) {
      scrollRef.current.scrollTo({ top: item.top - 8, behavior: 'smooth' })
    }
  }, [focus, layout])

  const translationStatus = translation === null || translation === undefined ? 'none' : translation.status
  const capabilityStatus = capability === null || capability === undefined ? 'checking' : capability.status
  const blockedReason = capability?.reason ?? '无法翻译'
  const blockedDetail = [capability?.reason, ...(capability?.problems ?? [])].filter(Boolean).join('\n')
  let translationNode = null
  if (paper !== null && typeof onTranslate === 'function' && translationStatus !== 'loading') {
    if (translationStatus === 'ready') {
      const problems = Array.isArray(translation?.problems) ? translation.problems : []
      translationNode = React.createElement(
        'div',
        { className: 'pr-seg' },
        React.createElement(
          'button',
          {
            className: `pr-seg-btn${source === 'original' ? ' on' : ''}`,
            onClick: () => onSource('original'),
          },
          '原文',
        ),
        React.createElement(
          'button',
          {
            className: `pr-seg-btn${source === 'translated' ? ' on' : ''}`,
            onClick: () => onSource('translated'),
          },
          '中文',
        ),
        React.createElement(
          'button',
          {
            className: 'pr-seg-btn',
            title: '重新编译：复用已有译文，只重新排版和编译',
            onClick: () => onTranslate(true, false),
          },
          '重排',
        ),
        React.createElement(
          'button',
          {
            className: 'pr-seg-btn',
            title: '重新翻译：清空现有译文并重新调用模型生成',
            onClick: () => onTranslate(true, true),
          },
          '↻',
        ),
        problems.length > 0
          ? React.createElement(
              'span',
              { className: 'pr-warn', title: problems.join('\n') },
              `⚠ ${problems.length}`,
            )
          : null,
      )
    } else if (translationStatus === 'running') {
      const total = Number(translation?.total) || 0
      const completed = Number(translation?.completed) || 0
      const phase = typeof translation?.phase === 'string' ? translation.phase : ''
      let label = '准备翻译…'
      if (phase === 'source') label = '获取 arXiv 源码…'
      else if (phase === 'translate') label = total > 0 ? `翻译中 ${completed}/${total}` : '翻译中…'
      else if (phase === 'compile') label = total > 0 ? `编译 PDF（第 ${completed}/${total} 遍）` : '编译 PDF…'
      translationNode = React.createElement(
        'div',
        { className: 'pr-trans' },
        React.createElement('span', { className: 'pr-dot live' }),
        React.createElement('span', null, label),
        typeof onCancelTranslate === 'function'
          ? React.createElement('button', { className: 'pr-iconbtn', title: '取消翻译', onClick: onCancelTranslate }, '×')
          : null,
      )
    } else if (translationStatus === 'error') {
      const message = String(translation?.error ?? '翻译失败')
      translationNode = React.createElement(
        'div',
        { className: 'pr-trans' },
        React.createElement('span', { className: 'pr-blocked', title: message }, `翻译失败：${message}`),
        React.createElement(
          'button',
          { className: 'pr-iconbtn', title: '重试翻译', onClick: () => onTranslate(true, false) },
          '↻',
        ),
      )
    } else if (capabilityStatus === 'ready') {
      translationNode = React.createElement(
        'button',
        {
          className: 'pr-trans-btn',
          title: '按 arXiv LaTeX 源码翻译并用 XeLaTeX 重新编译成中文版',
          onClick: () => onTranslate(false, false),
        },
        '翻译',
      )
    } else if (capabilityStatus === 'checking' || capabilityStatus === 'probing') {
      translationNode = React.createElement(
        'div',
        { className: 'pr-trans' },
        React.createElement('span', { className: 'pr-dot live' }),
        React.createElement(
          'span',
          { title: blockedDetail },
          capabilityStatus === 'probing'
            ? '正在验证能否编译（首次约 30–60 秒）…'
            : '检查能否编译…',
        ),
      )
    } else if (capabilityStatus === 'blocked') {
      // No text-reflow fallback exists, so the reason replaces the button.
      translationNode = React.createElement(
        'div',
        { className: 'pr-trans' },
        React.createElement('span', { className: 'pr-blocked', title: blockedDetail }, `无法翻译：${blockedReason}`),
        capability?.retryable === true
          ? React.createElement(
              'button',
              { className: 'pr-iconbtn', title: '重试（重新检查并编译）', onClick: () => onTranslate(true, false) },
              '↻',
            )
          : null,
      )
    }
  }

  const center = React.createElement(
    'div',
    { className: 'pr-center' },
    React.createElement(
      'div',
      { className: 'pr-center-head' },
      React.createElement(
        'div',
        { className: 'pr-doc-title', title: paper?.id },
        (paper?.name ?? '未选择论文') + (source === 'translated' ? ' · 中文' : ''),
      ),
      React.createElement('div', { className: 'pr-grow' }),
      translationNode,
      React.createElement('button', {
        className: 'pr-iconbtn',
        title: '缩小（Ctrl+滚轮）',
        disabled: doc === null,
        onClick: () => setZoom(Math.max(MIN_ZOOM, scale / 1.15)),
      }, '−'),
      React.createElement('button', {
        className: 'pr-iconbtn',
        title: '放大（Ctrl+滚轮）',
        disabled: doc === null,
        onClick: () => setZoom(Math.min(MAX_ZOOM, scale * 1.15)),
      }, '+'),
      React.createElement('button', {
        className: 'pr-iconbtn',
        title: '适宽',
        disabled: doc === null || zoom === null,
        onClick: () => setZoom(null),
      }, '↔'),
      React.createElement('span', { className: 'pr-pageinfo', style: { minWidth: 48, textAlign: 'right' } },
        doc === null ? '' : `${Math.round(scale * 100)}%`),
      React.createElement('span', { className: 'pr-pageinfo' }, doc === null ? '' : `${current} / ${sizes.length}`),
      doc === null
        ? null
        : React.createElement(
            'span',
            { className: 'pr-pagejump', title: '输入页码后按 Enter 跳转' },
            React.createElement('input', {
              className: 'pr-pageinput',
              inputMode: 'numeric',
              'aria-label': '页码',
              value: pageDraft ?? String(current),
              onChange: (event) => setPageDraft(event.target.value),
              onKeyDown: (event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  commitPage()
                } else if (event.key === 'Escape') {
                  setPageDraft(null)
                  event.currentTarget.blur()
                }
              },
              onBlur: commitPage,
            }),
            React.createElement('span', null, '页'),
          ),
      React.createElement('button', {
        className: 'pr-iconbtn',
        title: '上一页',
        disabled: doc === null || current <= 1,
        onClick: () => jumpTo(Math.max(1, current - 1)),
      }, '‹'),
      React.createElement('button', {
        className: 'pr-iconbtn',
        title: '下一页',
        disabled: doc === null || current >= sizes.length,
        onClick: () => jumpTo(Math.min(sizes.length, current + 1)),
      }, '›'),
    ),
    React.createElement(
      'div',
      {
        className: 'pr-viewer',
        ref: scrollRef,
        onScroll: (event) => setScrollTop(event.currentTarget.scrollTop),
        onMouseUp,
      },
      paper === null
        ? React.createElement('div', { className: 'pr-status' }, '从左侧选择一篇论文开始阅读')
        : loading
          ? React.createElement('div', { className: 'pr-status' }, '正在加载 PDF…')
          : error !== null
            ? React.createElement('div', { className: 'pr-status pr-error' }, error)
            : React.createElement(
                'div',
                { style: { position: 'relative', height: layout.total } },
                range[0] >= 0 && range[1] >= range[0]
                  ? Array.from({ length: range[1] - range[0] + 1 }, (_, offset) => {
                      const index = range[0] + offset
                      const item = layout.items[index]
                      return React.createElement(Page, {
                        key: index,
                        doc,
                        number: index + 1,
                        scale,
                        top: item.top,
                        left: item.left,
                        width: item.width,
                        height: item.height,
                        highlight:
                          focus !== null && focus !== undefined && focus.page === index + 1
                            ? focus.text
                            : '',
                      })
                    })
                  : null,
              ),
    ),
  )

  return center
}
