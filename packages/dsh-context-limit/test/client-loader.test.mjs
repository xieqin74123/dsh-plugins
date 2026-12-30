import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const source = readFileSync(join(root, 'client.js'), 'utf8')

const VIEW = {
  selectedLimit: 131072,
  pending: false,
  provider: 'deepseek-official',
  model: 'deepseek-flash',
  thresholdRatio: 0.85,
  presets: [131072, 262144, 524288, 1048576],
  minLimitTokens: 32768,
  maxLimitTokens: 16777216,
  autoCompact: true,
  modelWindow: 1048576,
  effectiveLimit: 131072,
  triggerTokens: 111411,
  capActive: true,
  compactionState: 'ok',
  commandsEnabled: true,
  revision: 3,
}

function loadClientModule() {
  const document = {
    querySelector() { return null },
    createElement() { return { dataset: {}, textContent: '', remove() {} } },
    head: { appendChild() {} },
  }
  const sandbox = {
    window: {
      __ModuleLoader__: {
        definition: undefined,
        load(definition) { this.definition = definition },
      },
    },
    document,
    console,
    setTimeout,
    clearTimeout,
    AbortController,
  }
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  const definition = sandbox.window.__ModuleLoader__.definition
  assert.ok(definition, 'bundle registers a factory')
  assert.equal(definition.id, '@local/dsh-context-limit')
  const require = (specifier) => {
    if (specifier === 'react') return {}
    if (specifier === 'react-dom') return { createPortal() {} }
    throw new Error(`unexpected require: ${specifier}`)
  }
  return { definition, exports: definition.factory(require), document }
}

const { definition, exports, document } = loadClientModule()
const rawLoader = exports.__test.loadProjectionView
// The bundle runs in a vm realm, so normalize its result to host objects.
const loader = async (options) => JSON.parse(JSON.stringify(await rawLoader(options)))
const labels = { missing: 'missing', unavailable: 'unavailable' }

test('client plugin injects the services and wire the projection fallback', () => {
  assert.ok(exports.inject.includes('sessions'))
  assert.ok(exports.inject.includes('remote:session'))
  let slot
  const ctx = {
    effect(fn) { return fn() },
    locale: { register() { return () => {} } },
    slots: {
      inject(key, callback) { callback(key) },
      register(config, component) { slot = { config, component }; return () => {} },
    },
    remote: {
      commands: { execute() {} },
      session: {
        projections(request, signal) {
          return { request, signal }
        },
      },
    },
    sessions: {
      refreshProjections(id) { return { id } },
    },
  }
  exports.apply(ctx)
  assert.equal(slot.config.name, 'conversation.input.right')
  assert.equal(slot.config.id, 'context-limit')
  assert.equal(slot.config.order, 19)
  const props = slot.config.inject()
  assert.equal(JSON.stringify(props.refreshProjections('abc')), JSON.stringify({ id: 'abc' }))
  const signal = new AbortController().signal
  const request = props.fetchProjections('abc', signal)
  assert.equal(request.request.sessionId, 'abc')
  assert.equal(request.signal, signal)
})

test('refreshes the shared store first, then reads the exact projection', async () => {
  const calls = []
  const result = await loader({
    sessionId: 's1',
    refreshProjections: async (id) => { calls.push(`refresh:${id}`) },
    fetchProjections: async (id, signal) => {
      calls.push(`fetch:${id}:${signal === undefined ? 'no-signal' : 'signal'}`)
      return { ok: true, value: { kind: 'sequenced', asOfSeq: 7, values: { 'context-limit': VIEW } } }
    },
    signal: undefined,
    labels,
  })
  assert.deepEqual(calls, ['refresh:s1', 'fetch:s1:no-signal'])
  assert.deepEqual(result, { view: VIEW })
})

test('a stale store refresh failure does not hide a readable projection', async () => {
  const result = await loader({
    sessionId: 's1',
    refreshProjections: async () => { throw new Error('store busy') },
    fetchProjections: async () => ({
      ok: true,
      value: { kind: 'sequenced', asOfSeq: 7, values: { 'context-limit': VIEW } },
    }),
    labels,
  })
  assert.deepEqual(result, { view: VIEW })
})

test('a bare value map is accepted as well as a sequenced result', async () => {
  const result = await loader({
    sessionId: 's1',
    refreshProjections: async () => {},
    fetchProjections: async () => ({ 'context-limit': VIEW }),
    labels,
  })
  assert.deepEqual(result, { view: VIEW })
})

test('a failed projection RPC reports its error message', async () => {
  const result = await loader({
    sessionId: 's1',
    refreshProjections: async () => {},
    fetchProjections: async () => ({ ok: false, error: { message: 'session projection read failed' } }),
    labels,
  })
  assert.deepEqual(result, { error: 'session projection read failed' })
})

test('a thrown fetch error falls back to the unavailable text', async () => {
  const result = await loader({
    sessionId: 's1',
    refreshProjections: async () => {},
    fetchProjections: async () => { throw new Error('network down') },
    labels,
  })
  assert.deepEqual(result, { error: 'network down' })
  const noMessage = await loader({
    sessionId: 's1',
    refreshProjections: async () => {},
    fetchProjections: async () => { throw 'nope' },
    labels,
  })
  assert.deepEqual(noMessage, { error: 'unavailable' })
})

test('a projection block without our key is reported as missing', async () => {
  const empty = await loader({
    sessionId: 's1',
    refreshProjections: async () => {},
    fetchProjections: async () => ({
      ok: true,
      value: { kind: 'sequenced', asOfSeq: 7, values: { title: 'Hello' } },
    }),
    labels,
  })
  assert.deepEqual(empty, { error: 'missing' })
  const migration = await loader({
    sessionId: 's1',
    refreshProjections: async () => {},
    fetchProjections: async () => ({
      ok: true,
      value: { kind: 'migration-required', values: { title: 'Hello' } },
    }),
    labels,
  })
  assert.deepEqual(migration, { error: 'missing' })
})

test('missing fetch support surfaces the refresh failure or unavailable text', async () => {
  const noFetch = await loader({
    sessionId: 's1',
    refreshProjections: async () => {},
    fetchProjections: undefined,
    labels,
  })
  assert.deepEqual(noFetch, { error: 'unavailable' })
  const refreshFailed = await loader({
    sessionId: 's1',
    refreshProjections: async () => { throw new Error('offline') },
    fetchProjections: undefined,
    labels,
  })
  assert.deepEqual(refreshFailed, { error: 'offline' })
})
