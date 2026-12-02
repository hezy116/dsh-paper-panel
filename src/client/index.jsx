/**
 * dsh-paper-panel — browser half (source).
 *
 * Built by `build.mjs` into `client.js`, a module-loader artifact whose factory
 * returns this package's Client plugin. Milestone 0: the left-sidebar entry,
 * the three-column panel, the library list, and a pdf.js viewer with a real
 * text layer (so selections are available to later chat and note features).
 */
import React from 'react'
import pdfjsDefault from 'pdfjs-dist/legacy/build/pdf.js'
import workerModule from '../generated/pdf-worker.js'
import { renderMarkdown, katexCss } from './markdown.js'
import { ContinuousViewer } from './viewer.jsx'

const pdfjsLib = pdfjsDefault?.default ?? pdfjsDefault
const WORKER_SOURCE = typeof workerModule === 'string' ? workerModule : String(workerModule)
const WORKER_URL = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' }))
pdfjsLib.GlobalWorkerOptions.workerSrc = WORKER_URL

const TRANSPORTS = ['/api/paper-reader', '/paper-reader']
const h = React.createElement
let transportPromise

function isZh() {
  try {
    return String(navigator.language || '').toLowerCase().startsWith('zh')
  } catch {
    return true
  }
}

function t(zh, en) {
  return isZh() ? zh : en
}

async function resolveTransport() {
  if (transportPromise === undefined) {
    transportPromise = (async () => {
      const attempts = []
      for (const base of TRANSPORTS) {
        const url = base + '/ping'
        try {
          const response = await fetch(url, { credentials: 'same-origin' })
          attempts.push(`${url} → ${response.status}`)
          if (!response.ok) continue
          const type = response.headers.get('content-type') ?? ''
          if (!type.includes('application/json')) {
            attempts.push(`${url} → not json`)
            continue
          }
          const body = await response.json().catch(() => null)
          if (body !== null && body.ok === true) return base
          attempts.push(`${url} → bad body`)
        } catch (reason) {
          attempts.push(`${url} → ${String(reason?.message ?? reason)}`)
        }
      }
      throw new Error(
        t('无法连接论文库服务（', 'The paper library service is not reachable (') +
          attempts.join(t('；', '; ')) +
          t('）', ')'),
      )
    })()
    // A failed probe must not be cached: the Host may still be starting up, and
    // the panel offers a retry instead of staying dead until a page reload.
    transportPromise.catch(() => {
      transportPromise = undefined
    })
  }
  return transportPromise
}

