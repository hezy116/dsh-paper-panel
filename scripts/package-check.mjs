/**
 * Release checks for both bundles.
 *
 * Everything a DSH bundle must ship is verified without a browser: the manifest
 * fields, the `files` whitelist actually containing each runtime file, the locale
 * metadata pointing at an existing detail document, a valid icon under the size
 * limit, the patch rows matching the package names, and — for the optional
 * translation bundle — that it does not import anything from the core package.
 */
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(root, '..')

const problems = []
const check = (condition, message) => {
  if (!condition) problems.push(message)
}

async function readJson(file) {
  return JSON.parse(await fsp.readFile(file, 'utf8'))
}

async function exists(file) {
  try {
    await fsp.stat(file)
    return true
  } catch {
    return false
  }
}

/** Every import specifier in a JS file (relative ones only matter here). */
async function relativeImports(directory) {
  const found = []
  const walk = async (dir) => {
    for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(full)
        continue
      }
      if (!entry.name.endsWith('.js') && !entry.name.endsWith('.mjs')) continue
      const text = await fsp.readFile(full, 'utf8')
      for (const match of text.matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"]*)['"]/g)) {
        found.push({ file: path.relative(repo, full), specifier: match[1] })
      }
    }
  }
  await walk(directory)
  return found
}

async function verifyBundle(directory, expected) {
  const dir = path.join(repo, directory)
  const manifestPath = path.join(dir, 'package.json')
  check(await exists(manifestPath), `${directory}: package.json is missing`)
  if (!(await exists(manifestPath))) return
  const manifest = await readJson(manifestPath)

  check(manifest.name === expected.name, `${directory}: name must be ${expected.name}`)
  check(typeof manifest.version === 'string' && manifest.version.length > 0, `${directory}: version is missing`)
  check(manifest.type === 'module', `${directory}: type must be module`)
  check(manifest.license === 'MIT', `${directory}: license must be MIT`)
  check(manifest.dsh?.bundle?.patch === './cordis.patch.yml', `${directory}: dsh.bundle.patch is wrong`)
  check(manifest.exports?.['.'] !== undefined, `${directory}: exports["."] is missing`)
  check(manifest.exports?.['./locale/*.json'] !== undefined, `${directory}: locale export is missing`)
  check(manifest.exports?.['./icon'] !== undefined, `${directory}: icon export is missing`)

  // Locale files: usable metadata, existing detail document.
  for (const locale of ['en', 'zh']) {
    const file = path.join(dir, 'locale', `${locale}.json`)
    check(await exists(file), `${directory}: locale/${locale}.json is missing`)
    if (!(await exists(file))) continue
    const parsed = await readJson(file)
    check(typeof parsed.meta?.title === 'string' && parsed.meta.title !== '', `${directory}: ${locale} meta.title is empty`)
    check(
      typeof parsed.meta?.description === 'string' && parsed.meta.description.length > 20,
      `${directory}: ${locale} meta.description is too short`,
    )
    if (typeof parsed.meta?.detail === 'string') {
      check(await exists(path.join(dir, parsed.meta.detail)), `${directory}: ${locale} meta.detail file is missing`)
    } else {
      problems.push(`${directory}: ${locale} meta.detail is missing`)
    }
  }

  // Icon: valid SVG under the 256 KiB limit.
  const icon = path.join(dir, 'icon.svg')
  check(await exists(icon), `${directory}: icon.svg is missing`)
  if (await exists(icon)) {
    const info = await fsp.stat(icon)
    const text = await fsp.readFile(icon, 'utf8')
    check(info.size <= 256 * 1024, `${directory}: icon is larger than 256 KiB`)
    check(/<svg[\s>]/.test(text), `${directory}: icon.svg is not an SVG`)
  }

  // The patch must insert exactly the row that loads this package.
  const patch = await fsp.readFile(path.join(dir, 'cordis.patch.yml'), 'utf8').catch(() => '')
  check(patch.includes(`name: ${manifest.name}`), `${directory}: patch does not insert ${manifest.name}`)
  check(patch.includes(`id: ${expected.row}`), `${directory}: patch row id must be ${expected.row}`)

  // `files` must contain every runtime path (a packed bundle drops the rest).
  const files = Array.isArray(manifest.files) ? manifest.files : []
  check(files.length > 0, `${directory}: files whitelist is empty`)
  const required = expected.required
  for (const entry of required) {
    const listed = files.some((pattern) => pattern === entry || pattern.startsWith(`${entry}/`) || entry.startsWith(`${pattern}/`))
    check(listed, `${directory}: files must include ${entry}`)
    check(await exists(path.join(dir, entry)), `${directory}: ${entry} does not exist`)
  }

  return { manifest }
}

const core = await verifyBundle('.', {
  name: 'dsh-paper-panel',
  row: 'paper-reader',
  required: ['index.js', 'client.js', 'cordis.patch.yml', 'locale', 'docs', 'src/host', 'icon.svg'],
})
const latex = await verifyBundle('latex', {
  name: 'dsh-paper-panel-latex',
  row: 'paper-reader-latex',
  required: ['index.js', 'cordis.patch.yml', 'locale', 'docs', 'src', 'icon.svg'],
})

// The installed client artifact must be current with the sources it is built from.
const client = path.join(repo, 'client.js')
check(await exists(client), 'client.js is missing (run: pnpm run build)')
if (await exists(client)) {
  const clientInfo = await fsp.stat(client)
  const indexInfo = await fsp.stat(path.join(repo, 'src/client/index.jsx'))
  check(
    clientInfo.size > 500 * 1024,
    `client.js looks too small (${Math.round(clientInfo.size / 1024)} KiB); run: pnpm run build`,
  )
  check(
    clientInfo.mtimeMs >= indexInfo.mtimeMs - 1000,
    'client.js is older than src/client/index.jsx; run: pnpm run build',
  )
}

// The optional bundle must be publishable on its own: no imports from the core.
for (const entry of await relativeImports(path.join(repo, 'latex/src'))) {
  const resolved = path.resolve(repo, path.dirname(entry.file), entry.specifier)
  const inside = resolved.startsWith(path.join(repo, 'latex'))
  check(inside, `${entry.file}: imports ${entry.specifier}, which leaves the latex package`)
}
const latexIndex = await fsp.readFile(path.join(repo, 'latex/index.js'), 'utf8')
check(!/from '\.\.\/src\//.test(latexIndex), 'latex/index.js must not import from the core package')
check(latexIndex.includes("ctx.provide(TRANSLATION_SERVICE, api)"), 'latex/index.js must provide the translation service')

// The core must not reach into the optional bundle.
for (const entry of await relativeImports(path.join(repo, 'src/host'))) {
  check(!entry.specifier.includes('../../latex'), `${entry.file}: the core must not import the latex bundle`)
}
const coreIndex = await fsp.readFile(path.join(repo, 'index.js'), 'utf8')
check(!/latex\/src/.test(coreIndex), 'index.js must not import the latex bundle')

if (problems.length > 0) {
  console.error(`package check failed (${problems.length}):`)
  for (const problem of problems) console.error(`  - ${problem}`)
  process.exit(1)
}
console.log(
  `package check ok: ${core.manifest.name}@${core.manifest.version}, ${latex.manifest.name}@${latex.manifest.version}`,
)
