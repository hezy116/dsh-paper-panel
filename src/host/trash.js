/**
 * Plugin-side trash: deleting a paper moves the file into `.paper-reader/trash`
 * instead of removing it, and the manifest keeps enough to restore it later.
 */
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { resolveInside } from './library.js'

export function trashDir(libraryDir) {
  return path.join(libraryDir, '.paper-reader', 'trash')
}

function manifestPath(libraryDir) {
  return path.join(trashDir(libraryDir), 'manifest.json')
}

async function readManifest(libraryDir) {
  try {
    const parsed = JSON.parse(await fsp.readFile(manifestPath(libraryDir), 'utf8'))
    if (Array.isArray(parsed?.items)) return { version: 1, items: parsed.items }
  } catch {
    // no trash yet
  }
  return { version: 1, items: [] }
}

async function writeManifest(libraryDir, manifest) {
  const target = manifestPath(libraryDir)
  await fsp.mkdir(path.dirname(target), { recursive: true })
  const temporary = `${target}.${process.pid}.tmp`
  await fsp.writeFile(temporary, JSON.stringify(manifest, null, 2), 'utf8')
  await fsp.rename(temporary, target)
}

function randomId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

export async function moveToTrash(libraryDir, relative) {
  const file = resolveInside(libraryDir, relative)
  if (file === null) throw new Error('bad path')
  let stat
  try {
    stat = await fsp.stat(file)
  } catch {
    throw new Error('paper not found')
  }
  if (!stat.isFile()) throw new Error('not a file')

  const dir = trashDir(libraryDir)
  await fsp.mkdir(dir, { recursive: true })
  const id = randomId()
  const stored = `${id}${path.extname(relative)}`
  await fsp.rename(file, path.join(dir, stored))

  const manifest = await readManifest(libraryDir)
  manifest.items.push({
    id,
    original: relative,
    stored,
    name: path.basename(relative),
    size: stat.size,
    deletedAt: Date.now(),
  })
  await writeManifest(libraryDir, manifest)
  return { id, original: relative }
}

export async function listTrash(libraryDir) {
  const manifest = await readManifest(libraryDir)
  return manifest.items.slice().sort((a, b) => b.deletedAt - a.deletedAt)
}

export async function restoreTrash(libraryDir, id) {
  const manifest = await readManifest(libraryDir)
  const index = manifest.items.findIndex((item) => item.id === id)
  if (index < 0) throw new Error('trash item not found')
  const item = manifest.items[index]
  const from = path.join(trashDir(libraryDir), item.stored)
  let target = resolveInside(libraryDir, item.original)
  if (target === null) throw new Error('bad path')
  if (await fsp.stat(target).then(() => true, () => false)) {
    const extension = path.extname(target)
    target = path.join(
      path.dirname(target),
      `${path.basename(target, extension)} (restored ${manifest.items.length})${extension}`,
    )
  }
  await fsp.mkdir(path.dirname(target), { recursive: true })
  await fsp.rename(from, target)
  manifest.items.splice(index, 1)
  await writeManifest(libraryDir, manifest)
  return {
    id,
    restored: path.relative(libraryDir, target).split(path.sep).join('/'),
    original: item.original,
  }
}
