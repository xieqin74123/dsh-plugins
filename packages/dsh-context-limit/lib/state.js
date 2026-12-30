/**
 * Pure session-projection fold for the context-limit plugin.
 *
 * The plugin never appends custom session events: selections are derived from
 * the durable `/context` command lifecycle (`command/run` then `command/done`),
 * so replay, resume, and forks reconstruct the same state. Keeping the fold
 * pure and total here makes it directly unit-testable.
 * @module @local/dsh-context-limit/lib/state
 */

import { parseLimitInput } from './tokens.js'

/**
 * Initial projection state for a session with no recorded selection.
 * @param {number} defaultLimit - configured default cap, `0` for auto.
 * @returns {object} projection state.
 */
export function initialState(defaultLimit) {
  return {
    selectedLimit: defaultLimit,
    selectionRevision: 0,
    provider: '',
    model: '',
    revision: 0,
  }
}

/**
 * Resolve the cap a session currently uses. A recorded selection always wins;
 * a session without any recorded selection (revision 0, or no state yet)
 * follows the live default, so changing the default reaches untouched
 * conversations without reinitializing their stored projection state.
 * @param {object|undefined} state - projection state, when one exists.
 * @param {number} defaultLimit - current normalized default cap, `0` for auto.
 * @returns {number} selected cap in tokens.
 */
export function selectedLimitFor(state, defaultLimit) {
  if (state === undefined || typeof state.selectedLimit !== 'number') return defaultLimit
  if (state.selectionRevision === 0) return defaultLimit
  return state.selectedLimit
}

/**
 * Fold one durable session event into the context-limit state.
 * @param {object} previous - previous state (must not be mutated).
 * @param {object} event - committed session event.
 * @param {{commandName: string, minLimit: number, maxLimit: number}} options - plugin bounds.
 * @returns {object} next state; returns `previous` unchanged for unrelated events.
 */
export function foldContextLimit(previous, event, { commandName, minLimit, maxLimit }) {
  if (event.type === 'command/run') {
    if (event.data.name !== commandName) return previous
    const args = (event.data.args ?? '').trim().replace(/^@/, '')
    if (args.length === 0) return { ...previous, revision: previous.revision + 1 }
    const parsed = parseLimitInput(args)
    if (parsed.kind !== 'set') return { ...previous, revision: previous.revision + 1 }
    if (parsed.limit > 0 && (parsed.limit < minLimit || parsed.limit > maxLimit)) {
      return { ...previous, revision: previous.revision + 1 }
    }
    return {
      ...previous,
      pendingLimit: { id: event.data.commandId, limit: parsed.limit },
    }
  }
  if (event.type === 'command/done') {
    const next = { ...previous, revision: previous.revision + 1 }
    const pending = previous.pendingLimit
    if (pending !== undefined && pending.id === event.data.commandId) {
      next.pendingLimit = undefined
      if (event.data.kind === 'success') {
        next.selectedLimit = pending.limit
        next.selectionRevision = previous.selectionRevision + 1
      }
    }
    return next
  }
  if (event.type === 'request/header') {
    const config = event.data.header?.config
    if (config === undefined) return previous
    if (previous.provider === config.provider && previous.model === config.model) return previous
    return { ...previous, provider: config.provider, model: config.model }
  }
  if (event.type === 'model/selection') {
    const next = event.data
    if (next === null || next === undefined) return previous
    if (previous.provider === next.provider && previous.model === next.model) return previous
    return { ...previous, provider: next.provider, model: next.model }
  }
  if (event.type === 'request/context') {
    // The llm wrappers have cached the route's raw window and policy by the
    // time a request is logged; bump the revision so the wire view refreshes.
    const next = { ...previous, revision: previous.revision + 1 }
    if (event.data.provider !== undefined && event.data.model !== undefined
      && (previous.provider !== event.data.provider || previous.model !== event.data.model)) {
      next.provider = event.data.provider
      next.model = event.data.model
    }
    return next
  }
  return previous
}
