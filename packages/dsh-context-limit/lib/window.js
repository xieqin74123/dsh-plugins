/**
 * Pure model-window planning for the context-limit plugin.
 *
 * DSH's built-in `compaction-basic` backend triggers at
 * `floor(min(W * thresholdRatio, W - headroomTokens))` for the context window
 * `W` reported by `ctx.llm.resolveModelInfo()`. To make that backend compact at
 * a per-session cap without reimplementing compaction, the plugin reports a
 * virtual window `V` whose built-in trigger equals the requested trigger:
 *
 * - `V = max(T + headroom, ceil(T / ratio))` gives `threshold(V) = T` when `V`
 *   is used verbatim and leaves at least `headroom` tokens of summary room.
 * - `V` is never reported above the adapter-declared window: a small model
 *   window keeps its own (earlier, safer) built-in trigger instead of being
 *   told it has more room than it really does.
 * - When the policy cannot leave a viable summary output budget at the
 *   requested trigger, the planner falls back to the declared window (or no
 *   override) so the built-in backend's own configuration diagnostics apply.
 *
 * All functions here are Cordis-free and unit-tested offline.
 * @module @local/dsh-context-limit/lib/window
 */

import { compactThreshold, effectiveLimit } from './tokens.js'

/** Default built-in pressure fraction of the context window. */
export const DEFAULT_BUILTIN_THRESHOLD_RATIO = 0.9

/** Default tokens the built-in pressure trigger keeps free in the context window. */
export const DEFAULT_BUILTIN_HEADROOM_TOKENS = 32_768

/** Default smallest summary output budget the built-in backend accepts. */
export const DEFAULT_MIN_SUMMARY_TOKENS = 16_384

/** Default summary output cap when no headroom is configured on the backend. */
export const DEFAULT_SUMMARY_MAX_TOKENS = 65_536

/** Extra summary output room left beyond `minSummaryTokens` when checking feasibility. */
const SUMMARY_ROOM_MARGIN = 512

function positiveNumber(value, fallback) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : fallback
}

function nonNegativeNumber(value, fallback) {
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? number : fallback
}

/**
 * Trigger threshold the built-in pressure policy computes for one window.
 * @param {number} contextWindow - context window reported to the built-in backend.
 * @param {{thresholdRatio?: number, headroomTokens?: number}} [policy] - resolved built-in policy.
 * @returns {number} non-negative trigger token count.
 */
export function builtinThreshold(contextWindow, policy = {}) {
  const window = Number(contextWindow)
  if (!Number.isFinite(window) || window <= 0) return 0
  const ratio = positiveNumber(policy?.thresholdRatio, DEFAULT_BUILTIN_THRESHOLD_RATIO)
  const headroom = nonNegativeNumber(policy?.headroomTokens, DEFAULT_BUILTIN_HEADROOM_TOKENS)
  return Math.max(0, Math.floor(Math.min(window * ratio, window - headroom)))
}

/**
 * Resolve the built-in compaction policy for one exact route from its public
 * resolved config. Falls back to the shipped defaults when no backend config
 * is available.
 * @param {object | undefined} engineConfig - `compaction` backend `.config`, when available.
 * @param {string} provider - provider route.
 * @param {string} model - model id.
 * @returns {{thresholdRatio: number, headroomTokens: number, minSummaryTokens: number, maxTokens: number}}
 */
export function resolveCompactionPolicy(engineConfig, provider, model) {
  const base = engineConfig !== null && typeof engineConfig === 'object' ? engineConfig : {}
  const overrides = Array.isArray(base.modelPolicies) ? base.modelPolicies : []
  const match = overrides.find((entry) => entry !== null
    && typeof entry === 'object'
    && entry.provider === provider
    && entry.model === model)
  return {
    thresholdRatio: positiveNumber(match?.thresholdRatio, positiveNumber(base.thresholdRatio, DEFAULT_BUILTIN_THRESHOLD_RATIO)),
    headroomTokens: nonNegativeNumber(match?.headroomTokens, nonNegativeNumber(base.headroomTokens, DEFAULT_BUILTIN_HEADROOM_TOKENS)),
    minSummaryTokens: positiveNumber(match?.minSummaryTokens, positiveNumber(base.minSummaryTokens, DEFAULT_MIN_SUMMARY_TOKENS)),
    maxTokens: positiveNumber(match?.maxTokens, positiveNumber(base.maxTokens, DEFAULT_SUMMARY_MAX_TOKENS)),
  }
}

