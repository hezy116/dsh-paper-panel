/**
 * Full build: generate the worker module, bundle the Client source with the
 * esbuild CLI, then wrap the bundle as the module-loader artifact.
 */
import { spawnSync } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { generate } from './scripts/gen-worker.mjs'
import { generate as generateKatex } from './scripts/gen-katex.mjs'
import { wrap } from './scripts/wrap.mjs'

const root = path.dirname(fileURLToPath(import.meta.url))
const isWindows = process.platform === 'win32'
const esbuild = path.join(root, 'node_modules', '.bin', isWindows ? 'esbuild.cmd' : 'esbuild')

await generate()
await generateKatex()
await mkdir(path.join(root, 'build'), { recursive: true })

const args = [
  path.join(root, 'src/client/index.jsx'),
  '--bundle',
  '--format=cjs',
  '--platform=browser',
  '--target=chrome110',
  '--external:react',
  '--minify',
  '--legal-comments=none',
  '--jsx=transform',
  '--jsx-factory=React.createElement',
  '--jsx-fragment=React.Fragment',
  `--outfile=${path.join(root, 'build/client.bundle.cjs')}`,
]

const run = spawnSync(esbuild, args, { cwd: root, stdio: 'inherit', shell: isWindows })
if (run.status !== 0) process.exit(run.status ?? 1)

const bytes = await wrap()
console.log(`built client.js (${(bytes / 1024).toFixed(0)} KiB)`)
