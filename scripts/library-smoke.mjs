/**
 * Offline check for the library: arXiv import, dedupe, listing, display names.
 * Uses a scratch library under build/ so the user's folder is untouched.
 */
import assert from 'node:assert/strict'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { importArxiv, listLibrary, renameFolder, renamePaper } from '../src/host/library.js'
import { freshScratch } from './scratch.mjs'

const dir = await freshScratch('library')

const first = await importArxiv(dir, '2501.01423')
assert.equal(first.imported, true, 'first import downloads the paper')
assert.ok(first.id.endsWith('.pdf'))
const bytes = await fsp.readFile(path.join(dir, first.id))
assert.equal(String.fromCharCode(...bytes.subarray(0, 5)), '%PDF-')
console.log(`imported ${first.id} (${(bytes.length / 1024 / 1024).toFixed(2)} MiB)`)

const second = await importArxiv(dir, 'https://arxiv.org/abs/2501.01423')
assert.equal(second.imported, false, 'a second import is deduplicated')
assert.equal(second.id, first.id)

const listed = await listLibrary(dir)
assert.equal(listed.papers.length, 1)
assert.equal(listed.papers[0].arxivId, '2501.01423')
assert.ok(listed.papers[0].title?.length > 5)
console.log('title:', listed.papers[0].title)

await renamePaper(dir, first.id, '重建与生成：VA-VAE 精读')
const renamed = await listLibrary(dir)
assert.equal(renamed.papers[0].displayName, '重建与生成：VA-VAE 精读')

await fsp.mkdir(path.join(dir, '扩散模型'), { recursive: true })
await fsp.copyFile(path.join(dir, first.id), path.join(dir, '扩散模型', 'copy.pdf'))
await renameFolder(dir, '扩散模型', 'Diffusion')
const withFolder = await listLibrary(dir)
assert.equal(withFolder.papers.length, 2)
assert.equal(withFolder.folders.length, 1)
assert.equal(withFolder.folders[0].displayName, 'Diffusion')

console.log('library smoke ok: import, dedupe, names, folders')
