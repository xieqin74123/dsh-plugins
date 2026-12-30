/**
 * Context-window cap and automatic compaction for DeepSeek Harness.
 *
 * The plugin adds a session-durable bar above the composer for choosing a
 * conversation-level context upper limit: follow the model, pick a preset
 * (128K/256K/512K/1M), or set a custom token count. The selection lives in
 * a `context-limit` session projection, so reloads, reconnects, and resumed
 * sessions keep it.
 *
 * The built-in `compaction-basic` backend already owns automatic compaction,
 * its durable lock, summary budgets, overflow recovery, and failure guards. To
 * move its pressure trigger to the selected cap without reimplementing any of
 * that, the plugin reports a virtual context window through
 * `ctx.llm.resolveModelInfo()`: a window whose built-in trigger equals
 * `thresholdRatio` of the effective cap, never above the model's declared
 * window. Auto mode leaves both methods untouched, so installing the plugin
 * does not change default behavior.
 *
 * `ctx.llm.prepareCall()` is wrapped only to report the effective cap as the
 * request's `contextWindow`, so `request/context`, the built-in context meter,
 * and routing budgets follow the working cap. Both wrappers are installed on
 * the shared service instance and restored exactly on unload; their effects are
 * scoped to the Agent that initiated the call (`ctx.agents.currentInitiator()`)
 * and to the route it is actually using.
 *
 * @module @local/dsh-context-limit
 */

import z from '@deepseek-ai/schemastery'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { z as zod } from 'zod'

import {
  DEFAULT_PRESETS,
  DEFAULT_THRESHOLD_RATIO,
  MAX_LIMIT_TOKENS,
  MIN_LIMIT_TOKENS,
  effectiveLimit,
  formatExactTokens,
  formatTokens,
  normalizeDefaultLimit,
  normalizePresets,
  normalizeRatio,
  parseLimitInput,
} from './lib/tokens.js'
import {
  builtinThreshold,
  effectiveTrigger,
  planVirtualWindow,
  resolveCompactionPolicy,
} from './lib/window.js'
import { foldContextLimit, initialState, selectedLimitFor } from './lib/state.js'

/** Loader plugin name. */
export const name = 'context-limit'

/** Required services; `commands`, `llm`, `agents`, and `agentPresets` are optional. */
export const inject = ['sessionProjections', 'tokenMeter']

/** Tunables live in the user's patch layer so they survive upgrades. */
export const Config = z.object({
  /**
   * Initial cap for sessions without a recorded choice; `0` follows the model.
   * Volatile so the Plugins page can edit it in place without restarting.
   */
  defaultLimitTokens: z.number().default(0).volatile(),
  /** Preset token limits offered by the menu and `/context`. */
  presets: z.array(z.number()).default([...DEFAULT_PRESETS]),
  /** Fraction of the effective window at which the cap-based trigger runs. */
  thresholdRatio: z.number().default(DEFAULT_THRESHOLD_RATIO),
  /** Smallest selectable cap. */
  minLimitTokens: z.number().default(MIN_LIMIT_TOKENS),
  /** Largest selectable cap. */
  maxLimitTokens: z.number().default(MAX_LIMIT_TOKENS),
  /** Add cap-based compaction; off keeps only the built-in model-window policy. */
  autoCompact: z.boolean().default(true),
  /** Register the human `/context` command. */
  enableCommands: z.boolean().default(true),
})

const COMMAND_NAME = 'context'
const PROJECTION_KEY = 'context-limit'
const CORDIS_ORIGINAL = Symbol.for('cordis.original')

const SETTINGS_KIND = 'session-settings'
const SETTINGS_HEADER = 'Session settings — set by the user in the composer bars and in effect until the user changes them:'
const SETTINGS_SECTION = 'Context limit'

const stateSchema = zod.object({
  /** Chosen cap in tokens; `0` follows the model's declared window. */
  selectedLimit: zod.number(),
  /** In-flight `/context` selection; committed only after a successful command. */
  pendingLimit: zod.object({
    id: zod.string(),
    limit: zod.number(),
  }).optional(),
  /** Bumped on each successful selection so a re-applied limit is observable. */
  selectionRevision: zod.number(),
  /** Latest observed model route, for view context. */
  provider: zod.string(),
  model: zod.string(),
  revision: zod.number(),
})