function formatSize(bytes) {
  if (!Number.isFinite(bytes)) return ''
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function PanelIcon({ size = 16, active = false }) {
  const stroke = active ? 'var(--dsw-alias-brand-primary)' : 'currentColor'
  return h(
    'svg',
    {
      width: size,
      height: size,
      viewBox: '0 0 32 32',
      fill: 'none',
      'aria-hidden': true,
      style: { display: 'block' },
    },
    h('path', { d: 'M8 4.5h11.2L25.5 11v16.5H8z', stroke, strokeWidth: 2, strokeLinejoin: 'round' }),
    h('path', { d: 'M19 4.8V11.2h6.2', stroke, strokeWidth: 2, strokeLinejoin: 'round' }),
    h('path', { d: 'M12 16h9M12 20h9M12 24h6', stroke, strokeWidth: 1.8, strokeLinecap: 'round' }),
  )
}

const CSS = `
.pr-root{display:flex;height:100%;min-height:0;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:13px;overflow:hidden}
.pr-left{width:248px;flex:none;display:flex;flex-direction:column;min-height:0;border-right:1px solid var(--dsw-alias-border-l1);background:var(--dsw-specific-sidebar-fill)}
.pr-icon{display:block;flex:none}
.pr-foot{flex:none;display:flex;gap:4px;padding:6px;border-top:1px solid var(--dsw-alias-border-l1)}
.pr-foot-btn{flex:1;min-width:0;display:inline-flex;align-items:center;justify-content:center;gap:5px;border:1px solid transparent;border-radius:7px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:11.5px;line-height:1;padding:7px 4px;cursor:pointer;white-space:nowrap}
.pr-foot-btn:hover{background:var(--dsw-alias-bg-layer-1);border-color:var(--dsw-alias-border-l1)}
.pr-foot-btn:active{background:var(--dsw-alias-bg-layer-2)}
.pr-foot-btn span{overflow:hidden;text-overflow:ellipsis}
.pr-right{width:320px;flex:none;display:flex;flex-direction:column;min-height:0;border-left:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}
.pr-center{flex:1;min-width:0;display:flex;flex-direction:column;min-height:0}
.pr-head{display:flex;align-items:center;gap:8px;height:40px;padding:0 12px;flex:none;border-bottom:1px solid var(--dsw-alias-border-l1)}
.pr-head-title{font-weight:600;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pr-grow{flex:1;min-width:0}
.pr-iconbtn{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;font-size:14px;line-height:1}
.pr-iconbtn:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.pr-iconbtn:disabled{opacity:.4;cursor:default}
.pr-path{padding:6px 12px 8px;font-size:11px;line-height:1.4;color:var(--dsw-alias-label-secondary);word-break:break-all;border-bottom:1px solid var(--dsw-alias-border-l1)}
.pr-list{flex:1;min-height:0;overflow:auto;padding:6px}
.pr-group{font-size:13px;font-weight:600;color:var(--dsw-alias-label-secondary);padding:10px 6px 5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pr-item{display:block;width:100%;text-align:left;border:0;background:transparent;color:inherit;border-radius:6px;padding:7px 8px;cursor:pointer;font-size:12.5px;line-height:1.35}
.pr-item:hover{background:var(--dsw-alias-bg-layer-2)}
.pr-item.on{background:var(--dsw-alias-bg-layer-2);box-shadow:inset 2px 0 0 var(--dsw-alias-brand-primary)}
.pr-item-name{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pr-item-meta{display:block;margin-top:2px;font-size:11px;color:var(--dsw-alias-label-secondary)}
.pr-item{position:relative;padding-right:52px;box-sizing:border-box}
.pr-item-actions{position:absolute;right:2px;top:50%;transform:translateY(-50%);display:flex;gap:1px;opacity:0}
.pr-item:hover .pr-item-actions{opacity:1}
.pr-item-actions .pr-iconbtn{width:22px;height:22px;font-size:11px}
.pr-trash-item{display:flex;align-items:center;gap:8px;border-bottom:1px solid var(--dsw-alias-border-l1);padding:6px 0}
.pr-trash-text{flex:1;min-width:0}
.pr-group{display:flex;align-items:center;gap:4px}
.pr-group-edit{opacity:0;width:22px;height:22px;font-size:11px}
.pr-group:hover .pr-group-edit{opacity:1}
.pr-group-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pr-group-count{font-variant-numeric:tabular-nums;opacity:.7;font-size:12px}
.pr-group .pr-icon{flex:none}
.pr-group .pr-iconbtn{margin-left:2px}
.pr-group-drop{outline:1px dashed var(--dsw-alias-brand-primary);outline-offset:1px;border-radius:6px;background:var(--dsw-alias-bg-layer-2)}
.pr-folder-empty{font-size:12px;color:var(--dsw-alias-label-secondary);opacity:.75;padding:2px 8px 6px 20px}
.pr-item.dragging{opacity:.45}
.pr-path.link{cursor:pointer}
.pr-path-label{display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:bottom}
.pr-choice{display:flex;flex-direction:column;align-items:flex-start;gap:1px;width:100%;text-align:left;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:transparent;color:inherit;font:inherit;font-size:12px;padding:6px 8px;cursor:pointer}
.pr-choice:hover{background:var(--dsw-alias-bg-layer-2)}
.pr-choice.on{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-2);font-weight:600}
.pr-choice-hint{font-size:10.5px;color:var(--dsw-alias-label-secondary);font-weight:400}
.pr-note-head{display:flex;align-items:center;gap:4px;margin-bottom:4px}
.pr-note-toggle{border:0;background:transparent;color:var(--dsw-alias-brand-primary);font:inherit;font-size:11px;padding:2px 4px;margin-top:2px;cursor:pointer;border-radius:4px}
.pr-note-toggle:hover{background:var(--dsw-alias-bg-layer-2)}
.pr-note-toggle.right{display:block;margin-left:auto}
.pr-note-editor{border:1px solid var(--dsw-alias-border-l1);border-radius:6px;padding:6px;display:flex;flex-direction:column;gap:6px;background:var(--dsw-alias-bg-layer-2)}
.pr-note-editor textarea{width:100%;min-height:90px;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l1);border-radius:5px;background:var(--dsw-alias-bg-base);color:inherit;font:inherit;font-size:12px;line-height:1.6;padding:6px;resize:vertical}
.pr-dialog-note{font-size:11px;line-height:1.6;color:var(--dsw-alias-label-secondary)}
.pr-dialog-error{font-size:11px;color:var(--dsw-alias-danger-primary, #d14343);line-height:1.5}
.pr-dialog-list{display:flex;flex-direction:column;gap:4px;max-height:280px;overflow:auto}
.pr-overlay{position:fixed;inset:0;background:rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;z-index:40}
.pr-modal{width:min(460px,92vw);max-height:86vh;overflow:auto;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:14px;display:flex;flex-direction:column;gap:10px;box-shadow:0 18px 48px rgba(0,0,0,.28)}
.pr-modal-title{font-size:14px;font-weight:600}
.pr-modal-body{display:flex;flex-direction:column;gap:10px}
.pr-modal-actions{display:flex;align-items:center;gap:8px}
.pr-field{display:flex;flex-direction:column;gap:4px}
.pr-field-label{font-size:12px;font-weight:600}
.pr-field-hint{font-size:11px;color:var(--dsw-alias-label-secondary)}
.pr-textLayer .pr-mark{background:rgba(250,204,21,.42);border-radius:2px}
.pr-quote.clickable{cursor:pointer}
.pr-empty{padding:18px 12px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.6}
.pr-center-head{display:flex;align-items:center;gap:8px;height:40px;padding:0 12px;flex:none;border-bottom:1px solid var(--dsw-alias-border-l1)}
.pr-doc-title{font-size:12.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:52%}
.pr-pageinfo{font-size:12px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.pr-pagejump{display:inline-flex;align-items:center;gap:3px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.pr-pageinput{width:40px;height:22px;border:1px solid var(--dsw-alias-border-l1);border-radius:5px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;text-align:center;padding:0 2px}
.pr-pageinput:focus{outline:none;border-color:var(--dsw-alias-label-secondary)}
.pr-msg-tools{display:flex;gap:6px;margin-top:4px;opacity:0;transition:opacity .15s}
.pr-msg:hover .pr-msg-tools,.pr-msg-tools:focus-within{opacity:1}
.pr-msg.user .pr-msg-tools{justify-content:flex-end}
.pr-msg-text{white-space:pre-wrap}
.pr-export{position:relative;display:inline-flex}
.pr-menu{position:absolute;top:100%;right:0;z-index:30;min-width:132px;padding:4px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);box-shadow:0 8px 24px rgba(0,0,0,.18)}
.pr-menu-item{display:block;width:100%;text-align:left;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;padding:6px 8px;cursor:pointer}
.pr-menu-item:hover{background:var(--dsw-alias-bg-layer-2)}
.pr-divider{border-top:1px solid var(--dsw-alias-border-l1);margin:10px 0 2px}
.pr-seg{display:inline-flex;align-items:center;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;overflow:hidden;flex:none}
.pr-blocked{max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary);opacity:.85;cursor:help}
.pr-seg-btn{border:0;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11.5px;padding:3px 9px;cursor:pointer}
.pr-seg-btn.on{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-weight:600}
.pr-trans{display:inline-flex;align-items:center;gap:6px;font-size:11.5px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;flex:none}
.pr-trans-btn{border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:11.5px;padding:3px 10px;cursor:pointer;flex:none}
.pr-trans-btn:hover{background:var(--dsw-alias-bg-layer-2)}
.pr-viewer{flex:1;min-height:0;overflow:auto;background:var(--dsw-alias-bg-layer-2);padding:0;position:relative}
.pr-page{position:relative;background:#fff;box-shadow:0 2px 14px rgba(0,0,0,.18);flex:none}
.pr-page canvas{display:block}
.pr-textLayer{position:absolute;left:0;top:0;overflow:hidden;line-height:1;text-size-adjust:none;forced-color-adjust:none;transform-origin:0 0;z-index:2}
.pr-textLayer span,.pr-textLayer br{color:transparent;position:absolute;white-space:pre;cursor:text;transform-origin:0% 0%}
.pr-textLayer ::selection{background:rgba(37,99,235,.32)}
.pr-status{display:flex;align-items:center;justify-content:center;height:100%;color:var(--dsw-alias-label-secondary);font-size:12.5px;line-height:1.6;text-align:center;padding:24px}
.pr-tabs{display:flex;gap:2px;padding:6px 8px;flex:none;border-bottom:1px solid var(--dsw-alias-border-l1)}
.pr-tab{border:0;background:transparent;color:var(--dsw-alias-label-secondary);font-size:12.5px;padding:5px 10px;border-radius:6px;cursor:pointer}
.pr-tab.on{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-weight:600}
.pr-right-body{flex:1;min-height:0;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:10px}
.pr-card{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:10px;background:var(--dsw-alias-bg-base);font-size:12px;line-height:1.6}
.pr-card-title{font-weight:600;margin-bottom:6px;font-size:12px}
.pr-card-head{display:flex;align-items:center;gap:4px;margin-bottom:4px}
.pr-card-head .pr-card-title{margin-bottom:0}
.pr-mini{border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;line-height:1.5;padding:2px 5px;cursor:pointer;flex:none}
.pr-mini:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.pr-note-wrap{position:relative;margin-top:6px}
.pr-note-md{overflow-wrap:anywhere}
.pr-note-md>*:first-child{margin-top:0}
.pr-note-md>*:last-child{margin-bottom:0}
.pr-note-fade{position:absolute;left:0;right:0;bottom:18px;height:26px;pointer-events:none;background:linear-gradient(to bottom,rgba(0,0,0,0),var(--dsw-alias-bg-base))}
.pr-note-hint{color:var(--dsw-alias-label-secondary);font-size:11px;line-height:1.5;margin-top:4px}
.pr-note-group{display:flex;flex-direction:column;gap:8px}
.pr-note-group-head{display:flex;align-items:center;gap:6px;font-size:11px;color:var(--dsw-alias-label-secondary);border-bottom:1px solid var(--dsw-alias-border-l1);padding-bottom:3px}
.pr-note-count{font-variant-numeric:tabular-nums;border-radius:9px;padding:0 6px;background:var(--dsw-alias-bg-layer-2);font-size:10.5px;line-height:16px}
.pr-drop{box-shadow:inset 0 0 0 2px var(--dsw-alias-brand-primary)}
.pr-warn{font-size:11px;color:var(--dsw-alias-state-warn-primary);cursor:help;flex:none}
.pr-hits{flex:none;max-height:46%;overflow:auto;display:flex;flex-direction:column;gap:4px;padding:6px 8px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.pr-hits-head{display:flex;align-items:center;gap:6px;font-size:11px;color:var(--dsw-alias-label-secondary)}
.pr-hit{display:block;width:100%;text-align:left;border:1px solid transparent;border-radius:6px;background:transparent;color:inherit;font:inherit;padding:5px 6px;cursor:pointer}
.pr-hit:hover{border-color:var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2)}
.pr-hit-title{font-size:11.5px;color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pr-hit-snippet{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.pr-note-preview{border:1px dashed var(--dsw-alias-border-l1);border-radius:6px;padding:6px 8px;margin-top:6px;background:var(--dsw-alias-bg-layer-2)}
.pr-note-preview-label{color:var(--dsw-alias-label-secondary);font-size:10.5px;margin-bottom:2px}
.pr-quote{color:var(--dsw-alias-label-secondary);display:-webkit-box;-webkit-line-clamp:6;-webkit-box-orient:vertical;overflow:hidden;white-space:pre-wrap}
.pr-muted{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.6}
.pr-error{color:var(--dsw-alias-state-error-primary)}
.pr-chat{display:flex;flex-direction:column;gap:8px;flex:1;min-height:0}
.pr-msgs{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:8px;padding-right:2px}
.pr-msg{padding:8px 10px;border-radius:8px;font-size:12.5px;line-height:1.65;word-break:break-word}
.pr-msg.user{background:var(--dsw-alias-bg-layer-2);align-self:flex-end;max-width:92%;white-space:pre-wrap}
.pr-msg.assistant{background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);white-space:normal}
.pr-think{border:1px solid var(--dsw-alias-border-l1);border-radius:7px;background:var(--dsw-alias-bg-layer-2);margin-bottom:8px;overflow:hidden}
.pr-think-head{display:flex;align-items:center;gap:6px;width:100%;box-sizing:border-box;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11.5px;padding:6px 8px;cursor:pointer;text-align:left}
.pr-think-head:hover{color:var(--dsw-alias-label-primary)}
.pr-think-meta{font-variant-numeric:tabular-nums}
.pr-think-body{max-height:220px;overflow:auto;padding:6px 8px 8px;font-size:11.5px;line-height:1.65;color:var(--dsw-alias-label-secondary);white-space:pre-wrap;word-break:break-word;border-top:1px dashed var(--dsw-alias-border-l1)}
.pr-dot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-brand-primary);flex:none;display:inline-block;opacity:.5}
.pr-dot.live{animation:pr-pulse 1.15s ease-in-out infinite}
@keyframes pr-pulse{0%,100%{opacity:.25;transform:scale(.8)}50%{opacity:1;transform:scale(1)}}
.pr-caret{margin-left:auto;font-size:10px;opacity:.75}
.pr-caret-live{display:inline-block;width:6px;height:12px;margin-left:2px;vertical-align:-1px;background:var(--dsw-alias-brand-primary);animation:pr-blink 1s steps(1) infinite}
@keyframes pr-blink{0%,49%{opacity:1}50%,100%{opacity:0}}
.pr-phase{display:flex;align-items:center;gap:6px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.6}
.pr-meta{margin-top:6px;padding-top:5px;border-top:1px dashed var(--dsw-alias-border-l1);font-size:10.5px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.pr-send.ghost{background:transparent;border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-primary)}
.pr-composer{border-top:1px solid var(--dsw-alias-border-l1);padding-top:8px;display:flex;flex-direction:column;gap:6px}
.pr-input{width:100%;box-sizing:border-box;resize:none;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-base);color:inherit;font:inherit;font-size:12.5px;padding:8px;min-height:54px;max-height:140px}
.pr-input:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}
.pr-row{display:flex;gap:6px;align-items:center}
.pr-send{border:0;border-radius:6px;background:var(--dsw-alias-brand-primary);color:#fff;font-size:12px;padding:5px 12px;cursor:pointer}
.pr-send:disabled{opacity:.5;cursor:default}
.pr-chip{display:inline-flex;max-width:100%;align-items:center;gap:6px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;padding:3px 8px;font-size:11px;color:var(--dsw-alias-label-secondary);overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.pr-page-error{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:var(--dsw-alias-state-error-primary);font-size:11px;padding:12px;text-align:center}
.pr-md{font-size:12.5px;line-height:1.7}
.pr-md p{margin:0 0 7px}
.pr-md p:last-child{margin-bottom:0}
.pr-md ul,.pr-md ol{margin:2px 0 8px 18px;padding:0}
.pr-md li{margin:2px 0}
.pr-md h1,.pr-md h2,.pr-md h3,.pr-md h4{font-size:13px;margin:10px 0 6px}
.pr-md code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11.5px;background:var(--dsw-alias-bg-layer-2);padding:1px 4px;border-radius:4px}
.pr-md pre{background:var(--dsw-alias-bg-layer-2);padding:8px;border-radius:6px;overflow:auto;margin:0 0 8px}
.pr-md pre code{background:none;padding:0}
.pr-md blockquote{margin:0 0 8px;padding-left:8px;border-left:2px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary)}
.pr-md a{color:var(--dsw-alias-brand-primary)}
.pr-md table{border-collapse:collapse;margin:0 0 8px}
.pr-md th,.pr-md td{border:1px solid var(--dsw-alias-border-l1);padding:3px 6px}
.pr-md .katex-display{margin:8px 0;overflow-x:auto;overflow-y:hidden}
.pr-md .katex{font-size:1.05em}
.pr-split{width:5px;flex:none;cursor:col-resize;background:transparent;position:relative;z-index:3}
.pr-split:hover{background:var(--dsw-alias-border-l1)}
.pr-rail{width:26px;flex:none;border:0;border-right:1px solid var(--dsw-alias-border-l1);background:var(--dsw-specific-sidebar-fill);color:var(--dsw-alias-label-secondary);cursor:pointer;font-size:13px;padding:0}
.pr-rail.right{border-right:0;border-left:1px solid var(--dsw-alias-border-l1)}
.pr-rail:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.pr-import{display:flex;gap:4px;padding:6px 8px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.pr-import-input{flex:1;min-width:0;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:var(--dsw-alias-bg-base);color:inherit;font:inherit;font-size:11.5px;padding:4px 6px}
.pr-import-input:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}
.pr-menu-wrap{position:relative;display:flex;min-width:0;flex:none}
.pr-model-btn{display:inline-flex;align-items:center;gap:4px;max-width:168px;min-width:0;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;padding:2px 6px;cursor:pointer}
.pr-model-btn:hover,.pr-model-btn.on{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
.pr-model-btn span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pr-menu{position:absolute;right:0;top:calc(100% + 6px);z-index:40;min-width:236px;max-height:60vh;overflow:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-base);box-shadow:0 10px 28px rgba(0,0,0,.2);padding:4px}
.pr-menu-title{font-size:10.5px;color:var(--dsw-alias-label-secondary);padding:4px 8px}
.pr-menu-item{display:block;width:100%;text-align:left;border:0;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:1.4;padding:6px 8px;border-radius:6px;cursor:pointer}
.pr-menu-item:hover{background:var(--dsw-alias-bg-layer-2)}
.pr-menu-item.on{background:var(--dsw-alias-bg-layer-2);font-weight:600}
.pr-menu-sub{display:block;font-size:10.5px;color:var(--dsw-alias-label-secondary);font-weight:400}
.pr-menu-sep{height:1px;background:var(--dsw-alias-border-l1);margin:4px 2px}
.pr-backdrop{position:fixed;inset:0;z-index:39}
.pr-field-row{display:flex;gap:6px;align-items:center}
.pr-profile-row{display:flex;gap:6px;align-items:center;padding:5px 0;border-bottom:1px dashed var(--dsw-alias-border-l1)}
.pr-profile-row:last-child{border-bottom:0}
.pr-profile-main{min-width:0;flex:1}
.pr-profile-name{font-size:12px;color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pr-profile-sub{font-size:10.5px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pr-import-btn{border:0;border-radius:6px;background:var(--dsw-alias-brand-primary);color:#fff;font-size:11.5px;padding:4px 10px;cursor:pointer}
.pr-import-btn:disabled{opacity:.5;cursor:default}
.pr-import-error{padding:6px 10px;color:var(--dsw-alias-state-error-primary);font-size:11px;line-height:1.5}
`

function useTransport() {
  const [base, setBase] = React.useState(null)
  const [error, setError] = React.useState(null)
  const [attempt, setAttempt] = React.useState(0)
  React.useEffect(() => {
    let alive = true
    let timer = null
    setError(null)
    resolveTransport()
      .then((value) => {
        if (alive) setBase(value)
      })
      .catch((reason) => {
        if (!alive) return
        // The Host may still be booting; retry twice before giving up, then show
        // the failing HTTP statuses with a manual reconnect button.
        if (attempt < 2) {
          timer = window.setTimeout(() => setAttempt((value) => value + 1), 1500 * (attempt + 1))
          return
        }
        setError(String(reason?.message ?? reason))
      })
    return () => {
      alive = false
      if (timer !== null) window.clearTimeout(timer)
    }
  }, [attempt])
  return { base, error, retry: () => setAttempt((value) => value + 1) }
}

function useLibrary(base) {
  const [state, setState] = React.useState({
    loading: true,
    papers: [],
    folders: [],
    libraryDir: '',
    libraryLabel: '',
    onboarded: false,
    error: null,
  })
  const [nonce, setNonce] = React.useState(0)
  React.useEffect(() => {
    if (base === null) return undefined
    let alive = true
    setState((prev) => ({ ...prev, loading: true, error: null }))
    fetch(base + '/library', { credentials: 'same-origin' })
      .then(async (response) => {
        const body = await response.json().catch(() => null)
        if (!response.ok || body === null || body.ok !== true) {
          throw new Error(body?.error ?? `HTTP ${response.status}`)
        }
        if (!alive) return
        setState({
          loading: false,
          papers: body.papers ?? [],
          folders: Array.isArray(body.folders) ? body.folders : [],
          libraryDir: body.libraryDir ?? '',
          libraryLabel: body.libraryLabel ?? body.libraryDir ?? '',
          defaultDir: body.defaultDir ?? '',
          librarySource: body.librarySource ?? '',
          onboarded: body.onboarded === true,
          error: null,
        })
      })
      .catch((reason) => {
        if (alive) setState((prev) => ({ ...prev, loading: false, error: String(reason?.message ?? reason) }))
      })
    return () => {
      alive = false
    }
  }, [base, nonce])
  return { ...state, refresh: () => setNonce((n) => n + 1) }
}

/**
 * Translation state for one paper: `none | running | ready | error`, plus
 * whether the paper can be translated at all.
 *
 * There is no text-reflow fallback: the button only appears once the Host has
 * confirmed that the LaTeX source exists and that `xelatex` with `ctex` can
 * compile it. Otherwise the reason is shown instead of the button.
 */
function useTranslation(base, paper) {
  const key = paper === null ? null : paper.id
  const [state, setState] = React.useState({ status: 'none' })
  const [capability, setCapability] = React.useState({ status: 'checking' })

  const load = React.useCallback(async () => {
    if (base === null || key === null) {
      setState({ status: 'none' })
      return
    }
    try {
      const response = await fetch(`${base}/translation?path=${encodeURIComponent(key)}`, {
        credentials: 'same-origin',
      })
      const body = await response.json()
      if (body?.ok === true) setState(body)
      else setState({ status: 'error', error: body?.error ?? `HTTP ${response.status}` })
    } catch (reason) {
      setState({ status: 'error', error: String(reason?.message ?? reason) })
    }
  }, [base, key])

  const check = React.useCallback(async () => {
    if (base === null || key === null) {
      setCapability({ status: 'none' })
      return
    }
    setCapability((previous) => ({ ...previous, status: previous.status === 'ready' ? 'ready' : 'checking' }))
    try {
      const response = await fetch(`${base}/capability?path=${encodeURIComponent(key)}`, {
        credentials: 'same-origin',
      })
      const body = await response.json()
      if (body?.ok === true) setCapability(body)
      else
        setCapability({
          status: 'blocked',
          code: 'http',
          reason: body?.error ?? `无法检查能否翻译（HTTP ${response.status}）`,
          retryable: true,
        })
    } catch (reason) {
      setCapability({ status: 'blocked', code: 'network', reason: String(reason?.message ?? reason), retryable: true })
    }
  }, [base, key])

  React.useEffect(() => {
    setState({ status: 'none' })
    check()
    load()
  }, [check, load])

  // The trial compile runs in the background; poll until it settles so the
  // button appears as soon as the exact source proved compilable.
  const probing = capability.status === 'probing'
  React.useEffect(() => {
    if (!probing) return undefined
    const timer = window.setInterval(check, 2500)
    return () => window.clearInterval(timer)
  }, [probing, check])

  const running = state.status === 'running'
  React.useEffect(() => {
    if (!running) return undefined
    const timer = window.setInterval(load, 1500)
    return () => window.clearInterval(timer)
  }, [running, load])

  // A finished (or failed) job changes what can be offered next.
  React.useEffect(() => {
    if (state.status === 'ready' || state.status === 'error') check()
  }, [state.status, check])

  const start = React.useCallback(
    async (force = false, fresh = false) => {
      if (base === null || key === null) return
      setState((previous) => ({ ...previous, status: 'running', phase: 'source', completed: 0, total: 0 }))
      try {
        const response = await fetch(
          `${base}/translate?path=${encodeURIComponent(key)}${force ? '&force=1' : ''}${fresh ? '&fresh=1' : ''}`,
          { credentials: 'same-origin' },
        )
        const body = await response.json()
        if (body?.ok === true) {
          setState(body)
          return
        }
        // The Host explains refusals (blocked capability) in `error`; show that
        // instead of a bare HTTP status.
        setState({ status: 'error', error: body?.error ?? `HTTP ${response.status}`, code: body?.code ?? 'http' })
      } catch (reason) {
        setState({ status: 'error', error: String(reason?.message ?? reason), code: 'network' })
      }
    },
    [base, key],
  )

  const cancel = React.useCallback(async () => {
    if (base === null || key === null) return
    await fetch(`${base}/translation/cancel?path=${encodeURIComponent(key)}`, {
      credentials: 'same-origin',
    }).catch(() => {})
    load()
  }, [base, key, load])

  return { state, capability, start, cancel, reload: load, recheck: check }
}

function PdfViewer({ base, paper, onSelection }) {
  const containerRef = React.useRef(null)
  const canvasRef = React.useRef(null)
  const layerRef = React.useRef(null)
  const renderTaskRef = React.useRef(null)
  const [doc, setDoc] = React.useState(null)
  const [pageNumber, setPageNumber] = React.useState(1)
  const [numPages, setNumPages] = React.useState(0)
  const [width, setWidth] = React.useState(0)
  const [error, setError] = React.useState(null)
  const [loading, setLoading] = React.useState(false)
  const [zoom, setZoom] = React.useState(null)
  const scaleRef = React.useRef(1)

  React.useEffect(() => {
    if (base === null || paper === null) return undefined
    let alive = true
    let loaded = null
    setLoading(true)
    setError(null)
    setDoc(null)
    setNumPages(0)
    setPageNumber(1)
    setZoom(null)
    ;(async () => {
      const response = await fetch(`${base}/file?path=${encodeURIComponent(paper.id)}`, {
        credentials: 'same-origin',
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const bytes = new Uint8Array(await response.arrayBuffer())
      loaded = await pdfjsLib.getDocument({ data: bytes }).promise
      if (!alive) {
        loaded.destroy()
        return
      }
      setDoc(loaded)
      setNumPages(loaded.numPages)
      setLoading(false)
    })().catch((reason) => {
      if (!alive) return
      setLoading(false)
      setError(String(reason?.message ?? reason))
    })
    return () => {
      alive = false
      if (loaded !== null) loaded.destroy()
      setDoc(null)
    }
  }, [base, paper])

  React.useEffect(() => {
    const element = containerRef.current
    if (element === null) return undefined
    const measure = () => setWidth(element.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [paper])

  React.useEffect(() => {
    if (doc === null || width <= 0) return undefined
    let cancelled = false
    const render = async () => {
      const previous = renderTaskRef.current
      if (previous !== null) {
        previous.cancel()
        try {
          await previous.promise
        } catch {
          // cancelled renders reject; the next render owns the canvas now
        }
        renderTaskRef.current = null
      }
      const page = await doc.getPage(Math.min(Math.max(1, pageNumber), doc.numPages))
      if (cancelled) return
      const natural = page.getViewport({ scale: 1 })
      const available = Math.max(240, width - 34)
      const fitScale = available / natural.width
      const scale = zoom === null ? fitScale : Math.min(4, Math.max(0.25, zoom))
      scaleRef.current = scale
      const viewport = page.getViewport({ scale })
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const canvas = canvasRef.current
      const layer = layerRef.current
      if (canvas === null || layer === null) return
      canvas.width = Math.floor(viewport.width * dpr)
      canvas.height = Math.floor(viewport.height * dpr)
      canvas.style.width = `${viewport.width}px`
      canvas.style.height = `${viewport.height}px`
      const context = canvas.getContext('2d')
      const task = page.render({ canvasContext: context, viewport, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined })
      renderTaskRef.current = task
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
      await pdfjsLib.renderTextLayer({
        textContentSource: textContent,
        container: layer,
        viewport,
        textDivs: [],
      }).promise
    }
    render().catch((reason) => {
      if (!cancelled) setError(String(reason?.message ?? reason))
    })
    return () => {
      cancelled = true
      const task = renderTaskRef.current
      if (task !== null) {
        task.cancel()
        renderTaskRef.current = null
      }
    }
  }, [doc, pageNumber, width, zoom])

  const onMouseUp = () => {
    const selection = window.getSelection()
    const text = selection === null ? '' : selection.toString().trim()
    if (text.length > 0) onSelection(text)
  }

  return h(
    'div',
    { style: { display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 } },
    h(
      'div',
      { className: 'pr-center-head' },
      h('div', { className: 'pr-doc-title', title: paper?.id }, paper?.name ?? t('未选择论文', 'No paper selected')),
      h('div', { className: 'pr-grow' }),
      h(
        'button',
        { className: 'pr-iconbtn', title: t('缩小', 'Zoom out'), disabled: doc === null, onClick: () => setZoom(Math.max(0.25, scaleRef.current / 1.15)) },
        '−',
      ),
      h(
        'button',
        { className: 'pr-iconbtn', title: t('放大', 'Zoom in'), disabled: doc === null, onClick: () => setZoom(Math.min(4, scaleRef.current * 1.15)) },
        '+',
      ),
      h(
        'button',
        { className: 'pr-iconbtn', title: t('适宽', 'Fit width'), disabled: doc === null || zoom === null, onClick: () => setZoom(null) },
        '↔',
      ),
      h(
        'span',
        { className: 'pr-pageinfo', style: { minWidth: 42, textAlign: 'right' } },
        doc === null ? '' : zoom === null ? t('适宽', 'Fit') : `${Math.round(zoom * 100)}%`,
      ),
      h(
        'span',
        { className: 'pr-pageinfo' },
        doc === null ? '' : `${pageNumber} / ${numPages}`,
      ),
      h(
        'button',
        {
          className: 'pr-iconbtn',
          title: t('上一页', 'Previous page'),
          disabled: doc === null || pageNumber <= 1,
          onClick: () => setPageNumber((n) => Math.max(1, n - 1)),
        },
        '‹',
      ),
      h(
        'button',
        {
          className: 'pr-iconbtn',
          title: t('下一页', 'Next page'),
          disabled: doc === null || pageNumber >= numPages,
          onClick: () => setPageNumber((n) => Math.min(numPages, n + 1)),
        },
        '›',
      ),
    ),
    h(
      'div',
      { className: 'pr-viewer', ref: containerRef, onMouseUp },
      paper === null
        ? h('div', { className: 'pr-status' }, t('从左侧选择一篇论文开始阅读', 'Pick a paper on the left to start reading'))
        : loading
          ? h('div', { className: 'pr-status' }, t('正在加载 PDF…', 'Loading PDF…'))
          : error !== null
            ? h('div', { className: 'pr-status pr-error' }, error)
            : h(
                'div',
                { className: 'pr-page' },
                h('canvas', { ref: canvasRef }),
                h('div', { className: 'pr-textLayer', ref: layerRef }),
              ),
    ),
  )
}

function TrashDialog({ base, onClose, onChanged }) {
  const [items, setItems] = React.useState(null)
  const [error, setError] = React.useState(null)

  const load = React.useCallback(async () => {
    if (base === null) return
    try {
      const response = await fetch(`${base}/trash`, { credentials: 'same-origin' })
      const body = await response.json().catch(() => null)
      if (body?.ok === true) setItems(Array.isArray(body.items) ? body.items : [])
      else setError(body?.error ?? `HTTP ${response.status}`)
    } catch (reason) {
      setError(String(reason?.message ?? reason))
    }
  }, [base])

  React.useEffect(() => {
    load()
  }, [load])

  const restore = async (id) => {
    try {
      const response = await fetch(`${base}/restore`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id }),
      })
      const body = await response.json().catch(() => null)
      if (body?.ok !== true) throw new Error(body?.error ?? `HTTP ${response.status}`)
      load()
      if (typeof onChanged === 'function') onChanged()
    } catch (reason) {
      setError(String(reason?.message ?? reason))
    }
  }

  return h(
    'div',
    { className: 'pr-overlay', onMouseDown: (event) => event.target === event.currentTarget && onClose() },
    h(
      'div',
      { className: 'pr-modal' },
      h('div', { className: 'pr-modal-title' }, t('回收站', 'Trash')),
      h(
        'div',
        { className: 'pr-modal-body' },
        error !== null ? h('div', { className: 'pr-error' }, error) : null,
        items === null
          ? h('div', { className: 'pr-muted' }, t('读取中…', 'Loading…'))
          : items.length === 0
            ? h('div', { className: 'pr-muted' }, t('回收站是空的。', 'The trash is empty.'))
            : items.map((item) =>
                h(
                  'div',
                  { key: item.id, className: 'pr-trash-item' },
                  h(
                    'div',
                    { className: 'pr-trash-text' },
                    h('div', { className: 'pr-item-name' }, item.original),
                    h(
                      'div',
                      { className: 'pr-muted' },
                      `${formatSize(item.size)} · ${new Date(item.deletedAt).toLocaleString()}`,
                    ),
                  ),
                  h('button', { className: 'pr-trans-btn', onClick: () => restore(item.id) }, t('恢复', 'Restore')),
                ),
              ),
      ),
      h('div', { className: 'pr-modal-actions' }, h('div', { className: 'pr-grow' }), h('button', { className: 'pr-trans-btn', onClick: onClose }, t('关闭', 'Close'))),
    ),
  )
}

/**
 * Dialogs the panel owns, instead of window.prompt/confirm.
 *
 * Electron does not implement `window.prompt` (a click would silently do
 * nothing), and the panel should look like the rest of the GUI anyway.
 */
function Modal({ title, children, onClose }) {
  return h(
    'div',
    { className: 'pr-overlay', onMouseDown: (event) => event.target === event.currentTarget && onClose() },
    h('div', { className: 'pr-modal' }, title === null ? null : h('div', { className: 'pr-modal-title' }, title), children),
  )
}

function TextDialog({ title, label, initial, placeholder, hint, confirmLabel, onClose, onSubmit }) {
  const [value, setValue] = React.useState(initial ?? '')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState(null)

  const submit = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await onSubmit(value.trim())
      onClose()
    } catch (reason) {
      setError(String(reason?.message ?? reason))
    } finally {
      setBusy(false)
    }
  }

  return h(
    Modal,
    { title, onClose },
    h(
      'div',
      { className: 'pr-modal-body' },
      label !== undefined && label !== null ? h('div', { className: 'pr-field-label' }, label) : null,
      h('input', {
        className: 'pr-import-input',
        value,
        placeholder: placeholder ?? '',
        autoFocus: true,
        disabled: busy,
        onChange: (event) => setValue(event.target.value),
        onKeyDown: (event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            submit()
          }
          if (event.key === 'Escape') onClose()
        },
      }),
      hint !== undefined && hint !== null ? h('div', { className: 'pr-dialog-note' }, hint) : null,
      error !== null ? h('div', { className: 'pr-dialog-error' }, error) : null,
    ),
    h(
      'div',
      { className: 'pr-modal-actions' },
      h('div', { className: 'pr-grow' }),
      h('button', { className: 'pr-trans-btn', onClick: onClose, disabled: busy }, t('取消', 'Cancel')),
      h('button', { className: 'pr-send', onClick: submit, disabled: busy }, busy ? '…' : (confirmLabel ?? t('确定', 'OK'))),
    ),
  )
}

