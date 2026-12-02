/**
 * Boot breadcrumbs for the Host half.
 *
 * The Web panel can only report that it cannot reach the Host; this file says
 * whether the Host module was evaluated at all, and `apply()` appends its own
 * lines to the same file. A row that never mounts leaves no file behind; a row
 * whose later import throws leaves only the first line.
 *
 * The write happens inside this module's own evaluation, which runs before the
 * sibling imports of `index.js` are evaluated.
 */
import { appendFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const BOOT_LOG = path.join(os.tmpdir(), 'dsh-paper-panel-boot.log')

export function bootTrace(message) {
  try {
    appendFileSync(BOOT_LOG, `${new Date().toISOString()} pid=${process.pid} ${message}\n`, 'utf8')
  } catch {
    // diagnostics must never break the plugin
  }
}

bootTrace('host module evaluation started')
