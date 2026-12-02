/**
 * dsh-paper-panel-latex — the optional Chinese-edition backend.
 *
 * The core paper-reader plugin is pure Node: import, read, chat, notes, search.
 * Turning a paper into a Chinese edition means rewriting its LaTeX source and
 * recompiling it with XeLaTeX, which needs a TeX installation the core must not
 * require. So this second bundle owns the whole pipeline and publishes it as the
 * `paperReaderTranslation` service; the core routes to it when it is installed
 * and explains that it is missing when it is not.
 *
 * The bundle declares no dependencies: everything it needs is Node built-ins
 * plus the TeX binaries found on the machine.
 */
import {
  checkCompilable,
  forgetCapability,
  okMarkerPath,
  paperArxivId,
} from './src/capability.js'
import {
  cancelTranslation,
  configure,
  exportPaths,
  startTranslation,
  translatedPdfPath,
  translationStatus,
} from './src/jobs.js'

export const name = 'dsh-paper-panel-latex'

export const TRANSLATION_SERVICE = 'paperReaderTranslation'

/** @param {import('@deepseek-ai/cordis').Context} ctx */
export function apply(ctx, config) {
  configure(config)

  const api = {
    version: 1,
    checkCompilable,
    forgetCapability,
    paperArxivId,
    okMarkerPath,
    translationStatus,
    startTranslation,
    cancelTranslation,
    translatedPdfPath,
    exportPaths,
  }

  try {
    ctx.provide(TRANSLATION_SERVICE, api)
    ctx.logger?.info?.('paper-reader-latex: Chinese edition backend registered')
  } catch (error) {
    ctx.logger?.warn?.(`paper-reader-latex: cannot provide ${TRANSLATION_SERVICE}: ${String(error)}`)
    throw error
  }
}