function ConfirmDialog({ title, message, confirmLabel, danger, onClose, onConfirm }) {
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState(null)
  const submit = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await onConfirm()
      onClose()
    } catch (reason) {
      setError(String(reason?.message ?? reason))
    } finally {
      setBusy(false)
    }
  }
  return h(
    Modal,
    { title, onClose },
    h(
      'div',
      { className: 'pr-modal-body' },
      message !== undefined && message !== null ? h('div', { className: 'pr-dialog-note' }, message) : null,
      error !== null ? h('div', { className: 'pr-dialog-error' }, error) : null,
    ),
    h(
      'div',
      { className: 'pr-modal-actions' },
      h('div', { className: 'pr-grow' }),
      h('button', { className: 'pr-trans-btn', onClick: onClose, disabled: busy }, t('取消', 'Cancel')),
      h(
        'button',
        { className: danger === true ? 'pr-send ghost' : 'pr-send', onClick: submit, disabled: busy },
        busy ? '…' : (confirmLabel ?? t('确定', 'OK')),
      ),
    ),
  )
}

function MoveDialog({ paper, folders, onClose, onMove, onCreateAndMove }) {
  const current = paper.dir || ''
  const [name, setName] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState(null)

  const run = async (task) => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await task()
      onClose()
    } catch (reason) {
      setError(String(reason?.message ?? reason))
      setBusy(false)
    }
  }

  const options = [
    { path: '', label: t('论文库根目录（未分类）', 'Library root (unfiled)') },
    ...folders
      .filter((folder) => folder.path !== current)
      .map((folder) => ({
        path: folder.path,
        label: folder.displayName ?? folder.path,
        hint: t(`${folder.count ?? 0} 篇`, `${folder.count ?? 0} papers`),
      })),
  ]

  return h(
    Modal,
    { title: t('移动到文件夹', 'Move to folder'), onClose },
    h(
      'div',
      { className: 'pr-modal-body' },
      h('div', { className: 'pr-dialog-note' }, t(`当前：${paper.displayName ?? paper.name}`, `Paper: ${paper.displayName ?? paper.name}`)),
      h(
        'div',
        { className: 'pr-dialog-list' },
        options.map((option) =>
          h(
            'button',
            {
              key: option.path,
              className: `pr-choice${option.path === current ? ' on' : ''}`,
              disabled: busy,
              onClick: () => run(() => onMove(option.path)),
            },
            h('span', null, option.label),
            option.path === '' ? null : h('span', { className: 'pr-choice-hint' }, option.path),
          ),
        ),
      ),
      h('div', { className: 'pr-dialog-note' }, t('或者新建一个文件夹并移过去：', 'Or create a folder and move it there:')),
      h(
        'div',
        { className: 'pr-import' },
        h('input', {
          className: 'pr-import-input',
          value: name,
          placeholder: t('新文件夹名称', 'New folder name'),
          disabled: busy,
          onChange: (event) => setName(event.target.value),
          onKeyDown: (event) => {
            if (event.key === 'Enter' && name.trim() !== '') run(() => onCreateAndMove(name.trim()))
          },
        }),
        h(
          'button',
          {
            className: 'pr-import-btn',
            disabled: busy || name.trim() === '',
            onClick: () => run(() => onCreateAndMove(name.trim())),
          },
          t('新建并移动', 'Create & move'),
        ),
      ),
      error !== null ? h('div', { className: 'pr-dialog-error' }, error) : null,
    ),
    h(
      'div',
      { className: 'pr-modal-actions' },
      h('div', { className: 'pr-grow' }),
      h('button', { className: 'pr-trans-btn', onClick: onClose, disabled: busy }, t('取消', 'Cancel')),
    ),
  )
}

/** Inline stroke icons, so the panel needs no icon package. */
const ICONS = {
  gear: [
    'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z',
    'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6',
  ],
  trash: [
    'M3 6h18',
    'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6',
    'M10 11v6',
    'M14 11v6',
    'M9 6V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2',
  ],
  refresh: [
    'M23 4v6h-6',
    'M1 20v-6h6',
    'M3.51 9a9 9 0 0 1 14.85-3.36L23 10',
    'M20.49 15a9 9 0 0 1-14.85 3.36L1 14',
  ],
  chevronLeft: ['M15 18l-6-6 6-6'],
  chevronRight: ['M9 18l6-6-6-6'],
  chevronDown: ['M6 9l6 6 6-6'],
  pencil: ['M12 20h9', 'M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4z'],
  close: ['M18 6 6 18', 'M6 6l12 12'],
  folder: ['M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'],
  folderPlus: ['M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', 'M12 11v6', 'M9 14h6'],
  move: ['M4 12h14', 'M13 6l6 6-6 6'],
}

function Icon({ name, size = 16 }) {
  return h(
    'svg',
    {
      className: 'pr-icon',
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.8,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': 'true',
      focusable: 'false',
    },
    (ICONS[name] ?? []).map((d, index) => h('path', { key: index, d })),
  )
}

