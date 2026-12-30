import assert from 'node:assert/strict'
import test from 'node:test'

import {
  compactThreshold,
  effectiveLimit,
  formatExactTokens,
  formatTokens,
  normalizeDefaultLimit,
  normalizePresets,
  normalizeRatio,
  parseLimitInput,
  parseTokenCount,
} from '../lib/tokens.js'
import {
  builtinThreshold,
  effectiveTrigger,
  planVirtualWindow,
  resolveCompactionPolicy,
} from '../lib/window.js'
import { foldContextLimit, initialState, selectedLimitFor } from '../lib/state.js'

const DEFAULT_POLICY = resolveCompactionPolicy(undefined, 'any', 'model')

test('parses binary token counts with optional suffixes', () => {
  assert.equal(parseTokenCount('131072'), 131072)
  assert.equal(parseTokenCount('128k'), 131072)
  assert.equal(parseTokenCount('128K'), 131072)
  assert.equal(parseTokenCount('1m'), 1048576)
  assert.equal(parseTokenCount('1.5M'), 1572864)
  assert.equal(parseTokenCount('200,000'), 200000)
  assert.equal(parseTokenCount(' 64_000 '), 64000)
  assert.equal(parseTokenCount('0'), null)
  assert.equal(parseTokenCount('-5'), null)
  assert.equal(parseTokenCount('many'), null)
  assert.equal(parseTokenCount('12kb'), null)
})

test('parses /context arguments', () => {
  assert.deepEqual(parseLimitInput(''), { kind: 'status' })
  assert.deepEqual(parseLimitInput('status'), { kind: 'status' })
  assert.deepEqual(parseLimitInput('auto'), { kind: 'set', limit: 0 })
  assert.deepEqual(parseLimitInput('OFF'), { kind: 'set', limit: 0 })
  assert.deepEqual(parseLimitInput('0'), { kind: 'set', limit: 0 })
  assert.deepEqual(parseLimitInput('@128k'), { kind: 'set', limit: 131072 })
  const invalid = parseLimitInput('lots')
  assert.equal(invalid.kind, 'invalid')
  assert.match(invalid.error, /Expected a token count/)
})

test('formats compact and exact token counts', () => {
  assert.equal(formatTokens(0), '0')
  assert.equal(formatTokens(512), '512')
  assert.equal(formatTokens(32768), '32K')
  assert.equal(formatTokens(131072), '128K')
  assert.equal(formatTokens(100000), '97.7K')
  assert.equal(formatTokens(1048576), '1M')
  assert.equal(formatExactTokens(131072), '131,072')
  assert.equal(formatExactTokens(1048576), '1,048,576')
})

test('effective limit follows the model window and caps at the smaller value', () => {
  assert.equal(effectiveLimit(0, 1048576), 1048576)
  assert.equal(effectiveLimit(0, undefined), 0)
  assert.equal(effectiveLimit(131072, 1048576), 131072)
  assert.equal(effectiveLimit(131072, 65536), 65536)
  assert.equal(effectiveLimit(131072, undefined), 131072)
})

test('compaction triggers at the configured fraction of the effective window', () => {
  assert.equal(compactThreshold(131072, 0.85), 111411)
  assert.equal(compactThreshold(65536, 0.5), 32768)
  assert.equal(compactThreshold(0, 0.85), 0)
  assert.equal(compactThreshold(undefined, 0.85), 0)
  assert.equal(normalizeRatio(0.85), 0.85)
  assert.equal(normalizeRatio(2), 0.95)
  assert.equal(normalizeRatio(0.1), 0.3)
  assert.equal(normalizeRatio('nope'), 0.85)
})

test('normalizes default limits and presets', () => {
  assert.equal(normalizeDefaultLimit(0, 32768, 1000000), 0)
  assert.equal(normalizeDefaultLimit(1000, 32768, 1000000), 32768)
  assert.equal(normalizeDefaultLimit(2000000, 32768, 1000000), 1000000)
  assert.equal(normalizeDefaultLimit(undefined, 32768, 1000000), 0)
  assert.deepEqual(normalizePresets([65536, 131072, 131072, 99999999], 32768, 1048576), [65536, 131072])
  assert.deepEqual(normalizePresets([], 32768, 1048576), [131072, 262144, 524288, 1048576])
})