const viewSchema = zod.object({
  selectedLimit: zod.number(),
  pending: zod.boolean(),
  provider: zod.string(),
  model: zod.string(),
  thresholdRatio: zod.number(),
  presets: zod.array(zod.number()),
  minLimitTokens: zod.number(),
  maxLimitTokens: zod.number(),
  autoCompact: zod.boolean(),
  /** Adapter-declared window for the current route; `0` while unknown. */
  modelWindow: zod.number(),
  /** Effective working window: cap capped by the model window, or model window in auto. */
  effectiveLimit: zod.number(),
  /** Token pressure at which automatic compaction will run; `0` while unknown. */
  triggerTokens: zod.number(),
  /** Whether the cap-based trigger is active for this route. */
  capActive: zod.boolean(),
  /** Automatic compaction backend state for this route: ok, missing, disabled, or unknown. */
  compactionState: zod.string(),
  /** Whether `/context` commands are enabled in configuration. */
  commandsEnabled: zod.boolean(),
  revision: zod.number(),
})

function positiveInteger(value, fallback, minimum, maximum) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(maximum, Math.max(minimum, Math.floor(number)))
}

/** Read a plain or volatile (`{ get() }`) configuration value. */
function configValue(value) {
  if (value !== null && typeof value === 'object' && typeof value.get === 'function') {
    try {
      return value.get()
    } catch {
      return undefined
    }
  }
  return value
}

function errorMessage(error) {
  if (error instanceof Error && error.message.length > 0) return error.message
  return String(error)
}

function warn(ctx, message) {
  try {
    ctx.logger?.warn(`context-limit: ${message}`)
  } catch {
    // Logging must never fail a turn or a command.
  }
}

function routeKey(provider, model) {
  return `${provider}\n${model}`
}

/** One-line context cap summary for the per-turn settings snapshot. */
function settingsText(selectedLimit, declaredWindow, trigger) {
  const effective = effectiveLimit(selectedLimit, declaredWindow)
  const parts = [`Context window capped at ${formatTokens(selectedLimit)} tokens`]
  if (declaredWindow !== undefined && declaredWindow > 0 && declaredWindow < selectedLimit) {
    parts.push(`(the current model declares ${formatTokens(declaredWindow)}, so the working window is ${formatTokens(effective)})`)
  }
  if (trigger > 0) parts.push(`; older history is compacted automatically around ${formatTokens(trigger)} tokens`)
  return `${parts.join(' ')} — keep the working context within this cap and expect earlier history to be summarized.`
}

function hasUserMessage(messages) {
  return messages.some((message) => message?.source?.kind === 'user')
}

function settingsSnapshot(sections) {
  return createUserMessage({
    content: [{
      type: 'text',
      text: `${SETTINGS_HEADER}\n\n${sections.map((section) => `- ${section.name}: ${section.text}`).join('\n')}`,
    }],
    source: { kind: SETTINGS_KIND, form: 'snapshot', sections },
  })
}

/**
 * Merge this plugin's line into the shared `session-settings` snapshot without
 * disturbing sections contributed by the other composer-bar plugins.
 */
function withSettingsSection(messages, section) {
  const index = messages.findIndex((message) => message?.source?.kind === SETTINGS_KIND)
  if (index < 0) {
    return section === undefined ? messages : [...messages, settingsSnapshot([section])]
  }
  const existing = messages[index]
  const sections = (existing.source.sections ?? []).filter((entry) => entry.name !== SETTINGS_SECTION)
  if (section !== undefined) sections.push(section)
  if (sections.length === 0) return messages.filter((_, at) => at !== index)
  return messages.map((message, at) => (at === index ? settingsSnapshot(sections) : message))
}

/** Look up the `Agent` that initiated the current asynchronous call chain. */
function currentAgent(ctx) {
  try {
    return ctx.get('agents')?.currentInitiator?.()
  } catch {
    return undefined
  }
}