function LibraryPane({ base, library, selected, onSelect, onOpenHit, width, onCollapse, onOpenSettings }) {
  const [importValue, setImportValue] = React.useState('')
  const [importBusy, setImportBusy] = React.useState(false)
  const [importError, setImportError] = React.useState(null)
  const [uploadBusy, setUploadBusy] = React.useState(false)
  const [search, setSearch] = React.useState('')
  const [hits, setHits] = React.useState(null)
  const [hitsMeta, setHitsMeta] = React.useState(null)
  const [searching, setSearching] = React.useState(false)
  const [trashOpen, setTrashOpen] = React.useState(false)
  const [dragging, setDragging] = React.useState(false)
  const fileRef = React.useRef(null)

  /** Search the extracted text of every paper, not just the loaded names. */
  const runSearch = async () => {
    const value = search.trim()
    if (base === null || value.length < 2 || searching) return
    setSearching(true)
    setImportError(null)
    try {
      const response = await fetch(`${base}/search?q=${encodeURIComponent(value)}`, { credentials: 'same-origin' })
      const body = await response.json().catch(() => null)
      if (body?.ok !== true) throw new Error(body?.error ?? `HTTP ${response.status}`)
      setHits(Array.isArray(body.results) ? body.results : [])
      setHitsMeta({
        scanned: Number(body.scanned) || 0,
        total: Number(body.total) || 0,
        truncated: body.truncated === true,
        query: value,
      })
    } catch (reason) {
      setImportError(String(reason?.message ?? reason))
    } finally {
      setSearching(false)
    }
  }

  const clearSearch = () => {
    setSearch('')
    setHits(null)
    setHitsMeta(null)
  }

  /** A drag that carries files, not a text selection being moved around. */
  const acceptsFiles = (event) => {
    const types = event?.dataTransfer?.types
    return types !== undefined && types !== null && Array.from(types).includes('Files')
  }

  const onDrop = (event) => {
    if (!acceptsFiles(event)) return
    event.preventDefault()
    setDragging(false)
    const file = Array.from(event.dataTransfer?.files ?? []).find((item) => /\.pdf$/i.test(item.name ?? ''))
    if (file === undefined) {
      setImportError(t('只支持 PDF 文件', 'Only PDF files are supported'))
      return
    }
    setImportError(null)
    uploadFile(file)
  }

  /** One dialog at a time: rename, delete, new folder, move, delete folder. */
  const [dialog, setDialog] = React.useState(null)
  const [mutating, setMutating] = React.useState(false)

  const post = async (endpoint, payload) => {
    if (base === null) throw new Error(t('尚未连接', 'Not connected'))
    const response = await fetch(`${base}${endpoint}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const body = await response.json().catch(() => null)
    if (!response.ok || body?.ok !== true) throw new Error(body?.error ?? `HTTP ${response.status}`)
    return body
  }

  const remove = (paper) => setDialog({ type: 'delete', paper })

  const rename = (kind, target) => setDialog({ type: 'rename', kind, target })

  const submitRename = async (name) => {
    if (dialog?.type !== 'rename') return
    const { kind, target } = dialog
    await post('/rename', { kind, path: kind === 'folder' ? target.path : target.id, name })
    library.refresh()
  }

  const submitDelete = async () => {
    if (dialog?.type !== 'delete') return
    await post('/delete', { path: dialog.paper.id })
    if (selected?.id === dialog.paper.id) onSelect(null)
    library.refresh()
  }

  const submitFolder = async (name) => {
    await post('/folders', { name })
    library.refresh()
  }

  const submitDeleteFolder = async () => {
    if (dialog?.type !== 'delete-folder') return
    await post('/folders/delete', { path: dialog.folder.path })
    library.refresh()
  }

  /** Move a paper into `dir` ('' means the library root). */
  const movePaperTo = async (paper, dir) => {
    const result = await post('/move', { path: paper.id, dir })
    if (selected?.id === paper.id && typeof result.id === 'string' && result.id !== paper.id) {
      onSelect({ ...paper, id: result.id })
    }
    library.refresh()
    return result
  }

  const dragPaper = (paper) => (event) => {
    const transfer = event.dataTransfer
    if (transfer === null || transfer === undefined) return
    transfer.setData('application/x-paper-reader-paper', paper.id)
    transfer.effectAllowed = 'move'
  }

  const droppedPaper = (dir) => async (event) => {
    const id = event.dataTransfer?.getData('application/x-paper-reader-paper') ?? ''
    if (id === '') return
    event.preventDefault()
    event.stopPropagation()
    const paper = library.papers.find((item) => item.id === id)
    if (paper === undefined || (paper.dir || '') === dir) return
    setMutating(true)
    setImportError(null)
    try {
      await movePaperTo(paper, dir)
    } catch (reason) {
      setImportError(String(reason?.message ?? reason))
    } finally {
      setMutating(false)
    }
  }

  const uploadFile = async (file) => {
    if (file === undefined || file === null || base === null) return
    setUploadBusy(true)
    setImportError(null)
    try {
      const name = file.name.replace(/\.pdf$/i, '')
      const response = await fetch(`${base}/upload?name=${encodeURIComponent(name)}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/pdf' },
        body: file,
      })
      const body = await response.json().catch(() => null)
      if (!response.ok || body?.ok !== true) throw new Error(body?.error ?? `HTTP ${response.status}`)
      library.refresh()
    } catch (reason) {
      setImportError(String(reason?.message ?? reason))
    } finally {
      setUploadBusy(false)
      if (fileRef.current !== null) fileRef.current.value = ''
    }
  }

  const runImport = async () => {
    const value = importValue.trim()
    if (value === '' || importBusy || base === null) return
    setImportBusy(true)
    setImportError(null)
    try {
      const isArxiv = /^\d{4}\.\d{4,5}(v\d+)?$/i.test(value) || /arxiv\.org\//i.test(value)
      const query = isArxiv ? `arxiv=${encodeURIComponent(value)}` : `url=${encodeURIComponent(value)}`
      const response = await fetch(`${base}/import?${query}`, { credentials: 'same-origin' })
      const body = await response.json().catch(() => null)
      if (!response.ok || body?.ok !== true) throw new Error(body?.error ?? `HTTP ${response.status}`)
      setImportValue('')
      library.refresh()
    } catch (reason) {
      setImportError(String(reason?.message ?? reason))
    } finally {
      setImportBusy(false)
    }
  }

  const query = search.trim().toLowerCase()
  const groups = React.useMemo(() => {
    const folders = new Map((library.folders ?? []).map((folder) => [folder.path, folder]))
    const map = new Map()
    for (const paper of library.papers) {
      const haystack = `${paper.displayName ?? ''} ${paper.name} ${paper.id}`.toLowerCase()
      if (query !== '' && !haystack.includes(query)) continue
      const key = paper.dir || ''
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(paper)
    }
    // A folder exists even while empty, so it has to be listed on its own.
    const dirs = new Set([...map.keys(), ...folders.keys()])
    const order = (dir) => (dir === '' ? '\u0000' : dir)
    return [...dirs]
      .sort((a, b) => order(a).localeCompare(order(b)))
      .map((dir) => ({ dir, papers: map.get(dir) ?? [], folder: folders.get(dir) ?? null }))
  }, [library.papers, library.folders, query])

  return h(
    'aside',
    {
      className: `pr-left${dragging ? ' pr-drop' : ''}`,
      style: { width },
      onDragOver: (event) => {
        if (!acceptsFiles(event)) return
        event.preventDefault()
        setDragging(true)
      },
      onDragLeave: (event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return
        setDragging(false)
      },
      onDrop,
    },
    h(
      'div',
      { className: 'pr-head' },
      h('span', { className: 'pr-head-title' }, t('论文库', 'Library')),
      h('div', { className: 'pr-grow' }),
      h(
        'button',
        {
          className: 'pr-iconbtn',
          title: t('新建分类文件夹', 'New folder'),
          onClick: () => setDialog({ type: 'folder' }),
        },
        h(Icon, { name: 'folderPlus' }),
      ),
      h(
        'button',
        { className: 'pr-iconbtn', title: t('收起论文库', 'Collapse library'), onClick: onCollapse },
        h(Icon, { name: 'chevronLeft' }),
      ),
    ),
    h(
      'div',
      {
        className: 'pr-path link',
        title: `${library.libraryDir}\n${t('点击可在设置里更换论文库目录', 'Click to change the library folder in Settings')}`,
        role: 'button',
        tabIndex: 0,
        onClick: onOpenSettings,
        onKeyDown: (event) => {
          if (event.key === 'Enter' || event.key === ' ') onOpenSettings()
        },
      },
      h('span', { className: 'pr-path-label' }, library.libraryLabel || library.libraryDir || '…'),
      t(' · 设置', ' · Settings'),
    ),
    h(
      'div',
      { className: 'pr-import' },
      h('input', {
        className: 'pr-import-input',
        value: importValue,
        placeholder: t('arXiv 编号 / 论文链接', 'arXiv id or paper URL'),
        onChange: (event) => setImportValue(event.target.value),
        onKeyDown: (event) => {
          if (event.key === 'Enter') runImport()
        },
        disabled: importBusy,
      }),
      h(
        'button',
        { className: 'pr-import-btn', onClick: runImport, disabled: importBusy || importValue.trim() === '' },
        importBusy ? '…' : t('导入', 'Import'),
      ),
    ),
    importError !== null ? h('div', { className: 'pr-import-error' }, importError) : null,
    h(
      'div',
      { className: 'pr-import' },
      h('input', {
        ref: fileRef,
        type: 'file',
        accept: 'application/pdf,.pdf',
        style: { display: 'none' },
        onChange: (event) => uploadFile(event.target.files?.[0]),
      }),
      h(
        'button',
        {
          className: 'pr-import-btn',
          style: { flex: 1 },
          title: t('把本地 PDF 复制到论文库', 'Copy a local PDF into the library'),
          onClick: () => fileRef.current?.click(),
          disabled: uploadBusy,
        },
        uploadBusy ? t('上传中…', 'Uploading…') : t('上传本地 PDF', 'Upload a local PDF'),
      ),
    ),
    h(
      'div',
      { className: 'pr-import' },
      h('input', {
        className: 'pr-import-input',
        value: search,
        placeholder: t('搜索论文…（Enter 全文搜索）', 'Search papers… (Enter searches full text)'),
        onChange: (event) => {
          setSearch(event.target.value)
          setHits(null)
          setHitsMeta(null)
        },
        onKeyDown: (event) => {
          if (event.key === 'Enter') runSearch()
        },
      }),
      search !== ''
        ? h(
            'button',
            { className: 'pr-import-btn', onClick: clearSearch, title: t('清除', 'Clear') },
            '×',
          )
        : null,
      h(
        'button',
        {
          className: 'pr-import-btn',
          title: t('在论文全文中搜索', 'Search the full text of every paper'),
          onClick: runSearch,
          disabled: searching || search.trim().length < 2,
        },
        searching ? '…' : t('全文', 'Text'),
      ),
    ),
    searching
      ? h('div', { className: 'pr-empty' }, t('正在全文搜索…', 'Searching full text…'))
      : hits !== null
        ? h(
            'div',
            { className: 'pr-hits' },
            h(
              'div',
              { className: 'pr-hits-head' },
              h(
                'span',
                { className: 'pr-grow' },
                t(
                  `全文命中 ${hits.length} 处`,
                  `${hits.length} full-text hits`,
                ) +
                  (hitsMeta === null ? '' : ` · ${hitsMeta.scanned}/${hitsMeta.total}`),
              ),
              h('button', { className: 'pr-mini', onClick: clearSearch }, t('收起', 'Hide')),
            ),
            hits.length === 0
              ? h('div', { className: 'pr-muted' }, t('没有找到匹配的正文。', 'No matching text.'))
              : hits.map((hit, index) =>
                  h(
                    'button',
                    {
                      key: `${hit.path}#${hit.page}#${index}`,
                      className: 'pr-hit',
                      title: hit.path,
                      onClick: () => (typeof onOpenHit === 'function' ? onOpenHit(hit) : undefined),
                    },
                    h('div', { className: 'pr-hit-title' }, `${hit.name} · p.${hit.page}`),
                    h('div', { className: 'pr-hit-snippet' }, hit.snippet),
                  ),
                ),
            hitsMeta !== null && hitsMeta.truncated
              ? h('div', { className: 'pr-note-hint' }, t('结果已达上限，缩小关键词再试。', 'Result limit reached; narrow the query.'))
              : null,
          )
        : null,
    h(
      'div',
      { className: 'pr-list' },
      library.loading && library.papers.length === 0
        ? h('div', { className: 'pr-empty' }, t('正在读取论文库…', 'Reading library…'))
        : library.error !== null
          ? h('div', { className: 'pr-empty pr-error' }, library.error)
          : library.papers.length === 0 && (library.folders ?? []).length === 0
            ? h(
                'div',
                { className: 'pr-empty' },
                t(
                  '这个目录里还没有 PDF。把论文放进去，再点刷新。',
                  'No PDFs here yet. Put papers in this folder, then refresh.',
                ),
              )
            : groups.map(({ dir, papers, folder }) => {
                const label =
                  dir === ''
                    ? t('未分类', 'Unfiled')
                    : folder?.displayName ?? folder?.name ?? dir.slice(dir.lastIndexOf('/') + 1)
                const deletable = dir !== '' && papers.length === 0
                return h(
                  'div',
                  { key: dir || '(root)' },
                  dir.length > 0 || groups.length > 1
                    ? h(
                        'div',
                        {
                          className: 'pr-group',
                          title: dir,
                          onDragOver: (event) => {
                            const types = Array.from(event.dataTransfer?.types ?? [])
                            if (!types.includes('application/x-paper-reader-paper')) return
                            event.preventDefault()
                            event.currentTarget.classList.add('pr-group-drop')
                          },
                          onDragLeave: (event) => event.currentTarget.classList.remove('pr-group-drop'),
                          onDrop: (event) => {
                            event.currentTarget.classList.remove('pr-group-drop')
                            droppedPaper(dir)(event)
                          },
                        },
                        h(Icon, { name: 'folder', size: 15 }),
                        h('span', { className: 'pr-group-name' }, label),
                        h('span', { className: 'pr-group-count' }, String(papers.length)),
                        dir !== ''
                          ? h(
                              'button',
                              {
                                className: 'pr-iconbtn pr-group-edit',
                                title: t('重命名文件夹', 'Rename folder'),
                                onClick: () => rename('folder', folder ?? { path: dir }),
                              },
                              h(Icon, { name: 'pencil', size: 13 }),
                            )
                          : null,
                        deletable
                          ? h(
                              'button',
                              {
                                className: 'pr-iconbtn pr-group-edit',
                                title: t('删除空文件夹', 'Delete empty folder'),
                                onClick: () => setDialog({ type: 'delete-folder', folder: folder ?? { path: dir } }),
                              },
                              h(Icon, { name: 'trash', size: 13 }),
                            )
                          : null,
                      )
                    : null,
                  groups.length > 1 && dir !== '' && papers.length === 0
                    ? h('div', { className: 'pr-folder-empty' }, t('空文件夹，把论文拖到这里', 'Empty — drag a paper here'))
                    : null,
                  papers.map((paper) =>
                    h(
                      'div',
                      {
                        key: paper.id,
                        className: `pr-item${selected?.id === paper.id ? ' on' : ''}`,
                        role: 'button',
                        tabIndex: 0,
                        title: paper.id,
                        draggable: true,
                        onDragStart: dragPaper(paper),
                        onClick: () => onSelect(paper),
                        onKeyDown: (event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault()
                            onSelect(paper)
                          }
                        },
                      },
                      h('span', { className: 'pr-item-name' }, paper.displayName ?? paper.name),
                      h('span', { className: 'pr-item-meta' }, formatSize(paper.size)),
                      h(
                        'div',
                        { className: 'pr-item-actions' },
                        h(
                          'button',
                          {
                            className: 'pr-iconbtn',
                            title: t('移动到文件夹', 'Move to folder'),
                            onClick: (event) => {
                              event.stopPropagation()
                              setDialog({ type: 'move', paper })
                            },
                          },
                          h(Icon, { name: 'move', size: 12 }),
                        ),
                        h(
                          'button',
                          {
                            className: 'pr-iconbtn',
                            title: t('重命名', 'Rename'),
                            onClick: (event) => {
                              event.stopPropagation()
                              rename('paper', paper)
                            },
                          },
                          h(Icon, { name: 'pencil', size: 12 }),
                        ),
                        h(
                          'button',
                          {
                            className: 'pr-iconbtn',
                            title: t('删除到回收站', 'Move to trash'),
                            onClick: (event) => {
                              event.stopPropagation()
                              remove(paper)
                            },
                          },
                          h(Icon, { name: 'trash', size: 12 }),
                        ),
                      ),
                    ),
                  ),
                )
              }),
    ),
    h(
      'div',
      { className: 'pr-foot' },
      h(
        'button',
        { className: 'pr-foot-btn', title: t('设置', 'Settings'), onClick: onOpenSettings },
        h(Icon, { name: 'gear', size: 17 }),
        h('span', null, t('设置', 'Settings')),
      ),
      h(
        'button',
        { className: 'pr-foot-btn', title: t('回收站', 'Trash'), onClick: () => setTrashOpen(true) },
        h(Icon, { name: 'trash', size: 17 }),
        h('span', null, t('回收站', 'Trash')),
      ),
      h(
        'button',
        { className: 'pr-foot-btn', title: t('刷新论文库', 'Refresh library'), onClick: library.refresh },
        h(Icon, { name: 'refresh', size: 17 }),
        h('span', null, t('刷新', 'Refresh')),
      ),
    ),
    trashOpen
      ? h(TrashDialog, { base, onClose: () => setTrashOpen(false), onChanged: library.refresh })
      : null,
    dialog !== null && dialog.type === 'rename'
      ? h(TextDialog, {
          title: dialog.kind === 'folder' ? t('重命名文件夹', 'Rename folder') : t('重命名论文', 'Rename paper'),
          label: dialog.kind === 'folder' ? dialog.target.path : dialog.target.id,
          initial: dialog.kind === 'folder' ? (dialog.target.displayName ?? dialog.target.path) : (dialog.target.displayName ?? dialog.target.name),
          hint: t('只改显示名称，不改磁盘上的文件名；留空恢复原名。', 'Changes the display name only; leave empty to restore it.'),
          confirmLabel: t('保存', 'Save'),
          onClose: () => setDialog(null),
          onSubmit: submitRename,
        })
      : null,
    dialog !== null && dialog.type === 'folder'
      ? h(TextDialog, {
          title: t('新建分类文件夹', 'New folder'),
          label: t('文件夹名称', 'Folder name'),
          placeholder: t('例如：扩散模型 / 2024', 'e.g. Diffusion / 2024'),
          hint: t(
            '用 / 可以建子文件夹；文件夹会立刻出现在左侧，把论文拖上去即可归类。',
            'Use / for nested folders; drag papers onto it to file them.',
          ),
          confirmLabel: t('创建', 'Create'),
          onClose: () => setDialog(null),
          onSubmit: async (value) => {
            await submitFolder(value)
          },
        })
      : null,
    dialog !== null && dialog.type === 'delete'
      ? h(ConfirmDialog, {
          title: t('删除论文', 'Delete paper'),
          message: t(
            `「${dialog.paper.displayName ?? dialog.paper.name}」会移到回收站，可以恢复。`,
            `"${dialog.paper.displayName ?? dialog.paper.name}" moves to the trash and can be restored.`,
          ),
          confirmLabel: t('移到回收站', 'Move to trash'),
          danger: true,
          onClose: () => setDialog(null),
          onConfirm: submitDelete,
        })
      : null,
    dialog !== null && dialog.type === 'delete-folder'
      ? h(ConfirmDialog, {
          title: t('删除文件夹', 'Delete folder'),
          message: t(
            `「${dialog.folder.displayName ?? dialog.folder.path}」是空文件夹，删除不可恢复。`,
            `"${dialog.folder.displayName ?? dialog.folder.path}" is empty; deleting it cannot be undone.`,
          ),
          confirmLabel: t('删除', 'Delete'),
          danger: true,
          onClose: () => setDialog(null),
          onConfirm: submitDeleteFolder,
        })
      : null,
    dialog !== null && dialog.type === 'move'
      ? h(MoveDialog, {
          paper: dialog.paper,
          folders: library.folders ?? [],
          onClose: () => setDialog(null),
          onMove: async (dir) => {
            await movePaperTo(dialog.paper, dir)
          },
          onCreateAndMove: async (name) => {
            const created = await post('/folders', { name })
            await movePaperTo(dialog.paper, created.path)
            library.refresh()
          },
        })
      : null,
  )
}

