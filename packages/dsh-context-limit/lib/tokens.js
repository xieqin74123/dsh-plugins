/**
 * Pure token-limit parsing, formatting, and trigger math for the context-limit
 * plugin. No Cordis or DSH runtime imports, so these functions are unit-testable
 * and safe to reuse from both Host and Client bundles.
 *
 * Sizes use binary units (1K = 1024 tokens, 1M = 1048576 tokens), matching how
 * model context windows are named (128K, 1M).
 * @module @local/dsh-context-limit/lib/tokens
 */

/** Default context-limit presets offered in the menu and via `/context`. */
export const DEFAULT_PRESETS = [131_072, 262_144, 524_288, 1_048_576]

/** Smallest selectable context cap. */
export const MIN_LIMIT_TOKENS = 32_768

/** Largest selectable context cap, guarding against runaway custom input. */
export const MAX_LIMIT_TOKENS = 16_777_216

/** Default fraction of the effective window at which automatic compaction triggers. */
export const DEFAULT_THRESHOLD_RATIO = 0.85

/** Smallest accepted threshold ratio. */
export const MIN_THRESHOLD_RATIO = 0.3

/** Largest accepted threshold ratio. */
export const MAX_THRESHOLD_RATIO = 0.95

const KILO = 1024
const MEGA = 1024 * 1024

/** Remove separators users often type in large token numbers. */
function stripSeparators(text) {
  return String(text).trim().replace(/[\s,_]+/g, '')
}

/**
 * Format a token count with binary units for compact UI labels (`128K`, `1M`).
 * @param {number} tokens - token count.
 * @returns {string} compact label; non-positive or non-finite values render as `0`.
 */
export function formatTokens(tokens) {
  if (!Number.isFinite(tokens) || tokens <= 0) return '0'
  const scaled = (value) => {
    const rounded = Math.round(value * 10) / 10
    return Number.isInteger(rounded) ? String(rounded) : String(rounded)
  }
  if (tokens >= MEGA) return `${scaled(tokens / MEGA)}M`
  if (tokens >= KILO) return `${scaled(tokens / KILO)}K`
  return String(Math.round(tokens))
}

/**
 * Format a token count with thousands separators for exact readouts.
 * @param {number} tokens - token count.
 * @returns {string} exact decimal representation.
 */
export function formatExactTokens(tokens) {
  if (!Number.isFinite(tokens)) return '0'
  return String(Math.round(tokens)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/**
 * Parse a positive token count, accepting an optional `k` or `m` suffix.
 * @param {string} text - raw user input such as `128k`, `1.5M`, or `131072`.
 * @returns {number | null} rounded positive integer token count, or null when invalid.
 */
export function parseTokenCount(text) {
  const cleaned = stripSeparators(text).toLowerCase()
  const match = /^(\d+(?:\.\d+)?)([km]?)$/.exec(cleaned)
  if (match === null) return null
  const amount = Number.parseFloat(match[1])
  if (!Number.isFinite(amount) || amount <= 0) return null
  const multiplier = match[2] === 'm' ? MEGA : match[2] === 'k' ? KILO : 1
  const tokens = Math.round(amount * multiplier)
  if (!Number.isSafeInteger(tokens) || tokens <= 0) return null
  return tokens
}

/**
 * Parse one `/context` argument.
 * @param {string} text - raw command input without the command name.
 * @returns {{kind: 'status'} | {kind: 'set', limit: number} | {kind: 'invalid', error: string}}
 *   parsed outcome; `limit: 0` clears the cap and follows the model window.
 */
export function parseLimitInput(text) {
  const trimmed = stripSeparators(text).replace(/^@/, '').toLowerCase()
  if (trimmed.length === 0 || trimmed === 'status' || trimmed === 'show') return { kind: 'status' }
  if (trimmed === 'auto' || trimmed === 'off' || trimmed === 'none' || trimmed === 'model') {
    return { kind: 'set', limit: 0 }
  }
  if (trimmed === '0') return { kind: 'set', limit: 0 }
  const tokens = parseTokenCount(trimmed)
  if (tokens === null) {
    return {
      kind: 'invalid',
      error: `Expected a token count (for example 128k, 1M, 131072), "auto", or "status"; got "${text.trim()}".`,
    }
  }
  return { kind: 'set', limit: tokens }
}

/**
 * Effective working window: the selected cap, never above the model's declared
 * window. A zero or missing selection means "follow the model" (no custom cap).
 * @param {number} selectedLimit - selected cap in tokens; `0` means auto.
 * @param {number | undefined} declaredWindow - adapter-declared model window, when known.
 * @returns {number} positive effective window in tokens, or `0` for auto/unknown.
 */
export function effectiveLimit(selectedLimit, declaredWindow) {
  const selected = Number.isFinite(selectedLimit) ? Math.floor(selectedLimit) : 0
  const declared = Number.isFinite(declaredWindow) && declaredWindow > 0 ? Math.floor(declaredWindow) : 0
  if (selected <= 0) return declared
  return declared > 0 ? Math.min(selected, declared) : selected
}

/**
 * Token pressure at which automatic compaction runs for an effective window.
 * @param {number} effective - effective context window in tokens.
 * @param {number} ratio - trigger fraction in `(0, 1]`.
 * @returns {number} positive trigger threshold, or `0` when the window is unknown.
 */
export function compactThreshold(effective, ratio) {
  if (!Number.isFinite(effective) || effective <= 0) return 0
  const fraction = Number.isFinite(ratio) && ratio > 0 ? Math.min(1, ratio) : DEFAULT_THRESHOLD_RATIO
  return Math.max(1, Math.floor(effective * fraction))
}

/**
 * Clamp a configured threshold ratio into the supported range.
 * @param {unknown} value - raw configured value.
 * @returns {number} ratio between MIN_THRESHOLD_RATIO and MAX_THRESHOLD_RATIO.
 */
export function normalizeRatio(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return DEFAULT_THRESHOLD_RATIO
  return Math.min(MAX_THRESHOLD_RATIO, Math.max(MIN_THRESHOLD_RATIO, number))
}

/**
 * Validate and normalize a configured preset list.
 * @param {unknown} raw - configured presets.
 * @param {number} min - smallest allowed limit.
 * @param {number} max - largest allowed limit.
 * @returns {number[]} sorted unique positive limits, falling back to defaults.
 */
export function normalizePresets(raw, min, max) {
  const source = Array.isArray(raw) && raw.length > 0 ? raw : DEFAULT_PRESETS
  const seen = new Set()
  for (const entry of source) {
    const value = Math.floor(Number(entry))
    if (!Number.isSafeInteger(value)) continue
    if (value < min || value > max) continue
    seen.add(value)
  }
  if (seen.size === 0) {
    return DEFAULT_PRESETS.filter((value) => value >= min && value <= max)
  }
  return [...seen].sort((left, right) => left - right)
}

/**
 * Normalize a configured default cap: `0` stays auto, other values clamp into
 * the allowed range.
 * @param {unknown} raw - configured default limit.
 * @param {number} min - smallest allowed limit.
 * @param {number} max - largest allowed limit.
 * @returns {number} normalized limit, `0` for auto.
 */
export function normalizeDefaultLimit(raw, min, max) {
  const value = Math.floor(Number(raw))
  if (!Number.isFinite(value) || value <= 0) return 0
  return Math.min(max, Math.max(min, value))
}
