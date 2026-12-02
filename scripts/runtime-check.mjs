/**
 * Load the Host half in the same runtime the app uses (Electron as Node).
 * Temporary diagnostic: `node.cmd` sets ELECTRON_RUN_AS_NODE=1 --expose-internals.
 */
const routes = []
const ctx = {
  get(name) {
    if (name === 'webServer') {
      return {
        register(route) {
          routes.push(route)
          return () => {}
        },
      }
    }
    return undefined
  },
  effect(effect) {
    return effect()
  },
  logger: { info: (message) => console.log('[host]', message), warn: (message) => console.warn('[host]', message) },
}

try {
  const mod = await import('../index.js')
  console.log('module loaded, exports:', Object.keys(mod).join(','))
  mod.apply(ctx, { libraryDir: process.env.PAPER_READER_LIBRARY ?? process.cwd() })
  console.log('apply ok, routes:', routes.map((route) => `${route.kind}:${route.path}`).join(','))
} catch (error) {
  console.error('FAILED:', error?.stack ?? error)
  process.exitCode = 1
}