function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return ''
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  return `${minutes}m${String(seconds % 60).padStart(2, '0')}s`
}

function formatTokens(usage) {
  if (usage === null || usage === undefined || typeof usage !== 'object') return ''
  const total =
    typeof usage.totalTokens === 'number'
      ? usage.totalTokens
      : (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0)
  if (!Number.isFinite(total) || total <= 0) return ''
  return total >= 1000 ? `${(total / 1000).toFixed(1)}k tokens` : `${total} tokens`
}

/**
 * One assistant turn.
 *
 * While a turn is streaming it has no `ms`/`reasoning` of its own yet, so it is
 * rendered straight from the live state: the reasoning panel opens first, then
 * collapses by itself once the answer text starts, and the answer is rendered as
 * Markdown as it arrives.
 */
function AssistantBubble({ message, streaming }) {
  const writing = typeof message.text === 'string' && message.text !== ''
  const reasoning = typeof message.reasoning === 'string' ? message.reasoning : ''
  const hasReasoning = reasoning.trim() !== ''
  const elapsed =
    streaming === true && Number.isFinite(message.startedAt) ? Date.now() - message.startedAt : message.ms
  const phase = typeof message.phase === 'string' ? message.phase : 'writing'
  const [open, setOpen] = React.useState(hasReasoning && streaming === true && !writing)
  const collapsed = React.useRef(false)
  const autoOpened = React.useRef(false)
  const bodyRef = React.useRef(null)

  // The live bubble mounts before any reasoning arrives, so open the panel the
  // first time reasoning shows up rather than leaving it collapsed.
  React.useEffect(() => {
    if (streaming === true && hasReasoning && !autoOpened.current && !writing) {
      autoOpened.current = true
      setOpen(true)
    }
  }, [streaming, hasReasoning, writing])

  React.useEffect(() => {
    if (streaming === true && collapsed.current === false && writing) {
      collapsed.current = true
      setOpen(false)
    }
  }, [streaming, writing])

  React.useEffect(() => {
    const element = bodyRef.current
    if (open && element !== null) element.scrollTop = element.scrollHeight
  }, [open, reasoning])

  const phaseLabels = {
    reading: t('正在读取论文…', 'Reading the paper…'),
    thinking: t('模型思考中…', 'Model is thinking…'),
    writing: t('正在生成回答…', 'Writing the answer…'),
  }

  const meta = message.meta !== null && typeof message.meta === 'object' ? message.meta : null
  const details = []
  if (meta !== null && typeof meta.model === 'string' && meta.model !== '') details.push(meta.model)
  if (meta !== null && Number.isFinite(meta.pages)) details.push(t(`${meta.pages} 页`, `${meta.pages} pages`))
  if (meta !== null && Number.isFinite(meta.contextTokens)) {
    details.push(
      t(
        `上下文 ${(meta.contextTokens / 1000).toFixed(1)}k tokens`,
        `context ${(meta.contextTokens / 1000).toFixed(1)}k tokens`,
      ),
    )
  }
  if (meta !== null && meta.contextMode === 'retrieval') details.push(t('检索片段', 'retrieved passages'))
  if (meta !== null && typeof meta.reasoningEffort === 'string' && meta.reasoningEffort !== '') {
    details.push(t(`思考 ${meta.reasoningEffort}`, `thinking ${meta.reasoningEffort}`))
  }
  if (Number.isFinite(message.ms)) details.push(formatDuration(message.ms))
  const tokens = formatTokens(message.usage)
  if (tokens !== '') details.push(tokens)

  return h(
    'div',
    { className: 'pr-msg assistant' },
    hasReasoning
      ? h(
          'div',
          { className: `pr-think${open ? ' open' : ''}` },
          h(
            'button',
            {
              className: 'pr-think-head',
              onClick: () => setOpen((value) => !value),
              title: t('展开或收起思考过程', 'Show or hide the reasoning'),
            },
            h('span', { className: `pr-dot${streaming === true && !writing ? ' live' : ''}` }),
            h(
              'span',
              null,
              streaming === true && !writing ? t('思考中', 'Thinking') : t('思考过程', 'Reasoning'),
            ),
            Number.isFinite(elapsed) ? h('span', { className: 'pr-think-meta' }, ` ${formatDuration(elapsed)}`) : null,
            h('span', { className: 'pr-caret' }, open ? '▾' : '▸'),
          ),
          open ? h('div', { className: 'pr-think-body', ref: bodyRef }, reasoning) : null,
        )
      : null,
    writing
      ? h(
          React.Fragment,
          null,
          h('div', {
            className: 'pr-md',
            dangerouslySetInnerHTML: { __html: renderMarkdown(message.text) },
          }),
          streaming === true ? h('span', { className: 'pr-caret-live' }) : null,
        )
      : streaming === true
        ? h(
            'div',
            { className: 'pr-phase' },
            h('span', { className: 'pr-dot live' }),
            phaseLabels[phase] ?? t('处理中…', 'Working…'),
            Number.isFinite(elapsed) ? ` ${formatDuration(elapsed)}` : '',
            meta !== null && Number.isFinite(meta.contextTokens)
              ? h(
                  'span',
                  { className: 'pr-think-meta' },
                  t(
                    ` · 上下文 ${(meta.contextTokens / 1000).toFixed(1)}k tokens`,
                    ` · context ${(meta.contextTokens / 1000).toFixed(1)}k tokens`,
                  ),
                )
              : null,
          )
        : null,
    streaming !== true && details.length > 0 ? h('div', { className: 'pr-meta' }, details.join(' · ')) : null,
    streaming !== true && writing
      ? h(
          'div',
          { className: 'pr-msg-tools' },
          h(CopyButton, { text: message.text, label: t('复制回答', 'Copy answer') }),
        )
      : null,
  )
}

/**
 * Reader settings (the conversation length policy) stored beside the library.
 */
function useSettings(base) {
  const [state, setState] = React.useState({ settings: null, defaults: null, error: null })

  const load = React.useCallback(async () => {
    if (base === null) return
    try {
      const response = await fetch(`${base}/settings`, { credentials: 'same-origin' })
      const body = await response.json().catch(() => null)
      if (body?.ok === true) setState({ settings: body.settings, defaults: body.defaults, error: null })
      else setState((previous) => ({ ...previous, error: body?.error ?? `HTTP ${response.status}` }))
    } catch (reason) {
      setState((previous) => ({ ...previous, error: String(reason?.message ?? reason) }))
    }
  }, [base])

  React.useEffect(() => {
    load()
  }, [load])

  const save = React.useCallback(
    async (patch) => {
      if (base === null) return null
      const response = await fetch(`${base}/settings`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch ?? {}),
      })
      const body = await response.json().catch(() => null)
      if (body?.ok === true) {
        setState((previous) => ({ settings: body.settings, defaults: previous.defaults, error: null }))
        return body.settings
      }
      setState((previous) => ({ ...previous, error: body?.error ?? 'save failed' }))
      return null
    },
    [base],
  )

  return { ...state, save, reload: load }
}

const SETTINGS_FIELDS = [
  { key: 'selectionChars', label: ['选区上限（字符）', 'Selected passage limit (chars)'], min: 200, max: 50000, hint: ['随问题发送的选区最多这么多字符', 'Maximum selected text sent with a question'] },
  { key: 'historyTurns', label: ['回放轮数', 'Replayed turns'], min: 1, max: 50, hint: ['发给模型的历史轮次数量', 'Earlier turns sent to the model'] },
  { key: 'historyChars', label: ['回放总字符', 'Total transcript chars'], min: 500, max: 100000, hint: ['历史回放的总字符上限', 'Character budget for the transcript'] },
  { key: 'historyTurnChars', label: ['单轮字符', 'Chars per turn'], min: 200, max: 20000, hint: ['每轮历史超过部分会被省略', 'Each older turn is clipped to this length'] },
  { key: 'notesChars', label: ['笔记上下文（字符）', 'Notes context (chars)'], min: 200, max: 20000, hint: ['随问题发送的笔记总量上限，0 表示按 200 处理', 'Maximum annotation text sent with a question'] },
  { key: 'contextBudgetTokens', label: ['全文上下文预算（tokens）', 'Full-text context budget (tokens)'], min: 4000, max: 200000, hint: ['论文超过此预算后改为大纲+检索片段', 'Above this budget the paper is sent as outline + retrieved passages'] },
]

function SettingsDialog({ base, settings, defaults, error, onClose, onSave, library, onLibraryChanged }) {
  const [draft, setDraft] = React.useState({ ...(settings?.chat ?? {}) })
  const [fontDraft, setFontDraft] = React.useState({
    family: settings?.font?.family ?? '',
    bold: settings?.font?.bold ?? '',
    boldFactor: settings?.font?.boldFactor > 0 ? String(settings.font.boldFactor) : '',
    linespread: settings?.font?.linespread > 0 ? String(settings.font.linespread) : '',
  })
  const [saving, setSaving] = React.useState(false)
  const [localError, setLocalError] = React.useState(null)
  const [dirDraft, setDirDraft] = React.useState(library?.libraryDir ?? '')
  const [dirBusy, setDirBusy] = React.useState(false)
  const [dirMessage, setDirMessage] = React.useState(null)

  const applyDir = async (value) => {
    if (dirBusy) return
    setDirBusy(true)
    setDirMessage(null)
    try {
      const response = await fetch(`${base}/library-dir`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: value }),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok || body?.ok !== true) throw new Error(body?.error ?? `HTTP ${response.status}`)
      setDirDraft(body.libraryDir ?? '')
      setDirMessage({ ok: true, text: `已切换到 ${body.libraryLabel ?? body.libraryDir}` })
      if (typeof onLibraryChanged === 'function') onLibraryChanged()
    } catch (reason) {
      setDirMessage({ ok: false, text: String(reason?.message ?? reason) })
    } finally {
      setDirBusy(false)
    }
  }

  const submit = async () => {
    setSaving(true)
    setLocalError(null)
    const payload = { chat: {}, font: {} }
    for (const field of SETTINGS_FIELDS) {
      const value = draft[field.key]
      if (value === '' || value === null || value === undefined) continue
      const number = Number(value)
      if (Number.isFinite(number)) payload.chat[field.key] = number
    }
    payload.font.family = fontDraft.family.trim()
    payload.font.bold = fontDraft.bold.trim()
    // Zero means "let the LaTeX bundle decide", which is also what an empty
    // field shows.
    payload.font.boldFactor = fontDraft.boldFactor === '' ? 0 : Number(fontDraft.boldFactor) || 0
    payload.font.linespread = fontDraft.linespread === '' ? 0 : Number(fontDraft.linespread) || 0
    const next = await onSave(payload)
    setSaving(false)
    if (next !== null) onClose()
  }

  return h(
    'div',
    { className: 'pr-overlay', onMouseDown: (event) => event.target === event.currentTarget && onClose() },
    h(
      'div',
      { className: 'pr-modal' },
      h('div', { className: 'pr-modal-title' }, t('设置', 'Settings')),
      h(
        'div',
        { className: 'pr-modal-body' },
        h(
          'div',
          { className: 'pr-field' },
          h('span', { className: 'pr-field-label' }, t('论文库目录', 'Library folder')),
          h(
            'div',
            { className: 'pr-row' },
            h('input', {
              className: 'pr-import-input',
              value: dirDraft,
              placeholder: library?.defaultDir ?? '',
              disabled: dirBusy,
              onChange: (event) => setDirDraft(event.target.value),
              onKeyDown: (event) => {
                if (event.key === 'Enter') applyDir(dirDraft.trim())
              },
            }),
            h(
              'button',
              { className: 'pr-import-btn', disabled: dirBusy, onClick: () => applyDir(dirDraft.trim()) },
              dirBusy ? '…' : t('应用', 'Apply'),
            ),
            h(
              'button',
              { className: 'pr-trans-btn', disabled: dirBusy, onClick: () => applyDir('') },
              t('恢复默认', 'Default'),
            ),
          ),
          h(
            'span',
            { className: 'pr-field-hint' },
            t(
              `默认目录：${library?.defaultDir ?? '~/Documents/DSH Papers'}。换目录后左侧列表立即刷新，原文件不会被移动。`,
              `Default: ${library?.defaultDir ?? '~/Documents/DSH Papers'}. The sidebar refreshes immediately; existing files are not moved.`,
            ),
          ),
          dirMessage !== null
            ? h('span', { className: dirMessage.ok === true ? 'pr-field-hint' : 'pr-dialog-error' }, dirMessage.text)
            : null,
        ),
        h(
          'div',
          { className: 'pr-muted' },
          t(
            '这些数值决定每轮对话随问题发送多少上下文；数值越大越准，token 消耗也越高。',
            'These values decide how much context each question carries; larger is more accurate but costs more tokens.',
          ),
        ),
        SETTINGS_FIELDS.map((field) =>
          h(
            'label',
            { key: field.key, className: 'pr-field' },
            h('span', { className: 'pr-field-label' }, t(field.label[0], field.label[1])),
            h('input', {
              className: 'pr-import-input',
              type: 'number',
              min: field.min,
              max: field.max,
              value: draft[field.key] ?? '',
              onChange: (event) =>
                setDraft({ ...draft, [field.key]: event.target.value === '' ? '' : Number(event.target.value) }),
            }),
            h('span', { className: 'pr-field-hint' }, t(field.hint[0], field.hint[1])),
          ),
        ),
        localError !== null ? h('div', { className: 'pr-error' }, localError) : null,
        h('div', { className: 'pr-divider' }),
        h('div', { className: 'pr-muted' }, t('中文版排版（需要 LaTeX 扩展）', 'Chinese edition typesetting (needs the LaTeX bundle)')),
        h(
          'label',
          { className: 'pr-field' },
          h('span', { className: 'pr-field-label' }, t('正文字体', 'Body font')),
          h('input', {
            className: 'pr-import-input',
            value: fontDraft.family,
            placeholder: 'SimSun',
            onChange: (event) => setFontDraft({ ...fontDraft, family: event.target.value }),
          }),
          h('span', { className: 'pr-field-hint' }, t('留空表示宋体', 'Empty means SimSun')),
        ),
        h(
          'label',
          { className: 'pr-field' },
          h('span', { className: 'pr-field-label' }, t('加粗字体', 'Bold face')),
          h('input', {
            className: 'pr-import-input',
            value: fontDraft.bold,
            placeholder: t('留空＝用正文字体合成加粗', 'empty = synthetic bold from the body face'),
            onChange: (event) => setFontDraft({ ...fontDraft, bold: event.target.value }),
          }),
        ),
        h(
          'label',
          { className: 'pr-field' },
          h('span', { className: 'pr-field-label' }, t('合成加粗强度', 'Emboldening amount')),
          h('input', {
            className: 'pr-import-input',
            type: 'number',
            min: 1,
            max: 5,
            step: 0.5,
            value: fontDraft.boldFactor,
            placeholder: '2',
            onChange: (event) => setFontDraft({ ...fontDraft, boldFactor: event.target.value }),
          }),
          h('span', { className: 'pr-field-hint' }, t('留空使用扩展默认值 2', 'Empty uses the bundle default 2')),
        ),
        h(
          'label',
          { className: 'pr-field' },
          h('span', { className: 'pr-field-label' }, t('行距', 'Leading')),
          h('input', {
            className: 'pr-import-input',
            type: 'number',
            min: 1,
            max: 2,
            step: 0.05,
            value: fontDraft.linespread,
            placeholder: '1.2',
            onChange: (event) => setFontDraft({ ...fontDraft, linespread: event.target.value }),
          }),
          h('span', { className: 'pr-field-hint' }, t('留空使用 1.2（ctex 默认 1.3 更松）', 'Empty uses 1.2 (ctex defaults to a looser 1.3)')),
        ),
        error !== null ? h('div', { className: 'pr-error' }, error) : null,
      ),
      h(
        'div',
        { className: 'pr-modal-actions' },
        h(
          'button',
          {
            className: 'pr-trans-btn',
            onClick: () => {
              setDraft({ ...(defaults?.chat ?? {}) })
              setFontDraft({ family: '', bold: '', boldFactor: '', linespread: '' })
            },
            disabled: saving,
          },
          t('恢复默认', 'Reset defaults'),
        ),
        h('div', { className: 'pr-grow' }),
        h('button', { className: 'pr-trans-btn', onClick: onClose, disabled: saving }, t('取消', 'Cancel')),
        h(
          'button',
          { className: 'pr-send', onClick: submit, disabled: saving },
          saving ? t('保存中…', 'Saving…') : t('保存', 'Save'),
        ),
      ),
    ),
  )
}

