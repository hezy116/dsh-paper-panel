/**
 * Wrap an esbuild CommonJS bundle into the module-loader artifact the Web app
 * serves for this package's `./client` export:
 *
 *   window.__ModuleLoader__.load({ id, factory(require) { ... } })
 *
 * The factory body runs the bundle with the loader's `require`, so `react`
 * resolves from the shared module table, and returns the Client plugin.
 */
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export async function wrap(bundlePath = path.join(root, 'build/client.bundle.cjs')) {
  const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
  const bundle = await readFile(bundlePath, 'utf8')
  const artifact = [
    'window.__ModuleLoader__.load({',
    `  id: ${JSON.stringify(pkg.name)},`,
    '  factory(require) {',
    '    var module = { exports: {} };',
    '    var exports = module.exports;',
    '    (function (module, exports, require) {',
    bundle,
    '    })(module, module.exports, require);',
    '    return module.exports.create(require);',
    '  },',
    '});',
    '',
  ].join('\n')
  await writeFile(path.join(root, 'client.js'), artifact)
  return artifact.length
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const bytes = await wrap()
  console.log(`built client.js (${(bytes / 1024).toFixed(0)} KiB)`)
}