test('resolves the built-in policy and per-model overrides', () => {
  assert.deepEqual(
    { ...DEFAULT_POLICY },
    { thresholdRatio: 0.9, headroomTokens: 32768, minSummaryTokens: 16384, maxTokens: 65536 },
  )
  const config = {
    thresholdRatio: 0.8,
    headroomTokens: 16384,
    maxTokens: 32768,
    minSummaryTokens: 8192,
    modelPolicies: [
      { provider: 'other', model: 'm', thresholdRatio: 0.5 },
      { provider: 'p', model: 'm', thresholdRatio: 0.7, headroomTokens: 8192 },
    ],
  }
  assert.deepEqual(
    { ...resolveCompactionPolicy(config, 'p', 'm') },
    { thresholdRatio: 0.7, headroomTokens: 8192, minSummaryTokens: 8192, maxTokens: 32768 },
  )
  assert.deepEqual(
    { ...resolveCompactionPolicy(config, 'p', 'other') },
    { thresholdRatio: 0.8, headroomTokens: 16384, minSummaryTokens: 8192, maxTokens: 32768 },
  )
})

test('built-in trigger matches compaction-basic thresholds', () => {
  assert.equal(builtinThreshold(1048576, DEFAULT_POLICY), 943718)
  assert.equal(builtinThreshold(131072, DEFAULT_POLICY), 98304)
  assert.equal(builtinThreshold(65536, DEFAULT_POLICY), 32768)
  assert.equal(builtinThreshold(0, DEFAULT_POLICY), 0)
})

test('effective trigger reports the earlier of the cap target and built-in trigger', () => {
  assert.equal(effectiveTrigger({ limit: 0, declaredWindow: 1048576, ratio: 0.85, policy: DEFAULT_POLICY }), 943718)
  assert.equal(effectiveTrigger({ limit: 131072, declaredWindow: 1048576, ratio: 0.85, policy: DEFAULT_POLICY }), 111411)
  assert.equal(effectiveTrigger({ limit: 131072, declaredWindow: 131072, ratio: 0.85, policy: DEFAULT_POLICY }), 98304)
  assert.equal(effectiveTrigger({ limit: 131072, declaredWindow: undefined, ratio: 0.85, policy: DEFAULT_POLICY }), 111411)
  assert.equal(effectiveTrigger({ limit: 1048576, declaredWindow: 1048576, ratio: 0.85, policy: DEFAULT_POLICY }), 891289)
  assert.equal(effectiveTrigger({ limit: 131072, declaredWindow: 1048576, ratio: 0.95, policy: DEFAULT_POLICY }), 124518)
})

test('plans a virtual window that moves the built-in trigger to the cap target', () => {
  const plan = planVirtualWindow({ limit: 131072, declaredWindow: 1048576, ratio: 0.85, policy: DEFAULT_POLICY })
  assert.equal(plan.virtualWindow, 144179)
  assert.equal(plan.trigger, 111411)
  assert.equal(plan.effective, 131072)
  assert.equal(builtinThreshold(plan.virtualWindow, DEFAULT_POLICY), plan.trigger)

  const small = planVirtualWindow({ limit: 131072, declaredWindow: undefined, ratio: 0.85, policy: DEFAULT_POLICY })
  assert.equal(small.virtualWindow, 144179)
  assert.equal(small.trigger, 111411)

  const full = planVirtualWindow({ limit: 1048576, declaredWindow: 1048576, ratio: 0.85, policy: DEFAULT_POLICY })
  assert.equal(full.virtualWindow, 990322)
  assert.equal(full.trigger, 891289)
  assert.equal(builtinThreshold(full.virtualWindow, DEFAULT_POLICY), 891289)
})

test('never reports a virtual window above a small declared window', () => {
  const plan = planVirtualWindow({ limit: 131072, declaredWindow: 131072, ratio: 0.85, policy: DEFAULT_POLICY })
  assert.equal(plan.virtualWindow, 131072)
  assert.equal(plan.trigger, 98304)
  assert.equal(effectiveTrigger({ limit: 131072, declaredWindow: 131072, ratio: 0.85, policy: DEFAULT_POLICY }), plan.trigger)

  const tight = planVirtualWindow({ limit: 1048576, declaredWindow: 1048576, ratio: 0.95, policy: DEFAULT_POLICY })
  assert.equal(tight.virtualWindow, 1048576)
  assert.equal(tight.trigger, 943718)
})

test('auto mode and infeasible policies leave the built-in behavior alone', () => {
  assert.equal(planVirtualWindow({ limit: 0, declaredWindow: 1048576, ratio: 0.85, policy: DEFAULT_POLICY }), null)

  const zeroHeadroom = resolveCompactionPolicy({ headroomTokens: 0 }, 'p', 'm')
  const infeasible = planVirtualWindow({ limit: 32768, declaredWindow: 1048576, ratio: 0.85, policy: zeroHeadroom })
  assert.equal(infeasible.virtualWindow, 1048576)
  assert.equal(infeasible.trigger, 943718)
  assert.equal(planVirtualWindow({ limit: 32768, declaredWindow: undefined, ratio: 0.85, policy: zeroHeadroom }), null)
})