/** Height (px) of a collapsed note body. */
const NOTE_COLLAPSED_PX = 84

/** Copy text, returning false when the browser refuses. */
async function copyToClipboard(text) {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText !== undefined) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // fall through to the hidden textarea
  }
  try {
    const area = document.createElement('textarea')
    area.value = text
    area.style.position = 'fixed'
    area.style.top = '-1000px'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.focus()
    area.select()
    const copied = document.execCommand('copy')
    document.body.removeChild(area)
    return copied
  } catch {
    return false
  }
}

function CopyButton({ text, label }) {
  const [copied, setCopied] = React.useState(false)
  const timerRef = React.useRef(null)
  React.useEffect(() => () => window.clearTimeout(timerRef.current), [])
  return h(
    'button',
    {
      className: 'pr-mini',
      title: copied ? t('已复制', 'Copied') : label,
      onClick: async () => {
        const done = await copyToClipboard(text)
        if (!done) return
        setCopied(true)
        window.clearTimeout(timerRef.current)
        timerRef.current = window.setTimeout(() => setCopied(false), 1500)
      },
    },
    copied ? t('已复制', 'Copied') : t('复制', 'Copy'),
  )
}

/**
 * Note body rendered as Markdown.
 *
 * Collapsed by default: the body is clamped to a few lines until the reader
 * expands it, and the toggle appears as soon as there is more to show. The
 * overflow test reads the full scroll height, so it still works while clamped.
 */
function CollapsibleNote({ markdown, expanded, onToggle }) {
  const html = React.useMemo(() => renderMarkdown(markdown), [markdown])
  const bodyRef = React.useRef(null)
  const [long, setLong] = React.useState(false)

  React.useLayoutEffect(() => {
    const element = bodyRef.current
    if (element === null) return
    setLong(element.scrollHeight > NOTE_COLLAPSED_PX + 6)
  }, [html, expanded])

  const clamped = expanded !== true && long
  return h(
    'div',
    { className: 'pr-note-wrap' },
    h('div', {
      ref: bodyRef,
      className: 'pr-md pr-note-md',
      style: clamped ? { maxHeight: NOTE_COLLAPSED_PX, overflow: 'hidden' } : undefined,
      dangerouslySetInnerHTML: { __html: html },
    }),
    clamped ? h('div', { className: 'pr-note-fade' }) : null,
    long
      ? h(
          'button',
          {
            className: 'pr-note-toggle',
            onClick: () => onToggle(!(expanded === true)),
            title: expanded === true ? t('收起笔记', 'Collapse note') : t('展开笔记全文', 'Expand note'),
          },
          expanded === true ? `▾ ${t('收起', 'Show less')}` : `▸ ${t('展开全文', 'Show more')}`,
        )
      : null,
  )
}

/**
 * One saved note: quote, Markdown body, and inline editing.
 *
 * Editing is local to the card: the textarea holds a draft until Save, so a
 * half-written note never reaches the library.
 */
function NoteCard({ base, paper, note, onFocus, onDelete, onSaved }) {
  const body = String(note.note ?? '')
  const quote = String(note.text ?? '')
  const [expanded, setExpanded] = React.useState(false)
  const [editing, setEditing] = React.useState(false)
  const [draft, setDraft] = React.useState(body)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState(null)

  const startEdit = () => {
    setDraft(body)
    setError(null)
    setEditing(true)
    setExpanded(true)
  }

  const save = async () => {
    if (base === null || paper === null || busy) return
    setBusy(true)
    setError(null)
    try {
      const response = await fetch(`${base}/notes/edit`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: paper.id, id: note.id, note: draft }),
      })
      const result = await response.json().catch(() => null)
      if (!response.ok || result?.ok !== true) throw new Error(result?.error ?? `HTTP ${response.status}`)
      setEditing(false)
      if (typeof onSaved === 'function') onSaved(result.note)
    } catch (reason) {
      setError(String(reason?.message ?? reason))
    } finally {
      setBusy(false)
    }
  }

  return h(
    'div',
    { className: 'pr-card' },
    h(
      'div',
      { className: 'pr-card-head' },
      h('span', { className: 'pr-card-title' }, `p.${note.page}`),
      h('div', { className: 'pr-grow' }),
      h(CopyButton, {
        text: body.trim() === '' ? quote : body,
        label: t('复制笔记内容', 'Copy note content'),
      }),
      h(
        'button',
        { className: 'pr-mini', title: t('编辑笔记', 'Edit note'), onClick: startEdit, disabled: busy },
        h(Icon, { name: 'pencil', size: 12 }),
      ),
      h(
        'button',
        { className: 'pr-mini', title: t('删除', 'Delete'), onClick: () => onDelete(note.id), disabled: busy },
        '×',
      ),
    ),
    h(
      'div',
      {
        className: 'pr-quote clickable',
        title: t('点击跳到该页并高亮', 'Jump to the page and highlight'),
        onClick: () => (typeof onFocus === 'function' ? onFocus(note) : undefined),
      },
      quote,
    ),
    editing
      ? h(
          'div',
          { className: 'pr-note-editor' },
          h('textarea', {
            value: draft,
            autoFocus: true,
            placeholder: t('笔记内容（支持 Markdown）', 'Note (Markdown supported)'),
            onChange: (event) => setDraft(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Escape') setEditing(false)
            },
          }),
          draft.trim() !== ''
            ? h(
                'div',
                { className: 'pr-note-preview' },
                h('div', { className: 'pr-note-preview-label' }, t('实时预览', 'Live preview')),
                h('div', {
                  className: 'pr-md pr-note-md',
                  dangerouslySetInnerHTML: { __html: renderMarkdown(draft) },
                }),
              )
            : null,
          error !== null ? h('div', { className: 'pr-error' }, error) : null,
          h(
            'div',
            { className: 'pr-row' },
            h('div', { className: 'pr-grow' }),
            h('button', { className: 'pr-trans-btn', onClick: () => setEditing(false), disabled: busy }, t('取消', 'Cancel')),
            h('button', { className: 'pr-send', onClick: save, disabled: busy }, busy ? '…' : t('保存', 'Save')),
          ),
        )
      : body.trim() !== ''
        ? h(CollapsibleNote, { markdown: body, expanded, onToggle: setExpanded })
        : null,
  )
}

/**
 * Chat model routing: the DSH default plus saved profiles for other API routes.
 *
 * The overview comes from the Host, which reads the live `llm` service, so the
 * list always matches the routes this installation can actually call.
 */
function useModels(base) {
  const [state, setState] = React.useState({ loading: true, overview: null, error: null })

  const load = React.useCallback(async () => {
    if (base === null) {
      setState({ loading: false, overview: null, error: null })
      return
    }
    try {
      const response = await fetch(`${base}/models`, { credentials: 'same-origin' })
      const body = await response.json()
      if (body?.ok === true) setState({ loading: false, overview: body, error: null })
      else setState({ loading: false, overview: null, error: body?.error ?? `HTTP ${response.status}` })
    } catch (reason) {
      setState({ loading: false, overview: null, error: String(reason?.message ?? reason) })
    }
  }, [base])

  React.useEffect(() => {
    load()
  }, [load])

  const save = React.useCallback(
    async (patch) => {
      if (base === null) return null
      try {
        const response = await fetch(`${base}/models`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(patch),
        })
        const body = await response.json()
        if (body?.ok === true) {
          setState({ loading: false, overview: body, error: null })
          return body
        }
        setState((previous) => ({ ...previous, error: body?.error ?? `HTTP ${response.status}` }))
        return null
      } catch (reason) {
        setState((previous) => ({ ...previous, error: String(reason?.message ?? reason) }))
        return null
      }
    },
    [base],
  )

  return { ...state, reload: load, save }
}

function ModelPicker({ models, onManage }) {
  const [open, setOpen] = React.useState(false)
  const overview = models.overview
  const active = overview?.active ?? null
  const fallback = overview?.default ?? null
  const label =
    active !== null
      ? active.label
      : fallback === null
        ? t('默认', 'Default')
        : `${t('默认', 'Default')} · ${fallback.name}`
  const choose = async (activeId) => {
    setOpen(false)
    await models.save({ activeId })
  }
  return h(
    'div',
    { className: 'pr-menu-wrap' },
    h(
      'button',
      {
        className: `pr-model-btn${open ? ' on' : ''}`,
        title: t('这段对话使用的模型', 'Model used for this conversation'),
        onClick: () => setOpen(!open),
      },
      h('span', null, label),
      '▾',
    ),
    open ? h('div', { className: 'pr-backdrop', onClick: () => setOpen(false) }) : null,
    open
      ? h(
          'div',
          { className: 'pr-menu' },
          h('div', { className: 'pr-menu-title' }, t('对话模型', 'Chat model')),
          h(
            'button',
            { className: `pr-menu-item${active === null ? ' on' : ''}`, onClick: () => choose('') },
            t('默认（跟随 DSH）', 'Default (follow DSH)'),
            h(
              'span',
              { className: 'pr-menu-sub' },
              fallback === null ? t('DSH 尚未配置默认模型', 'DSH has no default model yet') : `${fallback.provider} · ${fallback.name}`,
            ),
          ),
          (overview?.profiles ?? []).map((profile) =>
            h(
              'button',
              {
                key: profile.id,
                className: `pr-menu-item${active?.id === profile.id ? ' on' : ''}`,
                onClick: () => choose(profile.id),
              },
              profile.label,
              h('span', { className: 'pr-menu-sub' }, `${profile.provider} · ${profile.name ?? profile.model}`),
            ),
          ),
          h('div', { className: 'pr-menu-sep' }),
          h(
            'button',
            {
              className: 'pr-menu-item',
              onClick: () => {
                setOpen(false)
                onManage()
              },
            },
            t('管理模型配置…', 'Manage model profiles…'),
          ),
        )
      : null,
  )
}

