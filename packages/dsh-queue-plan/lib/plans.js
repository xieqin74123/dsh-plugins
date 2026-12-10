/**
 * Per-target queue plans.
 *
 * A session can visit several execution targets; each keeps its own plan so
 * switching away and back restores the queues, resources, walltime and array
 * settings recorded for that target. Plans are plain JSON and keyed by the
 * stable `host:<alias>` / `localhost` target key from the SSH plugin.
 *
 * @module @local/dsh-queue-plan/lib/plans
 */

/** The applied plan for one target, or null. */
export function planFor(state, targetKey) {
  if (state === null || typeof state !== 'object') return null
  const plans = state.plans
  if (plans === null || typeof plans !== 'object') return null
  const plan = plans[targetKey]
  return plan === undefined ? null : plan
}

/** Copy the plan table and store one plan under its own target key. */
export function commitPlan(state, plan) {
  const plans = state !== null && typeof state === 'object' && state.plans !== null && typeof state.plans === 'object'
    ? state.plans
    : {}
  return { ...plans, [plan.targetKey]: plan }
}

/**
 * Whether a plan applies on this target and scheduler. An explicit off plan
 * (`scheduler: 'none'`) applies regardless of what is running; an unknown
 * scheduler keeps the recorded plan until the probe reports one.
 */
export function planApplies(plan, targetKey, scheduler) {
  if (plan === null || typeof plan !== 'object') return false
  if (plan.targetKey !== targetKey) return false
  // An explicit off plan applies on its target whatever the scheduler now
  // reports: turning queues off is not scheduler-specific.
  if (plan.enabled === false) return true
  if (plan.scheduler === 'none') return true
  if (scheduler === undefined || scheduler === null || scheduler === '') return true
  return plan.scheduler === scheduler
}