test('custom built-in policy (ratio 0.7, headroom 16K) is honored', () => {
  const policy = resolveCompactionPolicy({ thresholdRatio: 0.7, headroomTokens: 16384, minSummaryTokens: 8192 }, 'p', 'm')
  const plan = planVirtualWindow({ limit: 131072, declaredWindow: 1048576, ratio: 0.85, policy })
  assert.equal(plan.trigger, 111411)
  assert.equal(builtinThreshold(plan.virtualWindow, policy), 111411)
})

const FOLD = { commandName: 'context', minLimit: 32768, maxLimit: 16777216 }

test('projection fold ignores unrelated events and keeps the same reference', () => {
  const state = initialState(0)
  assert.equal(foldContextLimit(state, { type: 'turn/start', data: {} }, FOLD), state)
  assert.equal(foldContextLimit(state, { type: 'command/run', data: { commandId: 'c1', name: 'model', args: 'x' } }, FOLD), state)
})

test('projection fold commits a limit only after a successful /context command', () => {
  let state = initialState(0)
  state = foldContextLimit(state, { type: 'command/run', data: { commandId: 'c1', name: 'context', args: '128k' } }, FOLD)
  assert.deepEqual(state.pendingLimit, { id: 'c1', limit: 131072 })
  assert.equal(state.selectedLimit, 0)
  state = foldContextLimit(state, { type: 'command/done', data: { commandId: 'c1', kind: 'success' } }, FOLD)
  assert.equal(state.pendingLimit, undefined)
  assert.equal(state.selectedLimit, 131072)
  assert.equal(state.selectionRevision, 1)
})

test('the live default applies until a session records a selection', () => {
  assert.equal(selectedLimitFor(undefined, 131072), 131072)
  assert.equal(selectedLimitFor(initialState(0), 262144), 262144)

  let chosen = foldContextLimit(initialState(0), { type: 'command/run', data: { commandId: 'c1', name: 'context', args: '128k' } }, FOLD)
  chosen = foldContextLimit(chosen, { type: 'command/done', data: { commandId: 'c1', kind: 'success' } }, FOLD)
  assert.equal(selectedLimitFor(chosen, 524288), 131072)

  let auto = foldContextLimit(initialState(262144), { type: 'command/run', data: { commandId: 'c2', name: 'context', args: 'auto' } }, FOLD)
  auto = foldContextLimit(auto, { type: 'command/done', data: { commandId: 'c2', kind: 'success' } }, FOLD)
  assert.equal(selectedLimitFor(auto, 524288), 0)
})

test('projection fold rejects failed or out-of-range selections and clears auto', () => {
  let state = initialState(0)
  state = foldContextLimit(state, { type: 'command/run', data: { commandId: 'c1', name: 'context', args: '999' } }, FOLD)
  assert.equal(state.pendingLimit, undefined)
  state = foldContextLimit(state, { type: 'command/done', data: { commandId: 'c1', kind: 'error' } }, FOLD)
  assert.equal(state.selectedLimit, 0)
  assert.equal(state.selectionRevision, 0)

  state = foldContextLimit(state, { type: 'command/run', data: { commandId: 'c2', name: 'context', args: 'auto' } }, FOLD)
  state = foldContextLimit(state, { type: 'command/done', data: { commandId: 'c1', kind: 'error' } }, FOLD)
  assert.deepEqual(state.pendingLimit, { id: 'c2', limit: 0 })
  state = foldContextLimit(state, { type: 'command/done', data: { commandId: 'c2', kind: 'success' } }, FOLD)
  assert.equal(state.selectedLimit, 0)
  assert.equal(state.selectionRevision, 1)
})

test('projection fold tracks the latest route from selection, header, and context events', () => {
  let state = initialState(0)
  state = foldContextLimit(state, { type: 'model/selection', data: { provider: 'p', model: 'm1' } }, FOLD)
  assert.equal(state.provider, 'p')
  assert.equal(state.model, 'm1')
  const unchanged = foldContextLimit(state, { type: 'model/selection', data: { provider: 'p', model: 'm1' } }, FOLD)
  assert.equal(unchanged, state)
  state = foldContextLimit(state, { type: 'request/header', data: { header: { config: { provider: 'q', model: 'm2' } } } }, FOLD)
  assert.equal(state.provider, 'q')
  assert.equal(state.model, 'm2')
  const before = state.revision
  state = foldContextLimit(state, { type: 'request/context', data: { provider: 'q', model: 'm2', contextWindow: 40000 } }, FOLD)
  assert.equal(state.revision, before + 1)
  assert.equal(state.provider, 'q')
})