/**
 * Trigger threshold the plugin's effective configuration will actually reach
 * for one route. In auto mode this is the built-in trigger; with an explicit
 * cap it is the earlier of the requested trigger and the built-in trigger.
 * @param {object} options
 * @param {number} options.limit - selected cap, `0` for auto.
 * @param {number | undefined} options.declaredWindow - adapter-declared window, when known.
 * @param {number} options.ratio - plugin threshold ratio.
 * @param {{thresholdRatio?: number, headroomTokens?: number}} options.policy - built-in policy.
 * @returns {number} trigger token count, or `0` when no window is known.
 */
export function effectiveTrigger({ limit, declaredWindow, ratio, policy }) {
  const selected = Number.isFinite(limit) ? Math.floor(limit) : 0
  const declared = positiveNumber(declaredWindow, 0)
  if (selected <= 0) {
    return declared > 0 ? builtinThreshold(declared, policy) : 0
  }
  const effective = effectiveLimit(selected, declared > 0 ? declared : undefined)
  if (!(effective > 0)) return 0
  const target = compactThreshold(effective, ratio)
  if (declared > 0) return Math.min(target, builtinThreshold(declared, policy))
  return target
}

/**
 * Plan the virtual window reported to the built-in compaction backend for one
 * explicit cap.
 * @param {object} options
 * @param {number} options.limit - selected cap (`0` or less means auto, no plan).
 * @param {number | undefined} options.declaredWindow - adapter-declared window, when known.
 * @param {number} options.ratio - plugin threshold ratio.
 * @param {{thresholdRatio?: number, headroomTokens?: number, minSummaryTokens?: number}} options.policy - built-in policy.
 * @returns {{virtualWindow: number, trigger: number, target: number, effective: number} | null}
 *   plan, or `null` when no override should be applied.
 */
export function planVirtualWindow({ limit, declaredWindow, ratio, policy }) {
  const selected = Number.isFinite(limit) ? Math.floor(limit) : 0
  if (selected <= 0) return null
  const declared = positiveNumber(declaredWindow, 0)
  const effective = effectiveLimit(selected, declared > 0 ? declared : undefined)
  if (!(effective > 0)) return null

  const target = compactThreshold(effective, ratio)
  const pRatio = positiveNumber(policy?.thresholdRatio, DEFAULT_BUILTIN_THRESHOLD_RATIO)
  const headroom = nonNegativeNumber(policy?.headroomTokens, DEFAULT_BUILTIN_HEADROOM_TOKENS)
  const minSummary = positiveNumber(policy?.minSummaryTokens, DEFAULT_MIN_SUMMARY_TOKENS)

  // Smallest virtual window whose built-in trigger equals the requested one.
  const candidate = Math.max(target + headroom, Math.ceil(target / pRatio))
  const candidateTrigger = builtinThreshold(candidate, { thresholdRatio: pRatio, headroomTokens: headroom })
  const candidateRoom = candidate - candidateTrigger
  if (candidateRoom < minSummary + SUMMARY_ROOM_MARGIN) {
    // The requested trigger cannot leave the backend a viable summary request;
    // leave the built-in behavior alone rather than inventing a broken window.
    if (declared > 0) {
      return {
        virtualWindow: declared,
        trigger: builtinThreshold(declared, { thresholdRatio: pRatio, headroomTokens: headroom }),
        target,
        effective,
      }
    }
    return null
  }

  const virtualWindow = declared > 0 ? Math.min(declared, candidate) : candidate
  const trigger = builtinThreshold(virtualWindow, { thresholdRatio: pRatio, headroomTokens: headroom })
  return { virtualWindow, trigger, target, effective }
}