function ModelDialog({ base, models, onClose }) {
  const providers = models.overview?.providers ?? []
  const profiles = models.overview?.profiles ?? []
  const [draft, setDraft] = React.useState({ label: '', provider: '', model: '', reasoningEffort: '' })
  const [modelList, setModelList] = React.useState([])
  const [efforts, setEfforts] = React.useState([])
  const [saving, setSaving] = React.useState(false)
  const [error, setError] = React.useState(null)

  React.useEffect(() => {
    if (draft.provider === '' && providers.length > 0) {
      setDraft((previous) => ({ ...previous, provider: providers[0].id }))
    }
  }, [providers, draft.provider])

  React.useEffect(() => {
    if (base === null || draft.provider === '') {
      setModelList([])
      return undefined
    }
    let alive = true
    fetch(`${base}/models?provider=${encodeURIComponent(draft.provider)}`, { credentials: 'same-origin' })
      .then((response) => response.json())
      .then((body) => {
        if (alive && body?.ok === true && Array.isArray(body.models)) setModelList(body.models)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [base, draft.provider])

  React.useEffect(() => {
    if (base === null || draft.provider === '' || draft.model === '') {
      setEfforts([])
      return undefined
    }
    let alive = true
    const query = `provider=${encodeURIComponent(draft.provider)}&model=${encodeURIComponent(draft.model)}`
    fetch(`${base}/models?${query}`, { credentials: 'same-origin' })
      .then((response) => response.json())
      .then((body) => {
        if (alive && body?.ok === true && Array.isArray(body.info?.efforts)) setEfforts(body.info.efforts)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [base, draft.provider, draft.model])

  const add = async () => {
    if (draft.provider === '' || draft.model.trim() === '') {
      setError(t('请选择接口并填写模型', 'Pick a provider and fill in a model'))
      return
    }
    setSaving(true)
    setError(null)
    const before = new Set(profiles.map((profile) => profile.id))
    const next = [
      ...profiles.map(({ id, label, provider, model, reasoningEffort }) => ({ id, label, provider, model, reasoningEffort })),
      {
        label: draft.label.trim(),
        provider: draft.provider,
        model: draft.model.trim(),
        reasoningEffort: draft.reasoningEffort,
      },
    ]
    const saved = await models.save({ profiles: next })
    setSaving(false)
    if (saved === null) {
      setError(t('保存失败', 'Save failed'))
      return
    }
    const added = (saved.profiles ?? []).find((profile) => !before.has(profile.id))
    if (added !== undefined) await models.save({ activeId: added.id })
    setDraft((previous) => ({ ...previous, label: '', model: '', reasoningEffort: '' }))
  }

  const remove = async (id) => {
    const next = profiles
      .filter((profile) => profile.id !== id)
      .map(({ id: keptId, label, provider, model, reasoningEffort }) => ({ id: keptId, label, provider, model, reasoningEffort }))
    await models.save({ profiles: next })
  }

  return h(
    'div',
    { className: 'pr-overlay', onMouseDown: (event) => event.target === event.currentTarget && onClose() },
    h(
      'div',
      { className: 'pr-modal' },
      h('div', { className: 'pr-modal-title' }, t('模型配置', 'Model profiles')),
      h(
        'div',
        { className: 'pr-modal-body' },
        h(
          'div',
          { className: 'pr-muted' },
          t(
            '默认项始终是 DSH 当前的默认 API，会跟着 DSH 设置变化。下面的配置保存在论文库里，可在对话栏随时切换。',
            'The default entry always follows the DSH default API. Profiles below are stored in the paper library and can be switched from the chat bar.',
          ),
        ),
        profiles.length === 0
          ? h('div', { className: 'pr-muted' }, t('还没有额外配置。', 'No extra profiles yet.'))
          : profiles.map((profile) =>
              h(
                'div',
                { key: profile.id, className: 'pr-profile-row' },
                h(
                  'div',
                  { className: 'pr-profile-main' },
                  h('div', { className: 'pr-profile-name' }, profile.label),
                  h('div', { className: 'pr-profile-sub' }, `${profile.provider} · ${profile.model}${profile.reasoningEffort === '' ? '' : ` · ${profile.reasoningEffort}`}`),
                ),
                h('button', { className: 'pr-mini', title: t('删除', 'Delete'), onClick: () => remove(profile.id) }, '×'),
              ),
            ),
        h('div', { className: 'pr-menu-sep' }),
        h('div', { className: 'pr-menu-title' }, t('新增配置', 'New profile')),
        h('label', { className: 'pr-field' },
          h('span', { className: 'pr-field-label' }, t('名称（可选）', 'Name (optional)')),
          h('input', {
            className: 'pr-import-input',
            value: draft.label,
            placeholder: t('例如：便宜的对话模型', 'e.g. cheap chat model'),
            onChange: (event) => setDraft({ ...draft, label: event.target.value }),
          }),
        ),
        h('label', { className: 'pr-field' },
          h('span', { className: 'pr-field-label' }, t('接口', 'Provider')),
          h(
            'select',
            {
              className: 'pr-import-input',
              value: draft.provider,
              onChange: (event) => setDraft({ ...draft, provider: event.target.value, model: '' }),
            },
            providers.length === 0
              ? h('option', { value: '' }, t('没有可用的接口', 'No provider available'))
              : providers.map((provider) => h('option', { key: provider.id, value: provider.id }, provider.name)),
          ),
        ),
        h('label', { className: 'pr-field' },
          h('span', { className: 'pr-field-label' }, t('模型', 'Model')),
          h('input', {
            className: 'pr-import-input',
            list: 'pr-model-options',
            value: draft.model,
            placeholder: t('模型 id，可从列表选择', 'Model id, pick from the list'),
            onChange: (event) => setDraft({ ...draft, model: event.target.value }),
          }),
          h('datalist', { id: 'pr-model-options' }, modelList.map((model) => h('option', { key: model.id, value: model.id }))),
        ),
        efforts.length > 0
          ? h('label', { className: 'pr-field' },
              h('span', { className: 'pr-field-label' }, t('思考强度', 'Reasoning effort')),
              h(
                'select',
                {
                  className: 'pr-import-input',
                  value: draft.reasoningEffort,
                  onChange: (event) => setDraft({ ...draft, reasoningEffort: event.target.value }),
                },
                h('option', { value: '' }, t('模型默认', 'Model default')),
                efforts.map((effort) => h('option', { key: effort.id, value: effort.id }, effort.name)),
              ),
            )
          : null,
        error !== null ? h('div', { className: 'pr-error' }, error) : null,
        models.error !== null ? h('div', { className: 'pr-error' }, models.error) : null,
      ),
      h(
        'div',
        { className: 'pr-modal-actions' },
        h(
          'button',
          { className: 'pr-trans-btn', onClick: add, disabled: saving },
          saving ? t('保存中…', 'Saving…') : t('添加', 'Add'),
        ),
        h('div', { className: 'pr-grow' }),
        h('button', { className: 'pr-trans-btn', onClick: onClose }, t('关闭', 'Close')),
      ),
    ),
  )
}

/**
 * Export the current conversation. The menu offers Markdown for reading and
 * JSON for tooling; both are built in the browser from the messages the panel
 * already holds, so a failed export cannot corrupt the stored chat.
 */
function ExportButton({ paper, messages }) {
  const [open, setOpen] = React.useState(false)

  React.useEffect(() => {
    if (!open) return undefined
    const close = (event) => {
      if (event.target instanceof Element && event.target.closest('.pr-export') !== null) return
      setOpen(false)
    }
    document.addEventListener('pointerdown', close, true)
    return () => document.removeEventListener('pointerdown', close, true)
  }, [open])

  const download = (format) => {
    const base = String(paper?.name ?? 'paper').replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]+/g, '_')
    let text
    if (format === 'json') {
      text = JSON.stringify(
        { paper: paper?.id ?? '', exportedAt: new Date().toISOString(), messages },
        null,
        2,
      )
    } else {
      const parts = [`# ${paper?.name ?? 'Paper'}`, '']
      for (const message of messages) {
        parts.push(message.role === 'assistant' ? '## 回答' : '## 提问', '', String(message.text ?? ''), '')
      }
      text = parts.join('\n')
    }
    const blob = new Blob([text], {
      type: format === 'json' ? 'application/json;charset=utf-8' : 'text/markdown;charset=utf-8',
    })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${base}.chat.${format === 'json' ? 'json' : 'md'}`
    document.body.appendChild(anchor)
    anchor.click()
    document.body.removeChild(anchor)
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    setOpen(false)
  }

  return h(
    'div',
    { className: 'pr-export' },
    h(
      'button',
      {
        className: 'pr-iconbtn',
        title: t('导出对话', 'Export chat'),
        disabled: messages.length === 0,
        onClick: () => setOpen((value) => !value),
      },
      '⤓',
    ),
    open
      ? h(
          'div',
          { className: 'pr-menu' },
          h('button', { className: 'pr-menu-item', onClick: () => download('md') }, t('导出 Markdown', 'Export Markdown')),
          h('button', { className: 'pr-menu-item', onClick: () => download('json') }, t('导出 JSON', 'Export JSON')),
        )
      : null,
  )
}

function RightPane({ base, paper, selection, page, width, onCollapse, onFocusNote }) {
  const [tab, setTab] = React.useState('chat')
  const [messages, setMessages] = React.useState([])
  const [draft, setDraft] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [live, setLive] = React.useState(null)
  const [error, setError] = React.useState(null)
  const listRef = React.useRef(null)
  const liveRef = React.useRef(null)
  const tickerRef = React.useRef(null)
  const abortRef = React.useRef(null)
  const stickRef = React.useRef(true)
  const [notes, setNotes] = React.useState([])
  const [noteDraft, setNoteDraft] = React.useState('')
  const [noteError, setNoteError] = React.useState(null)
  const models = useModels(base)
  const [manageModels, setManageModels] = React.useState(false)

  // Notes are grouped by page, newest first inside a page, so the list follows
  // the reader's position in the paper instead of the order notes were added.
  const noteGroups = React.useMemo(() => {
    const map = new Map()
    for (const note of notes) {
      const page = Number(note?.page) || 1
      if (!map.has(page)) map.set(page, [])
      map.get(page).push(note)
    }
    return [...map.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([page, items]) => ({
        page,
        items: items.slice().sort((a, b) => (Number(b?.createdAt) || 0) - (Number(a?.createdAt) || 0)),
      }))
  }, [notes])

  const reloadNotes = React.useCallback(() => {
    if (base === null || paper === null) {
      setNotes([])
      return
    }
    fetch(`${base}/notes?path=${encodeURIComponent(paper.id)}`, { credentials: 'same-origin' })
      .then((response) => response.json())
      .then((body) => {
        if (body?.ok === true) setNotes(Array.isArray(body.notes) ? body.notes : [])
      })
      .catch(() => {})
  }, [base, paper])

  React.useEffect(() => {
    reloadNotes()
  }, [reloadNotes])

  const saveNote = async () => {
    if (base === null || paper === null || selection.trim() === '') return
    setNoteError(null)
    try {
      const response = await fetch(`${base}/notes/add`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: paper.id, page, text: selection, note: noteDraft }),
      })
      const body = await response.json().catch(() => null)
      if (response.ok !== true || body?.ok !== true) throw new Error(body?.error ?? `HTTP ${response.status}`)
      setNoteDraft('')
      reloadNotes()
    } catch (reason) {
      setNoteError(String(reason?.message ?? reason))
    }
  }

  const removeNote = async (id) => {
    if (base === null || paper === null) return
    setNoteError(null)
    try {
      const response = await fetch(
        `${base}/notes/delete?path=${encodeURIComponent(paper.id)}&id=${encodeURIComponent(id)}`,
        { credentials: 'same-origin' },
      )
      const body = await response.json().catch(() => null)
      if (response.ok !== true || body?.ok !== true) throw new Error(body?.error ?? `HTTP ${response.status}`)
      reloadNotes()
    } catch (reason) {
      setNoteError(String(reason?.message ?? reason))
    }
  }

  React.useEffect(() => {
    abortRef.current?.abort()
    setMessages([])
    setError(null)
    if (base === null || paper === null) return undefined
    let alive = true
    fetch(`${base}/chats?path=${encodeURIComponent(paper.id)}`, { credentials: 'same-origin' })
      .then((response) => response.json())
      .then((body) => {
        if (alive && body?.ok === true) setMessages(Array.isArray(body.messages) ? body.messages : [])
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [base, paper])

  React.useEffect(() => {
    const element = listRef.current
    if (element !== null && stickRef.current) element.scrollTop = element.scrollHeight
  }, [messages, live])

  const onListScroll = () => {
    const element = listRef.current
    if (element === null) return
    stickRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 64
  }

  React.useEffect(
    () => () => {
      abortRef.current?.abort()
      if (tickerRef.current !== null) window.clearInterval(tickerRef.current)
      tickerRef.current = null
      liveRef.current = null
    },
    [],
  )

  const stop = () => {
    abortRef.current?.abort()
  }

  const send = async () => {
    const question = draft.trim()
    if (question === '' || busy || paper === null || base === null) return
    setDraft('')
    setBusy(true)
    setError(null)
    stickRef.current = true
    setMessages((previous) => [...previous, { role: 'user', text: question, time: Date.now() }])
    liveRef.current = {
      text: '',
      reasoning: '',
      phase: 'reading',
      startedAt: Date.now(),
      usage: null,
      meta: null,
      streaming: true,
    }
    setLive({ ...liveRef.current })
    const publish = () => {
      if (liveRef.current !== null) setLive({ ...liveRef.current })
    }
    const ticker = window.setInterval(publish, 100)
    tickerRef.current = ticker
    const controller = new AbortController()
    abortRef.current = controller
    try {
      // POST: the question and the selected passage can exceed URL limits.
      const response = await fetch(`${base}/chat?path=${encodeURIComponent(paper.id)}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ q: question, sel: selection }),
        signal: controller.signal,
      })
      if (!response.ok) {
        const body = await response.json().catch(() => null)
        throw new Error(body?.error ?? `HTTP ${response.status}`)
      }
      if (response.body === null) throw new Error('The response stream is unavailable')
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let failure = null
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let index
        while ((index = buffer.indexOf('\n\n')) >= 0) {
          const frameText = buffer.slice(0, index)
          buffer = buffer.slice(index + 2)
          for (const line of frameText.split('\n')) {
            if (!line.startsWith('data: ')) continue
            let event
            try {
              event = JSON.parse(line.slice(6))
            } catch {
              continue
            }
            const current = liveRef.current
            if (current === null) continue
            if (typeof event.phase === 'string') current.phase = event.phase
            if (event.meta !== null && typeof event.meta === 'object') current.meta = event.meta
            if (typeof event.reasoning === 'string') current.reasoning += event.reasoning
            if (typeof event.delta === 'string') {
              if (current.text === '') current.phase = 'writing'
              current.text += event.delta
            }
            if (event.usage !== null && typeof event.usage === 'object') current.usage = event.usage
            if (typeof event.failure === 'string' && event.failure !== '') failure = event.failure
            if (typeof event.error === 'string' && event.error !== '') throw new Error(event.error)
          }
        }
      }
      if (failure !== null) setError(failure)
    } catch (reason) {
      if (controller.signal.aborted) setError(t('已停止生成', 'Generation stopped'))
      else setError(String(reason?.message ?? reason))
    } finally {
      window.clearInterval(ticker)
      if (tickerRef.current === ticker) tickerRef.current = null
      if (abortRef.current === controller) abortRef.current = null
      const final = liveRef.current
      liveRef.current = null
      setLive(null)
      setBusy(false)
      if (final !== null && (final.text.trim() !== '' || final.reasoning.trim() !== '')) {
        const message = {
          role: 'assistant',
          text: final.text,
          reasoning: final.reasoning,
          time: Date.now(),
          ms: Date.now() - final.startedAt,
          usage: final.usage,
          meta: final.meta,
        }
        setMessages((previous) => [...previous, message])
      }
    }
  }

  const onKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      send()
    }
  }

  return h(
    'aside',
    { className: 'pr-right', style: { width } },
    h(
      'div',
      { className: 'pr-tabs' },
      h('button', { className: `pr-tab${tab === 'chat' ? ' on' : ''}`, onClick: () => setTab('chat') }, t('对话', 'Chat')),
      h('button', { className: `pr-tab${tab === 'notes' ? ' on' : ''}`, onClick: () => setTab('notes') }, t('笔记', 'Notes')),
      h('div', { className: 'pr-grow' }),
      tab === 'chat' ? h(ModelPicker, { models, onManage: () => setManageModels(true) }) : null,
      tab === 'chat' ? h(ExportButton, { paper, messages }) : null,
      h('button', { className: 'pr-iconbtn', title: t('收起右栏', 'Collapse panel'), onClick: onCollapse }, h(Icon, { name: 'chevronRight' })),
    ),
    manageModels ? h(ModelDialog, { base, models, onClose: () => setManageModels(false) }) : null,
    tab === 'chat'
      ? h(
          'div',
          { className: 'pr-right-body' },
          paper === null
            ? h('div', { className: 'pr-muted' }, t('先选择一篇论文。', 'Select a paper first.'))
            : h(
                'div',
                { className: 'pr-chat' },
                h(
                  'div',
                  { className: 'pr-msgs', ref: listRef, onScroll: onListScroll },
                  messages.length === 0 && live === null
                    ? h(
                        'div',
                        { className: 'pr-muted' },
                        t(
                          '就这篇论文提问。模型会读到全文；在中间栏选中文字后，问题会带上这段上下文。',
                          'Ask about this paper. The model reads the full text, and any selected passage is included.',
                        ),
                      )
                    : messages.map((message, index) =>
                        message.role === 'assistant'
                          ? h(AssistantBubble, { key: index, message, streaming: false })
                          : h(
                              'div',
                              { key: index, className: 'pr-msg user' },
                              h('div', { className: 'pr-msg-text' }, message.text),
                              h(
                                'div',
                                { className: 'pr-msg-tools' },
                                h(CopyButton, { text: message.text, label: t('复制问题', 'Copy question') }),
                              ),
                            ),
                      ),
                  live !== null
                    ? h(AssistantBubble, { key: 'live', message: live, streaming: true })
                    : null,
                ),
                error !== null ? h('div', { className: 'pr-muted pr-error' }, error) : null,
                h(
                  'div',
                  { className: 'pr-composer' },
                  selection.length > 0
                    ? h('div', { className: 'pr-chip', title: selection }, t('已选：', 'Selected: ') + selection.slice(0, 80))
                    : null,
                  h('textarea', {
                    className: 'pr-input',
                    value: draft,
                    placeholder: t('问点什么…（Enter 发送，Shift+Enter 换行）', 'Ask something… (Enter to send)'),
                    onChange: (event) => setDraft(event.target.value),
                    onKeyDown,
                    disabled: busy,
                  }),
                  h(
                    'div',
                    { className: 'pr-row' },
                    h('div', { className: 'pr-grow' }),
                    busy ? h('span', { className: 'pr-muted' }, t('生成中', 'Generating')) : null,
                    busy
                      ? h('button', { className: 'pr-send ghost', onClick: stop }, t('停止', 'Stop'))
                      : h(
                          'button',
                          { className: 'pr-send', onClick: send, disabled: draft.trim() === '' },
                          t('发送', 'Send'),
                        ),
                  ),
                ),
              ),
        )
      : h(
          'div',
          { className: 'pr-right-body' },
          paper === null
            ? h('div', { className: 'pr-muted' }, t('先选择一篇论文。', 'Select a paper first.'))
            : h(
                React.Fragment,
                null,
                h(
                  'div',
                  { className: 'pr-card' },
                  h('div', { className: 'pr-card-title' }, t('当前选区', 'Selection')),
                  selection.length > 0
                    ? h('div', { className: 'pr-quote' }, selection)
                    : h('div', { className: 'pr-muted' }, t('在中间栏选中文字后再保存笔记。', 'Select text in the paper first.')),
                  h('textarea', {
                    className: 'pr-input',
                    value: noteDraft,
                    placeholder: t('补充说明（可选，支持 Markdown）', 'Optional note (Markdown supported)'),
                    onChange: (event) => setNoteDraft(event.target.value),
                  }),
                  noteDraft.trim() !== ''
                    ? h(
                        'div',
                        { className: 'pr-note-preview' },
                        h('div', { className: 'pr-note-preview-label' }, t('实时预览', 'Live preview')),
                        h('div', {
                          className: 'pr-md pr-note-md',
                          dangerouslySetInnerHTML: { __html: renderMarkdown(noteDraft) },
                        }),
                      )
                    : h(
                        'div',
                        { className: 'pr-note-hint' },
                        t(
                          '支持 Markdown：**粗体**、`代码`、- 列表、> 引用、$公式$。',
                          'Markdown: **bold**, `code`, - lists, > quotes, $math$.',
                        ),
                      ),
                  h(
                    'div',
                    { className: 'pr-row' },
                    h('div', { className: 'pr-grow' }),
                    h(
                      'button',
                      { className: 'pr-send', onClick: saveNote, disabled: selection.trim() === '' },
                      t('保存笔记', 'Save note'),
                    ),
                  ),
                  noteError !== null ? h('div', { className: 'pr-error' }, noteError) : null,
                ),
                noteGroups.length === 0
                  ? h('div', { className: 'pr-muted' }, t('还没有笔记。选中正文后保存。', 'No notes yet — select text and save one.'))
                  : noteGroups.map((group) =>
                      h(
                        'div',
                        { key: group.page, className: 'pr-note-group' },
                        h(
                          'div',
                          { className: 'pr-note-group-head' },
                          h('span', null, t(`第 ${group.page} 页`, `Page ${group.page}`)),
                          h('span', { className: 'pr-note-count' }, String(group.items.length)),
                        ),
                        group.items.map((note) =>
                          h(NoteCard, {
                            key: note.id,
                            base,
                            paper,
                            note,
                            onFocus: typeof onFocusNote === 'function' ? onFocusNote : null,
                            onDelete: removeNote,
                            onSaved: (updated) =>
                              setNotes((previous) =>
                                previous.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)),
                              ),
                          }),
                        ),
                      ),
                    ),
              ),
        ),
  )
}