/** Does the current Agent use the same provider/model route? */
function matchesRoute(agent, provider, model) {
  try {
    const current = agent?.model?.current?.()
    if (current === undefined) return true
    return current.provider === provider && current.model === model
  } catch {
    return true
  }
}

/** Resolve the compaction service owned by the Agent's composed preset. */
function resolveCompaction(ctx, agent) {
  try {
    const viaPresets = ctx.get('agentPresets')?.serviceFor?.(agent, 'compaction')
    if (viaPresets !== undefined) return viaPresets
  } catch {
    // Fall through to the non-isolated ordinary lookup.
  }
  try {
    const direct = agent?.ctx?.get?.('compaction')
    if (direct !== undefined) return direct
  } catch {
    // No compaction service in this composition.
  }
  return undefined
}

/** Restore one wrapped method when the current own value is still our wrapper. */
function restoreMethod(target, method, wrapper, previousDescriptor) {
  try {
    const current = Object.getOwnPropertyDescriptor(target, method)
    if (current?.value !== wrapper) return
    if (previousDescriptor === undefined) Reflect.deleteProperty(target, method)
    else Object.defineProperty(target, method, previousDescriptor)
  } catch {
    // The service may already be gone during teardown.
  }
}

export function apply(ctx, config = {}) {
  const minLimit = positiveInteger(config.minLimitTokens, MIN_LIMIT_TOKENS, 1024, MAX_LIMIT_TOKENS)
  const maxLimit = positiveInteger(config.maxLimitTokens, MAX_LIMIT_TOKENS, minLimit, 128 * 1024 * 1024)
  const ratio = normalizeRatio(config.thresholdRatio)
  const presets = normalizePresets(config.presets, minLimit, maxLimit)
  // `defaultLimitTokens` is volatile, so every read sees the latest accepted
  // configuration written from the Plugins page without restarting the plugin.
  const currentDefaultLimit = () => normalizeDefaultLimit(configValue(config.defaultLimitTokens), minLimit, maxLimit)
  const autoCompact = config.autoCompact !== false
  const enableCommands = config.enableCommands !== false

  let projection
  let disposed = false
  let commandContext
  let commandDisposers = []
  let llmBridge

  const runtimeStates = new WeakMap()
  const declaredWindows = new Map()
  const routePolicies = new Map()
  const routeBackend = new Map()
  let viewCache

  function readState(session) {
    if (projection !== undefined) {
      try {
        return projection.stateOf(session)
      } catch {
        // Fall through to the registry read.
      }
    }
    try {
      return ctx.sessionProjections.stateOf(session, PROJECTION_KEY)
    } catch {
      return undefined
    }
  }

  function selectedLimitOf(session) {
    return selectedLimitFor(readState(session), currentDefaultLimit())
  }

  function rememberWindow(provider, model, window) {
    if (typeof provider !== 'string' || typeof model !== 'string' || provider.length === 0 || model.length === 0) return
    if (Number.isFinite(window) && window > 0) declaredWindows.set(routeKey(provider, model), Math.floor(window))
  }

  function knownWindow(provider, model) {
    if (typeof provider !== 'string' || typeof model !== 'string') return 0
    return declaredWindows.get(routeKey(provider, model)) ?? 0
  }

  function policyFor(provider, model, engine) {
    if (typeof provider !== 'string' || typeof model !== 'string') {
      return resolveCompactionPolicy(undefined, provider, model)
    }
    const key = routeKey(provider, model)
    if (engine !== undefined) {
      routeBackend.set(key, engine?.config?.auto === false ? 'disabled' : 'ok')
      if (engine?.config !== undefined) {
        const policy = resolveCompactionPolicy(engine.config, provider, model)
        routePolicies.set(key, policy)
        return policy
      }
    }
    return routePolicies.get(key) ?? resolveCompactionPolicy(undefined, provider, model)
  }

  async function declaredWindowOf(target, signal) {
    if (target === undefined || target.provider === undefined || target.model === undefined) return undefined
    const cached = knownWindow(target.provider, target.model)
    if (cached > 0) return cached
    try {
      let info
      if (llmBridge !== undefined) {
        info = await llmBridge.originalResolveModelInfo.call(llmBridge.raw, target.provider, target.model, signal)
      } else {
        const llm = ctx.get('llm')
        if (llm === undefined) return undefined
        info = await llm.resolveModelInfo(target.provider, target.model, signal)
      }
      const window = info?.context?.contextWindow
      if (Number.isFinite(window) && window > 0) {
        rememberWindow(target.provider, target.model, window)
        return Math.floor(window)
      }
      return undefined
    } catch {
      return undefined
    }
  }

  /**
   * Report the cap's virtual window to the built-in compaction backend for the
   * initiator Agent's own route. `auto` mode and any other route return the
   * original metadata unchanged.
   */
  function wrapResolveModelInfo(raw, originalResolve) {
    return async function resolveModelInfoWithContextLimit(provider, model, signal) {
      const info = await originalResolve.call(raw, provider, model, signal)
      try {
        const declared = info?.context?.contextWindow
        if (Number.isFinite(declared) && declared > 0) rememberWindow(provider, model, declared)
        if (!autoCompact || disposed) return info
        const agent = currentAgent(ctx)
        if (agent === undefined || !matchesRoute(agent, provider, model)) return info
        const limit = selectedLimitOf(agent.session)
        if (!(limit > 0)) return info
        const engine = resolveCompaction(ctx, agent)
        if (engine === undefined || engine?.config?.auto === false) return info
        const policy = policyFor(provider, model, engine)
        const plan = planVirtualWindow({
          limit,
          declaredWindow: Number.isFinite(declared) && declared > 0 ? declared : undefined,
          ratio,
          policy,
        })
        if (plan === null || !(plan.virtualWindow > 0)) return info
        const current = info?.context?.contextWindow
        if (current === plan.virtualWindow) return info
        return {
          ...info,
          context: { ...(info?.context ?? {}), contextWindow: plan.virtualWindow },
        }
      } catch {
        return info
      }
    }
  }

  /**
   * Report the effective cap as the prepared request's `contextWindow` so
   * `request/context` and the built-in context meter follow the working cap.
   * Never fabricates a window for an adapter that declares none.
   */
  function wrapPrepareCall(raw, originalPrepare) {
    return async function prepareCallWithContextLimit(callConfig, signal, configure) {
      const prepared = await originalPrepare.call(raw, callConfig, signal, configure)
      try {
        const provider = callConfig?.provider
        const model = callConfig?.model
        const declared = prepared?.context?.contextWindow
        if (Number.isFinite(declared) && declared > 0) rememberWindow(provider, model, declared)
        if (!autoCompact || disposed) return prepared
        const agent = currentAgent(ctx)
        if (agent === undefined || !matchesRoute(agent, provider, model)) return prepared
        // Record the backend policy for this route early so the view can show
        // the effective trigger before the first compaction check runs.
        policyFor(provider, model, resolveCompaction(ctx, agent))
        const limit = selectedLimitOf(agent.session)
        if (!(limit > 0)) return prepared
        if (!Number.isFinite(declared) || declared <= 0) return prepared
        const effective = Math.min(Math.floor(declared), Math.floor(limit))
        if (effective >= declared) return prepared
        return Object.freeze({
          ...prepared,
          context: Object.freeze({ ...(prepared.context ?? {}), contextWindow: effective }),
        })
      } catch {
        return prepared
      }
    }
  }

  function installLlmOverrides() {
    ctx.inject(['llm'], (llmCtx) => {
      const raw = llmCtx.llm[CORDIS_ORIGINAL] ?? llmCtx.llm
      const originalResolveModelInfo = raw.resolveModelInfo
      const originalPrepareCall = raw.prepareCall
      if (typeof originalResolveModelInfo !== 'function' || typeof originalPrepareCall !== 'function') {
        return undefined
      }
      const previousResolve = Object.getOwnPropertyDescriptor(raw, 'resolveModelInfo')
      const previousPrepare = Object.getOwnPropertyDescriptor(raw, 'prepareCall')
      const wrappedResolve = wrapResolveModelInfo(raw, originalResolveModelInfo)
      const wrappedPrepare = wrapPrepareCall(raw, originalPrepareCall)
      llmBridge = { raw, originalResolveModelInfo, originalPrepareCall }
      raw.resolveModelInfo = wrappedResolve
      raw.prepareCall = wrappedPrepare
      return () => {
        restoreMethod(raw, 'resolveModelInfo', wrappedResolve, previousResolve)
        restoreMethod(raw, 'prepareCall', wrappedPrepare, previousPrepare)
        if (llmBridge?.raw === raw) llmBridge = undefined
      }
    })
  }

  /** Warn once per session when a cap cannot get automatic compaction from the backend. */
  function checkBackendWarning(agent, selectedLimit) {
    if (!autoCompact || !(selectedLimit > 0)) return
    const runtime = runtimeStateFor(runtimeStates, agent.session)
    const engine = resolveCompaction(ctx, agent)
    try {
      const current = agent.model?.current?.()
      if (current?.provider !== undefined && current?.model !== undefined) {
        routeBackend.set(routeKey(current.provider, current.model), engine === undefined ? 'missing' : (engine?.config?.auto === false ? 'disabled' : 'ok'))
      }
    } catch {
      // Route is not readable yet; the next pass updates the backend state.
    }
    if (runtime.warnedNoCompaction) return
    if (engine === undefined) {
      runtime.warnedNoCompaction = true
      warn(ctx, 'no compaction backend is available to this Agent; the context cap is shown, but automatic compaction will not run')
    } else if (engine?.config?.auto === false) {
      runtime.warnedNoCompaction = true
      warn(ctx, 'this Agent\'s compaction backend has auto compaction disabled; the context cap is shown, but automatic compaction will not run')
    }
  }

  async function executeContextCommand(invocation) {
    const { agent, rawInput, signal } = invocation
    const session = agent.session
    const state = readState(session)
    const selectedLimit = selectedLimitFor(state, currentDefaultLimit())
    const liveSelection = agent.model?.current?.()
    const target = liveSelection !== undefined && liveSelection.provider !== undefined && liveSelection.model !== undefined
      ? liveSelection
      : (state?.provider !== undefined && state.provider.length > 0 && state?.model !== undefined && state.model.length > 0
        ? { provider: state.provider, model: state.model }
        : undefined)
    const parsed = parseLimitInput(rawInput ?? '')

    if (parsed.kind === 'invalid') return { kind: 'error', text: parsed.error }

    const engine = resolveCompaction(ctx, agent)
    const declared = await declaredWindowOf(target, signal)
    const policy = policyFor(target?.provider, target?.model, engine)

    if (parsed.kind === 'status') {
      const effective = selectedLimit > 0 ? effectiveLimit(selectedLimit, declared) : (declared ?? 0)
      const trigger = autoCompact
        ? effectiveTrigger({ limit: selectedLimit, declaredWindow: declared, ratio, policy })
        : (declared !== undefined && declared > 0 ? builtinThreshold(declared, policy) : 0)
      const lines = []
      if (selectedLimit > 0) {
        lines.push(`Context limit: ${formatTokens(selectedLimit)} (${formatExactTokens(selectedLimit)} tokens).`)
        if (declared !== undefined && declared < selectedLimit) {
          lines.push(`Current model window: ${formatTokens(declared)}; the working window is ${formatTokens(effective)}.`)
        } else if (declared !== undefined) {
          lines.push(`Current model window: ${formatTokens(declared)}.`)
        }
      } else {
        lines.push('Context limit: auto — following the model window.')
        if (declared !== undefined) lines.push(`Current model window: ${formatTokens(declared)} (${formatExactTokens(declared)} tokens).`)
      }
      let used
      try {
        used = ctx.tokenMeter.measure(session).totalTokens
      } catch {
        used = undefined
      }
      if (used !== undefined && effective > 0) {
        lines.push(`Current pressure: ~${formatTokens(used)} tokens (${Math.min(100, Math.round(used / effective * 100))}% of ${formatTokens(effective)}).`)
      }
      if (trigger > 0) {
        const label = autoCompact && selectedLimit > 0 ? 'Automatic compaction triggers at' : 'Built-in compaction triggers at'
        lines.push(`${label} ~${formatTokens(trigger)} tokens (${Math.round(trigger / Math.max(1, effective) * 100)}% of the working window).`)
      }
      if (selectedLimit > 0 && !autoCompact) {
        lines.push('Note: cap-based early compaction is disabled (autoCompact: false); automatic compaction follows the built-in policy.')
      }
      if (selectedLimit > 0 && autoCompact && (engine === undefined || engine?.config?.auto === false)) {
        lines.push('Note: the current preset has no automatic compaction backend, so the cap is shown but older history will not compact automatically.')
      }
      lines.push(
        '',
        'Usage:',
        '- /context <tokens|128k|1M> — cap this conversation\'s context window',
        '- /context auto — follow the model window',
        '- /context status — show the current cap and pressure',
      )
      return { kind: 'success', text: lines.join('\n') }
    }

    const limit = parsed.limit
    if (limit > 0 && limit < minLimit) {
      return { kind: 'error', text: `A context limit must be at least ${formatTokens(minLimit)} (${formatExactTokens(minLimit)} tokens); got ${formatExactTokens(limit)}.` }
    }
    if (limit > maxLimit) {
      return { kind: 'error', text: `A context limit must be at most ${formatTokens(maxLimit)} (${formatExactTokens(maxLimit)} tokens); got ${formatExactTokens(limit)}.` }
    }
    if (limit === 0) {
      return {
        kind: 'success',
        text: `Context limit cleared: this conversation follows the model window${declared !== undefined ? ` (${formatTokens(declared)})` : ''}.`,
      }
    }
    const effective = effectiveLimit(limit, declared)
    const trigger = autoCompact
      ? effectiveTrigger({ limit, declaredWindow: declared, ratio, policy })
      : (declared !== undefined && declared > 0 ? builtinThreshold(declared, policy) : 0)
    const parts = [`Context limit set to ${formatTokens(limit)} (${formatExactTokens(limit)} tokens)`]
    if (declared !== undefined && effective < limit) {
      parts.push(`; the current model declares ${formatTokens(declared)}, so the working window is ${formatTokens(effective)}`)
    }
    if (trigger > 0) {
      const label = autoCompact ? 'Automatic compaction triggers at' : 'Built-in compaction still triggers at'
      parts.push(`. ${label} ~${formatTokens(trigger)} tokens (${Math.round(trigger / Math.max(1, effective) * 100)}% of the working window)`)
    }
    parts.push('.')
    return { kind: 'success', text: parts.join('') }
  }

  function disposeCommands() {
    for (const dispose of commandDisposers) {
      try {
        dispose()
      } catch {
        // Already disposed.
      }
    }
    commandDisposers = []
  }

  function registerCommands() {
    disposeCommands()
    if (disposed || !enableCommands || commandContext === undefined) return
    try {
      commandDisposers.push(commandContext.commands.register({
        name: COMMAND_NAME,
        description: 'Show or set the context-window limit for this conversation',
        input: { hint: '[auto|status|128k|1M|<tokens>]' },
        handler: executeContextCommand,
      }))
    } catch (error) {
      warn(ctx, `could not register /${COMMAND_NAME}: ${String(error)}`)
    }
  }

  async function initializeProjection() {
    if (disposed || projection !== undefined) return
    try {
      projection = await ctx.sessionProjections.register({
        key: PROJECTION_KEY,
        stateSchema,
        stateVersion: 1,
        init: () => initialState(currentDefaultLimit()),
        apply: (previous, event) => foldContextLimit(previous, event, {
          commandName: COMMAND_NAME,
          minLimit,
          maxLimit,
        }),
        wire: {
          viewSchema,
          view: (projected) => {
            const provider = projected.provider
            const model = projected.model
            const modelWindow = knownWindow(provider, model)
            const policy = routePolicies.get(routeKey(provider, model)) ?? resolveCompactionPolicy(undefined, provider, model)
            const selectedLimit = selectedLimitFor(projected, currentDefaultLimit())
            const effective = selectedLimit > 0
              ? effectiveLimit(selectedLimit, modelWindow > 0 ? modelWindow : undefined)
              : modelWindow
            const trigger = autoCompact
              ? effectiveTrigger({
                limit: selectedLimit,
                declaredWindow: modelWindow > 0 ? modelWindow : undefined,
                ratio,
                policy,
              })
              : (modelWindow > 0 ? builtinThreshold(modelWindow, policy) : 0)
            const builtin = modelWindow > 0 ? builtinThreshold(modelWindow, policy) : 0
            const capActive = autoCompact
              && selectedLimit > 0
              && trigger > 0
              && (builtin === 0 || trigger < builtin)
            const compactionState = routeBackend.get(routeKey(provider, model)) ?? 'unknown'
            const key = [
              selectedLimit,
              projected.pendingLimit !== undefined,
              provider,
              model,
              projected.selectionRevision,
              projected.revision,
              modelWindow,
              policy.thresholdRatio,
              policy.headroomTokens,
              policy.minSummaryTokens,
              trigger,
              effective,
              capActive,
              compactionState,
              enableCommands,
            ].join('|')
            if (viewCache !== undefined && viewCache.key === key) return viewCache.view
            const view = {
              selectedLimit,
              pending: projected.pendingLimit !== undefined,
              provider,
              model,
              thresholdRatio: ratio,
              presets,
              minLimitTokens: minLimit,
              maxLimitTokens: maxLimit,
              autoCompact,
              modelWindow,
              effectiveLimit: effective,
              triggerTokens: trigger,
              capActive,
              compactionState,
              commandsEnabled: enableCommands,
              revision: projected.revision,
            }
            viewCache = { key, view }
            return view
          },
          summary: true,
        },
      })
    } catch (error) {
      warn(ctx, `could not register context-limit projection: ${String(error)}`)
    }
  }

  ctx.effect(() => () => {
    disposed = true
    disposeCommands()
  }, 'context-limit: registration lifetime')

  // Custom cap-based compaction is handled inside the built-in backend through
  // the resolveModelInfo virtual window; this listener only keeps the shared
  // per-turn settings snapshot in sync. It runs `next()` first so ordering with
  // the preset's compaction listener never changes its decisions.
  ctx.on('agent/pre-step', async ({ agent, messages, signal, modelSelection }, next) => {
    const decision = await next()
    if (decision.kind === 'reject' || !hasUserMessage(messages)) return decision
    try {
      const selected = selectedLimitOf(agent.session)
      if (!(selected > 0)) {
        const cleared = withSettingsSection(decision.messages, undefined)
        return cleared === decision.messages ? decision : { ...decision, messages: cleared }
      }
      checkBackendWarning(agent, selected)
      const state = readState(agent.session)
      const target = modelSelection ?? (state?.provider !== undefined && state.provider.length > 0 && state?.model !== undefined && state.model.length > 0
        ? { provider: state.provider, model: state.model }
        : undefined)
      const declared = await declaredWindowOf(target, signal)
      const engine = resolveCompaction(ctx, agent)
      const policy = policyFor(target?.provider, target?.model, engine)
      const trigger = autoCompact
        ? effectiveTrigger({ limit: selected, declaredWindow: declared, ratio, policy })
        : (declared !== undefined && declared > 0 ? builtinThreshold(declared, policy) : 0)
      const updated = withSettingsSection(decision.messages, {
        name: SETTINGS_SECTION,
        text: settingsText(selected, declared, trigger),
      })
      return updated === decision.messages ? decision : { ...decision, messages: updated }
    } catch (error) {
      warn(ctx, `settings snapshot failed: ${String(error)}`)
      return decision
    }
  })

  ctx.inject(['commands'], (commandsCtx) => {
    commandContext = commandsCtx
    registerCommands()
    return () => {
      commandContext = undefined
      disposeCommands()
    }
  })

  installLlmOverrides()
  void initializeProjection()
}

/** Per-session runtime warning state; not part of the durable projection. */
function runtimeStateFor(states, session) {
  let state = states.get(session)
  if (state === undefined) {
    state = { warnedNoCompaction: false }
    states.set(session, state)
  }
  return state
}
