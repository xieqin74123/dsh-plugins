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

function loadClientModule(react = {}) {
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
    if (specifier === 'react') return react
    if (specifier === 'react-dom') return { createPortal() {} }
    throw new Error(`unexpected require: ${specifier}`)
  }
  return { definition, exports: definition.factory(require), document }
}

const { definition, exports, document } = loadClientModule()
const rawLoader = exports.__test.loadProjectionView
// The bundle runs in a vm realm, so normalize its result to host objects.
const loader = async (options) => JSON.parse(JSON.stringify(await rawLoader(options)))
const defaultLimitOps = (tokens) => JSON.parse(JSON.stringify(exports.__test.defaultLimitOps(tokens)))
const labels = { missing: 'missing', unavailable: 'unavailable' }

test('client plugin injects the services and wire the projection fallback', () => {
  assert.ok(exports.inject.includes('sessions'))
  assert.ok(exports.inject.includes('remote:session'))
  const slots = []
  const ctx = {
    effect(fn) { return fn() },
    locale: { register() { return () => {} } },
    slots: {
      inject(key, callback) { callback(key) },
      register(config, component) { slots.push({ config, component }); return () => {} },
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
  const bar = slots.find(slot => slot.config.name === 'conversation.input.right')
  const settings = slots.find(slot => slot.config.name === 'plugins.row.config')
  assert.ok(bar, 'registers the composer control')
  assert.ok(settings, 'registers the Plugins page configuration page')
  assert.equal(bar.config.id, 'context-limit')
  assert.equal(bar.config.order, 19)
  assert.equal(settings.config.key, '@local/dsh-context-limit#context-limit')
  assert.equal(settings.config.locale, 'context-limit')
  assert.equal(typeof settings.component, 'function')
  const props = bar.config.inject()
  assert.equal(JSON.stringify(props.refreshProjections('abc')), JSON.stringify({ id: 'abc' }))
  const signal = new AbortController().signal
  const request = props.fetchProjections('abc', signal)
  assert.equal(request.request.sessionId, 'abc')
  assert.equal(request.signal, signal)
})

test('default limit operations set a cap or clear the override', () => {
  assert.deepEqual(defaultLimitOps(0), [{ op: 'unset', path: ['defaultLimitTokens'] }])
  assert.deepEqual(defaultLimitOps(262144), [{ op: 'set', path: ['defaultLimitTokens'], value: 262144 }])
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

/**
 * Tiny hooks runtime for the settings page, enough to run a function component
 * and its effect once, then re-render after a click or a prop change.
 */
function createFakeReact() {
  let runtime
  const React = {
    Fragment: Symbol('Fragment'),
    createElement(type, props, ...children) {
      const nextProps = { ...(props ?? {}) }
      if (children.length === 1) nextProps.children = children[0]
      else if (children.length > 1) nextProps.children = children
      return { type, props: nextProps }
    },
    useState(initial) {
      const index = runtime.hookIndex++
      if (!(index in runtime.hooks)) runtime.hooks[index] = typeof initial === 'function' ? initial() : initial
      const set = (next) => {
        runtime.hooks[index] = typeof next === 'function' ? next(runtime.hooks[index]) : next
      }
      return [runtime.hooks[index], set]
    },
    useEffect(effect, deps) {
      const index = runtime.hookIndex++
      const previous = runtime.effects[index]
      const changed = previous === undefined || deps === undefined || deps.length !== previous.length ||
        deps.some((value, at) => !Object.is(value, previous[at]))
      if (changed) runtime.pendingEffects.push({ index, effect, deps })
    },
  }
  const render = (component, props) => {
    runtime ??= { hooks: [], effects: [], pendingEffects: [], hookIndex: 0 }
    for (let pass = 0; pass < 10; pass++) {
      runtime.hookIndex = 0
      runtime.pendingEffects = []
      const tree = component(props)
      for (const pending of runtime.pendingEffects) {
        runtime.effects[pending.index] = pending.deps
        pending.effect()
      }
      if (runtime.pendingEffects.length === 0) return tree
    }
    throw new Error('settings component did not settle')
  }
  return { React, render }
}

function walkTree(node, visit) {
  if (node === null || node === undefined || typeof node === 'boolean') return
  if (Array.isArray(node)) {
    for (const child of node) walkTree(child, visit)
    return
  }
  if (typeof node !== 'object') return
  visit(node)
  if (node.props?.children !== undefined) walkTree(node.props.children, visit)
}

function findAll(tree, predicate) {
  const found = []
  walkTree(tree, (node) => {
    if (node.type !== undefined && predicate(node)) found.push(node)
  })
  return found
}

const t = (key, params) => params === undefined ? key : `${key}:${JSON.stringify(params)}`

function makeConfigForm(defaultLimitTokens, mutate) {
  return {
    state: {
      status: 'ready',
      value: { defaultLimitTokens },
      base: { defaultLimitTokens: 0 },
      user: defaultLimitTokens === 0 ? {} : { defaultLimitTokens },
      revision: 1,
      writable: true,
    },
    mutate,
  }
}

test('settings page renders and saves a preset default limit', async () => {
  const fake = createFakeReact()
  const { exports: clientExports } = loadClientModule(fake.React)
  const Panel = clientExports.__test.DefaultLimitPanel
  const mutations = []
  const form = (tokens) => makeConfigForm(tokens, async (ops) => {
    mutations.push(JSON.parse(JSON.stringify(ops)))
    return true
  })

  let tree = fake.render(Panel, { view: 'page', form: form(0), t })
  assert.equal(findAll(tree, node => node.props.key === 'auto')[0].props['aria-current'], 'true')
  assert.equal(findAll(tree, node => node.props.key === 'preset-262144')[0].props['aria-current'], undefined)

  await findAll(tree, node => node.props.key === 'preset-262144')[0].props.onClick()
  assert.deepEqual(mutations, [[{ op: 'set', path: ['defaultLimitTokens'], value: 262144 }]])

  tree = fake.render(Panel, { view: 'page', form: form(262144), t })
  assert.equal(findAll(tree, node => node.props.key === 'preset-262144')[0].props['aria-current'], 'true')
  assert.equal(findAll(tree, node => node.props.key === 'auto')[0].props['aria-current'], undefined)

  await findAll(tree, node => node.props.key === 'auto')[0].props.onClick()
  assert.deepEqual(mutations[1], [{ op: 'unset', path: ['defaultLimitTokens'] }])
})

test('settings page validates and saves a custom default limit', async () => {
  const fake = createFakeReact()
  const { exports: clientExports } = loadClientModule(fake.React)
  const Panel = clientExports.__test.DefaultLimitPanel
  const mutations = []
  const form = makeConfigForm(0, async (ops) => {
    mutations.push(JSON.parse(JSON.stringify(ops)))
    return true
  })

  let tree = fake.render(Panel, { view: 'page', form, t })
  findAll(tree, node => node.props.key === 'input')[0].props.onChange({ target: { value: 'not-a-number' } })
  tree = fake.render(Panel, { view: 'page', form, t })
  await findAll(tree, node => node.props.key === 'apply')[0].props.onClick()
  tree = fake.render(Panel, { view: 'page', form, t })
  assert.match(String(findAll(tree, node => node.props.role === 'alert')[0].props.children), /defaults\.invalid/)
  assert.equal(mutations.length, 0)

  findAll(tree, node => node.props.key === 'input')[0].props.onChange({ target: { value: '512k' } })
  tree = fake.render(Panel, { view: 'page', form, t })
  assert.equal(findAll(tree, node => node.props.key === 'apply')[0].props.disabled, false)
  await findAll(tree, node => node.props.key === 'apply')[0].props.onClick()
  assert.deepEqual(mutations, [[{ op: 'set', path: ['defaultLimitTokens'], value: 524288 }]])
})

test('settings page explains an unavailable form and renders a summary', async () => {
  const fake = createFakeReact()
  const { exports: clientExports } = loadClientModule(fake.React)
  const Panel = clientExports.__test.DefaultLimitPanel
  const unavailable = fake.render(Panel, { view: 'page', form: undefined, t })
  assert.match(JSON.stringify(unavailable), /defaults\.unavailable/)
  const summary = fake.render(Panel, {
    view: 'summary',
    form: makeConfigForm(131072, async () => true),
    t,
  })
  assert.equal(summary.type, 'span')
  assert.match(JSON.stringify(summary), /defaults\.summary/)
})
