/**
 * Offline smoke test for the built client artifact.
 *
 * It does not render the UI. It proves that client.js registers a factory with
 * the package id, that the factory materializes the plugin (pdf.js included),
 * and that apply() registers the sidebar entry and the main panel without
 * touching the DOM.
 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

globalThis.window = {
  __ModuleLoader__: {
    load(spec) {
      globalThis.__paperReaderSpec = spec
    },
  },
}
const RealBlob = globalThis.Blob
globalThis.Blob = class Blob {
  constructor(parts, options) {
    this.parts = parts
    this.options = options
  }
}
globalThis.URL.createObjectURL = () => 'blob:paper-reader-worker'

require('../client.js')

const spec = globalThis.__paperReaderSpec
assert.ok(spec, 'client.js must call __ModuleLoader__.load')
assert.equal(spec.id, 'dsh-paper-panel')
assert.equal(typeof spec.factory, 'function')

const React = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  Fragment: Symbol('react.fragment'),
  useState: (initial) => [initial, () => {}],
  useEffect: () => {},
  useMemo: (factory) => factory(),
  useRef: () => ({ current: null }),
}
const unknown = []
const plugin = spec.factory((name) => {
  if (name === 'react') return React
  unknown.push(name)
  throw new Error(`unexpected module request: ${name}`)
})
assert.equal(typeof plugin.apply, 'function')
assert.deepEqual(plugin.inject, ['slots'])

const registrations = []
const ctx = {
  slots: {
    inject(key, callback) {
      callback()
      return () => {}
    },
    register(registration, component) {
      registrations.push({ registration, component })
      return () => {}
    },
  },
}
plugin.apply(ctx)

const ids = registrations.map(({ registration }) => `${registration.name}:${registration.id ?? registration.key}`)
assert.deepEqual(ids, ['sidebar.panellist:paper-reader', 'main:paper-reader'])
assert.equal(typeof registrations[0].component, 'function')
assert.equal(typeof registrations[1].component, 'function')
assert.deepEqual(unknown, [])
globalThis.Blob = RealBlob
console.log('client smoke test ok:', ids.join(', '))