function readNumber(key, fallback) {
  try {
    const value = Number(window.localStorage.getItem(key))
    return Number.isFinite(value) && value > 0 ? value : fallback
  } catch {
    return fallback
  }
}

function readFlag(key, fallback) {
  try {
    const value = window.localStorage.getItem(key)
    return value === null ? fallback : value === '1'
  } catch {
    return fallback
  }
}

/**
 * First-run guidance: where should the library live?
 *
 * A reader who installs the panel and finds an empty list does not know whether
 * the folder is missing or just empty, so the very first open asks once. The
 * answer is remembered in `~/.paper-reader/config.json`; neither choice moves an
 * existing file.
 */
function FirstRunDialog({ base, library, onDone }) {
  const [dir, setDir] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState(null)
  const defaultDir = library?.defaultDir ?? ''

  const finish = async (path) => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      if (path !== null) {
        const response = await fetch(`${base}/library-dir`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ path }),
        })
        const body = await response.json().catch(() => null)
        if (!response.ok || body?.ok !== true) throw new Error(body?.error ?? `HTTP ${response.status}`)
      }
      const onboard = await fetch(`${base}/onboard`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ done: true }),
      })
      const onboardBody = await onboard.json().catch(() => null)
      if (!onboard.ok || onboardBody?.ok !== true) {
        throw new Error(onboardBody?.error ?? `HTTP ${onboard.status}`)
      }
      onDone()
    } catch (reason) {
      setError(String(reason?.message ?? reason))
    } finally {
      setBusy(false)
    }
  }

  return h(
    'div',
    { className: 'pr-overlay' },
    h(
      'div',
      { className: 'pr-modal' },
      h('div', { className: 'pr-modal-title' }, t('欢迎使用论文阅读', 'Welcome to Paper reader')),
      h(
        'div',
        { className: 'pr-modal-body' },
        h(
          'div',
          { className: 'pr-muted' },
          t(
            `论文库默认放在 ${defaultDir}。如果你已经有一个文件夹装论文，可以现在指过去；原文件不会被移动。`,
            `The library defaults to ${defaultDir}. If you already keep PDFs somewhere else, point the panel there now; existing files are not moved.`,
          ),
        ),
        h(
          'label',
          { className: 'pr-field' },
          h('span', { className: 'pr-field-label' }, t('论文库目录（可选）', 'Library folder (optional)')),
          h('input', {
            className: 'pr-import-input',
            value: dir,
            placeholder: defaultDir,
            disabled: busy,
            onChange: (event) => setDir(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Enter' && dir.trim() !== '') finish(dir.trim())
            },
          }),
          h('span', { className: 'pr-field-hint' }, t('留空就用默认目录', 'Leave empty to use the default')),
        ),
        error !== null ? h('div', { className: 'pr-error' }, error) : null,
      ),
      h(
        'div',
        { className: 'pr-modal-actions' },
        h(
          'button',
          { className: 'pr-trans-btn', disabled: busy, onClick: () => finish(null) },
          t('使用默认目录', 'Use the default folder'),
        ),
        h('div', { className: 'pr-grow' }),
        h(
          'button',
          { className: 'pr-trans-btn', disabled: busy, onClick: () => finish(null) },
          t('稍后', 'Later'),
        ),
        h(
          'button',
          { className: 'pr-send', disabled: busy || dir.trim() === '', onClick: () => finish(dir.trim()) },
          busy ? t('处理中…', 'Working…') : t('使用此目录', 'Use this folder'),
        ),
      ),
    ),
  )
}

function PaperReaderPanel() {
  const { base, error, retry } = useTransport()
  const library = useLibrary(base)
  const [selected, setSelected] = React.useState(null)
  const [selection, setSelection] = React.useState('')
  const [page, setPage] = React.useState(1)
  const translation = useTranslation(base, selected)
  const settings = useSettings(base)
  const [settingsOpen, setSettingsOpen] = React.useState(false)
  const [focus, setFocus] = React.useState(null)
  const [source, setSource] = React.useState('original')
  const [leftWidth, setLeftWidth] = React.useState(() => readNumber('paper-reader.left', 248))
  const [rightWidth, setRightWidth] = React.useState(() => readNumber('paper-reader.right', 320))
  const [leftOpen, setLeftOpen] = React.useState(() => readFlag('paper-reader.left.open', true))
  const [rightOpen, setRightOpen] = React.useState(() => readFlag('paper-reader.right.open', true))
  // The first-run prompt belongs to the very first open against the default
  // folder; answering it (either way) is remembered on the Host.
  const [onboardDismissed, setOnboardDismissed] = React.useState(false)
  const needsOnboard =
    library.loading !== true && library.onboarded !== true && library.librarySource === 'default'

  // Clicking the sidebar or the reader toolbar drops a passage that was kept for
  // the next question; clicking inside the right pane (the note editor) must not,
  // or the note could never be saved.
  React.useEffect(() => {
    const clear = (event) => {
      const target = event.target
      if (!(target instanceof Element)) return
      if (target.closest('.pr-left') === null && target.closest('.pr-center-head') === null) return
      setSelection('')
    }
    document.addEventListener('pointerdown', clear, true)
    return () => document.removeEventListener('pointerdown', clear, true)
  }, [])

  // Clicking anywhere outside a note card dismisses the highlighted passage, so
  // a stale highlight cannot linger after the reader has moved on.
  React.useEffect(() => {
    if (focus === null) return undefined
    const dismiss = (event) => {
      const target = event.target
      if (target instanceof Element && target.closest('.pr-card') !== null) return
      setFocus(null)
    }
    document.addEventListener('pointerdown', dismiss, true)
    return () => document.removeEventListener('pointerdown', dismiss, true)
  }, [focus])

  React.useEffect(() => {
    setSource('original')
  }, [selected])

  React.useEffect(() => {
    if (source === 'translated' && translation.state.status !== 'ready') setSource('original')
  }, [source, translation.state.status])

  // A different library folder cannot keep pointing the reader at a paper that
  // lives in the old one.
  const previousDir = React.useRef(library.libraryDir)
  React.useEffect(() => {
    if (previousDir.current !== '' && previousDir.current !== library.libraryDir) {
      setSelected(null)
      setSelection('')
      setFocus(null)
    }
    previousDir.current = library.libraryDir
  }, [library.libraryDir])

  React.useEffect(() => {
    try {
      window.localStorage.setItem('paper-reader.left', String(Math.round(leftWidth)))
      window.localStorage.setItem('paper-reader.right', String(Math.round(rightWidth)))
      window.localStorage.setItem('paper-reader.left.open', leftOpen ? '1' : '0')
      window.localStorage.setItem('paper-reader.right.open', rightOpen ? '1' : '0')
    } catch {
      // storage may be unavailable; widths still work for this session
    }
  }, [leftWidth, rightWidth, leftOpen, rightOpen])

  const startDrag = (side) => (event) => {
    event.preventDefault()
    const startX = event.clientX
    const startWidth = side === 'left' ? leftWidth : rightWidth
    const move = (moveEvent) => {
      const delta = moveEvent.clientX - startX
      if (side === 'left') setLeftWidth(Math.min(520, Math.max(180, startWidth + delta)))
      else setRightWidth(Math.min(640, Math.max(240, startWidth - delta)))
    }
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
  }

  return h(
    React.Fragment,
    null,
    h('style', null, CSS + katexCss),
    h(
      'div',
      {
        className: 'pr-root',
        // A PDF dropped anywhere else must not navigate the page away; only the
        // library column imports it.
        onDragOver: (event) => {
          const types = event.dataTransfer?.types
          if (types !== undefined && types !== null && Array.from(types).includes('Files')) event.preventDefault()
        },
        onDrop: (event) => {
          const types = event.dataTransfer?.types
          if (types !== undefined && types !== null && Array.from(types).includes('Files')) event.preventDefault()
        },
      },
      leftOpen
        ? h(LibraryPane, {
            base,
            library,
            selected,
            onSelect: setSelected,
            onOpenHit: (hit) => {
              setSelected({ id: hit.path, name: hit.name })
              setFocus({ page: hit.page, text: '', nonce: Date.now() })
            },
            width: leftWidth,
            onCollapse: () => setLeftOpen(false),
            onOpenSettings: () => setSettingsOpen(true),
          })
        : h('button', { className: 'pr-rail', title: t('展开论文库', 'Show library'), onClick: () => setLeftOpen(true) }, h(Icon, { name: 'chevronRight', size: 14 })),
      leftOpen ? h('div', { className: 'pr-split', onPointerDown: startDrag('left') }) : null,
      h(ContinuousViewer, {
        base,
        paper: selected,
        source,
        onSource: setSource,
        translation: translation.state,
        capability: translation.capability,
        onTranslate: translation.start,
        onCancelTranslate: translation.cancel,
        onSelection: (text) =>
          setSelection(text.slice(0, settings.settings?.chat.selectionChars ?? 6000)),
        onPage: setPage,
        focus,
      }),
      rightOpen ? h('div', { className: 'pr-split', onPointerDown: startDrag('right') }) : null,
      rightOpen
        ? h(RightPane, {
            base,
            paper: selected,
            selection,
            page,
            width: rightWidth,
            onCollapse: () => setRightOpen(false),
            onFocusNote: (note) => setFocus({ page: note.page, text: note.text, nonce: Date.now() }),
          })
        : h('button', { className: 'pr-rail right', title: t('展开对话', 'Show chat'), onClick: () => setRightOpen(true) }, '‹'),
      settingsOpen
        ? h(SettingsDialog, {
            base,
            settings: settings.settings,
            defaults: settings.defaults,
            error: settings.error,
            library,
            onLibraryChanged: library.refresh,
            onClose: () => setSettingsOpen(false),
            onSave: settings.save,
          })
        : null,
      needsOnboard && onboardDismissed !== true
        ? h(FirstRunDialog, {
            base,
            library,
            onDone: () => {
              setOnboardDismissed(true)
              library.refresh()
            },
          })
        : null,
      error !== null
        ? h(
            'div',
            { className: 'pr-status pr-error', style: { flexDirection: 'column', gap: 10 } },
            h('div', null, error),
            h(
              'button',
              { className: 'pr-import-btn', onClick: retry },
              t('重试连接', 'Reconnect'),
            ),
          )
        : null,
    ),
  )
}

export function create() {
  return {
    inject: ['slots'],
    apply(ctx) {
      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register(
          {
            name: 'sidebar.panellist',
            id: 'paper-reader',
            order: 30,
            label: () => (isZh() ? '论文阅读' : 'Paper reader'),
          },
          PanelIcon,
        ),
      )
      ctx.slots.inject('main', () =>
        ctx.slots.register({ name: 'main', key: 'paper-reader' }, PaperReaderPanel),
      )
    },
  }
}
