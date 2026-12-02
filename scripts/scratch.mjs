/** Shared scratch directory for offline tests, outside the user's library. */
import { promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export function scratchDir(name) {
  return path.join(os.tmpdir(), 'dsh-paper-panel-tests', name)
}

export async function freshScratch(name) {
  const dir = scratchDir(name)
  await fsp.rm(dir, { recursive: true, force: true })
  await fsp.mkdir(dir, { recursive: true })
  return dir
}
