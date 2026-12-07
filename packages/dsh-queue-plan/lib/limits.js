/**
 * Queue-plan arithmetic: defaults, limit folding and validation.
 *
 * A plan is the user's durable choice for one target and one scheduler: which
 * queues to submit to, how much of each node to ask for, how long the job may
 * run, and whether it is an array job. The queue catalog comes from a live
 * probe; these helpers are pure so the same rules back the command handler,
 * the agent tool and the client-side preview.
 *
 * Limits are folded to the *most restrictive* selected queue: the same job is
 * submitted once per selected queue, so it must satisfy every one of them. A
 * zero value always means "not reported" and is ignored rather than treated as
 * "nothing allowed".
 *
 * @module @local/dsh-queue-plan/lib/limits
 */

/** Default delay between two serial array tasks, in seconds. */
export const DEFAULT_ARRAY_GAP_SECONDS = 300
/** Default number of array tasks offered in the form. */
export const DEFAULT_ARRAY_SIZE = 8
/** Smallest accepted delay between serial array tasks, in seconds. */
export const MIN_ARRAY_GAP_SECONDS = 60
/** Largest accepted delay between serial array tasks, in seconds. */
export const MAX_ARRAY_GAP_SECONDS = 86_400
/** Hard ceiling for a plan walltime: one year. */
export const MAX_WALLTIME_SECONDS = 366 * 24 * 3600
/** Hard ceiling for an array size, also capped by the plugin Config. */
export const MAX_ARRAY_SIZE = 10_000
/** Default walltime offered in the form: one day. */
export const DEFAULT_WALLTIME_SECONDS = 24 * 3600

const LIMIT_FIELDS = [
  'maxWalltimeSeconds',
  'maxNodes',
  'maxCpus',
  'maxMemMb',
  'maxCpusPerNode',
  'maxMemMbPerNode',
  'maxGpusPerNode',
  'maxArraySize',
]

/** Scheduler defaults that do not appear in queue attributes. */
const SCHEDULER_ARRAY_LIMIT = {
  slurm: 1001,
  pbs: 20_000,
  sge: 100_000,
  lsf: 0,
  htcondor: 0,
}

/** Human scheduler names, mirrored from the probe labels. */
export const SCHEDULER_NAMES = {
  slurm: 'Slurm',
  pbs: 'PBS',
  sge: 'SGE',
  lsf: 'LSF',
  htcondor: 'HTCondor',
  none: 'No queue system',
}

/** Coerce one wire value to a non-negative integer. */
export function toCount(value) {
  const number = typeof value === 'string' && value.trim().length > 0 ? Number(value) : value
  if (typeof number !== 'number' || !Number.isFinite(number)) return 0
  return Math.max(0, Math.floor(number))
}

/** Clamp one integer into an inclusive range. */
export function clampInt(value, minimum, maximum) {
  const number = toCount(value)
  return Math.min(maximum, Math.max(minimum, number))
}

/** Format seconds as `DD-HH-MM-SS`. */
export function formatWalltime(seconds) {
  const total = Math.max(0, Math.floor(toCount(seconds)))
  const days = Math.floor(total / 86_400)
  const hours = Math.floor((total % 86_400) / 3_600)
  const minutes = Math.floor((total % 3_600) / 60)
  const secs = total % 60
  const pad = (value, width = 2) => String(value).padStart(width, '0')
  return `${pad(days)}-${pad(hours)}-${pad(minutes)}-${pad(secs)}`
}

/**
 * Parse a walltime typed into the form. `DD-HH-MM-SS` is the documented shape;
 * `DD:HH:MM:SS`, `HH:MM:SS` and `HH:MM` are accepted as a convenience.
 *
 * @param {string} text
 * @returns {{ ok: true, seconds: number } | { ok: false, reason: 'format' | 'range' }}
 */
export function parseWalltime(text) {
  const raw = typeof text === 'string' ? text.trim() : ''
  if (raw.length === 0) return { ok: false, reason: 'format' }
  const parts = raw.split(/[-:]/)
  if (parts.length < 2 || parts.length > 4) return { ok: false, reason: 'format' }
  if (parts.some((part) => !/^\d{1,4}$/.test(part))) return { ok: false, reason: 'format' }
  let days = 0
  let hours = 0
  let minutes = 0
  let seconds = 0
  if (parts.length === 4) {
    days = Number(parts[0])
    hours = Number(parts[1])
    minutes = Number(parts[2])
    seconds = Number(parts[3])
    if (hours > 23 || minutes > 59 || seconds > 59) return { ok: false, reason: 'format' }
  } else if (parts.length === 3) {
    hours = Number(parts[0])
    minutes = Number(parts[1])
    seconds = Number(parts[2])
    if (minutes > 59 || seconds > 59) return { ok: false, reason: 'format' }
  } else {
    hours = Number(parts[0])
    minutes = Number(parts[1])
    if (minutes > 59) return { ok: false, reason: 'format' }
  }
  const total = ((days * 24 + hours) * 60 + minutes) * 60 + seconds
  if (total < 1) return { ok: false, reason: 'range' }
  if (total > MAX_WALLTIME_SECONDS) return { ok: false, reason: 'range' }
  return { ok: true, seconds: total }
}

/** Format megabytes as a compact `N GB` / `N MB` label. */
export function formatMemoryMb(mb) {
  const value = toCount(mb)
  if (value > 0 && value % 1024 === 0) return `${value / 1024} GB`
  return `${value} MB`
}

/** Format seconds as a compact `N min` / `H h MM min` label. */
export function formatDuration(seconds) {
  const total = toCount(seconds)
  if (total >= 3600) {
    const hours = Math.floor(total / 3600)
    const minutes = Math.floor((total % 3600) / 60)
    return minutes === 0 ? `${hours} h` : `${hours} h ${minutes} min`
  }
  if (total >= 60) return `${Math.floor(total / 60)} min`
  return `${total} s`
}

/** The queue record for one name, or undefined. */
export function queueByName(catalog, name) {
  if (!catalog || !Array.isArray(catalog.queues)) return undefined
  return catalog.queues.find((queue) => queue.name === name)
}

/** Cluster-wide GPU totals, always an array. */
export function catalogGpus(catalog) {
  return Array.isArray(catalog?.gpus) ? catalog.gpus : []
}

/**
 * Fold the selected queues' limits. Positive values only constrain; the
 * tightest queue wins and its name is reported for messages.
 *
 * @param {object} catalog
 * @param {string[]} queueNames
 */
export function effectiveLimits(catalog, queueNames) {
  const result = {
    maxWalltimeSeconds: 0, maxWalltimeSource: '',
    maxNodes: 0, maxNodesSource: '',
    maxCpus: 0, maxCpusSource: '',
    maxMemMb: 0, maxMemMbSource: '',
    maxCpusPerNode: 0, maxCpusPerNodeSource: '',
    maxMemMbPerNode: 0, maxMemMbPerNodeSource: '',
    maxGpusPerNode: 0, maxGpusPerNodeSource: '',
    maxArraySize: 0, maxArraySizeSource: '',
  }
  const queues = (Array.isArray(queueNames) ? queueNames : [])
    .map((name) => queueByName(catalog, name))
    .filter((queue) => queue !== undefined)
  for (const queue of queues) {
    for (const field of LIMIT_FIELDS) {
      const value = toCount(queue[field])
      if (value <= 0) continue
      if (result[field] === 0 || value < result[field]) {
        result[field] = value
        result[`${field}Source`] = queue.name
      }
    }
  }
  if (result.maxArraySize === 0) {
    const fallback = SCHEDULER_ARRAY_LIMIT[catalog?.scheduler] ?? 0
    if (fallback > 0) result.maxArraySize = fallback
  }
  return result
}

/** The GPU type record on the catalog, or undefined. */
export function gpuByName(catalog, type) {
  if (typeof type !== 'string' || type.length === 0) return undefined
  return catalogGpus(catalog).find((gpu) => gpu.type === type)
}

/** A short English resource phrase for prompt and snapshot text. */
export function planResourceText(plan) {
  const parts = []
  if (plan.nodes > 0 && plan.cpusPerNode > 0) {
    parts.push(`${plan.nodes} node(s) × ${plan.cpusPerNode} CPU`)
  } else if (plan.nodes > 0) {
    parts.push(`${plan.nodes} node(s)`)
  }
  if (plan.ramMb > 0) parts.push(`${formatMemoryMb(plan.ramMb)} RAM per node`)
  if (plan.gpusPerNode > 0 && typeof plan.gpuType === 'string' && plan.gpuType.length > 0) {
    parts.push(`${plan.gpusPerNode} × ${plan.gpuType} GPU per node`)
  }
  return parts.join('; ')
}

/** The array part of a plan as English text, or ''. */
export function planArrayText(plan) {
  if (plan.arrayMode === 'none' || !(plan.arraySize > 0)) return ''
  if (plan.arrayMode === 'serial') {
    return `serial array of ${plan.arraySize} tasks with a ${formatDuration(plan.arrayGapSeconds)} gap`
  }
  return `parallel array of ${plan.arraySize} tasks`
}

/** One-line plan summary used by the per-turn settings snapshot. */
export function planSummaryText(plan) {
  if (plan === null || plan === undefined) return ''
  if (plan.enabled !== true) {
    return 'The user turned queue submission off for this conversation; do not add scheduler directives or submit through the scheduler.'
  }
  const parts = [`queues ${plan.queues.length > 0 ? plan.queues.join(', ') : '(none)'}`]
  const resources = planResourceText(plan)
  if (resources.length > 0) parts.push(resources)
  if (plan.walltimeSeconds > 0) parts.push(`walltime ${formatWalltime(plan.walltimeSeconds)}`)
  const array = planArrayText(plan)
  if (array.length > 0) parts.push(array)
  return parts.join('; ')
}

/**
 * The default plan for one target: one queue, one node, a modest share of it.
 * It is only a starting point; the user can change every field.
 */
export function defaultPlan(catalog, targetKey) {
  const queues = Array.isArray(catalog?.queues) ? catalog.queues : []
  const first = queues.find((queue) => queue.state !== 'down') ?? queues[0]
  const selected = first === undefined ? [] : [first.name]
  const limits = effectiveLimits(catalog, selected)
  const cluster = catalog?.cluster ?? {}
  const cpuCap = limits.maxCpusPerNode > 0
    ? limits.maxCpusPerNode
    : (toCount(cluster.maxCpusPerNode) > 0 ? toCount(cluster.maxCpusPerNode) : 8)
  const memCap = limits.maxMemMbPerNode > 0
    ? limits.maxMemMbPerNode
    : (toCount(cluster.maxMemMbPerNode) > 0 ? toCount(cluster.maxMemMbPerNode) : 16_384)
  const wallCap = limits.maxWalltimeSeconds > 0 ? limits.maxWalltimeSeconds : DEFAULT_WALLTIME_SECONDS
  return {
    enabled: true,
    scheduler: catalog?.scheduler ?? 'none',
    queues: selected,
    nodes: 1,
    cpusPerNode: Math.max(1, Math.min(8, cpuCap)),
    ramMb: Math.max(256, Math.min(16_384, memCap)),
    gpuType: '',
    gpusPerNode: 0,
    walltimeSeconds: Math.max(60, Math.min(DEFAULT_WALLTIME_SECONDS, wallCap)),
    arrayMode: 'none',
    arraySize: DEFAULT_ARRAY_SIZE,
    arrayGapSeconds: DEFAULT_ARRAY_GAP_SECONDS,
    targetKey: typeof targetKey === 'string' ? targetKey : '',
  }
}

/** A disabled plan that keeps the previous resource choices when possible. */
export function disabledPlan(catalog, targetKey, previous) {
  const base = previous ?? defaultPlan(catalog, targetKey)
  return {
    enabled: false,
    scheduler: catalog?.scheduler ?? base.scheduler ?? 'none',
    queues: Array.isArray(base.queues) ? base.queues.filter((name) => queueByName(catalog, name) !== undefined) : [],
    nodes: toCount(base.nodes) || 1,
    cpusPerNode: toCount(base.cpusPerNode) || 1,
    ramMb: toCount(base.ramMb) || 1024,
    gpuType: typeof base.gpuType === 'string' ? base.gpuType : '',
    gpusPerNode: toCount(base.gpusPerNode),
    walltimeSeconds: toCount(base.walltimeSeconds),
    arrayMode: ['none', 'parallel', 'serial'].includes(base.arrayMode) ? base.arrayMode : 'none',
    arraySize: Math.max(1, toCount(base.arraySize) || DEFAULT_ARRAY_SIZE),
    arrayGapSeconds: toCount(base.arrayGapSeconds) || DEFAULT_ARRAY_GAP_SECONDS,
    targetKey: typeof targetKey === 'string' ? targetKey : '',
  }
}

function parseCountField(value, fallback) {
  if (typeof value === 'number' || typeof value === 'string') return toCount(value)
  return fallback
}

/**
 * Validate one enabled plan against a catalog. Returns an array of
 * `{ field, message }`; an empty array means the plan is safe to submit.
 *
 * @param {object} plan
 * @param {object} catalog
 * @param {{ maxArraySize?: number }} [options]
 */
export function validatePlanValues(plan, catalog, options = {}) {
  const errors = []
  const queues = Array.isArray(catalog?.queues) ? catalog.queues : []
  if (plan === null || typeof plan !== 'object') {
    return [{ field: 'plan', message: 'The queue plan is missing.' }]
  }
  if (catalog?.scheduler === 'none' || catalog?.scheduler === undefined) {
    return [{ field: 'scheduler', message: 'No queue system was detected on this target.' }]
  }
  const selected = (Array.isArray(plan.queues) ? plan.queues : [])
    .map((name) => queueByName(catalog, name))
    .filter((queue) => queue !== undefined)
  if (selected.length === 0) {
    errors.push({ field: 'queues', message: 'Select at least one queue.' })
    return errors
  }
  for (const name of plan.queues) {
    const queue = queueByName(catalog, name)
    if (queue === undefined) {
      errors.push({ field: 'queues', message: `Queue "${name}" is not available on this target.` })
    } else if (queue.state === 'down') {
      errors.push({ field: 'queues', message: `Queue "${name}" is currently down.` })
    }
  }
  const limits = effectiveLimits(catalog, plan.queues)
  const cluster = catalog?.cluster ?? {}
  const nodes = toCount(plan.nodes)
  const cpusPerNode = toCount(plan.cpusPerNode)
  const ramMb = toCount(plan.ramMb)
  const gpusPerNode = toCount(plan.gpusPerNode)

  if (nodes < 1) {
    errors.push({ field: 'nodes', message: 'Request at least one node.' })
  } else {
    if (limits.maxNodes > 0 && nodes > limits.maxNodes) {
      errors.push({
        field: 'nodes',
        message: `Queue "${limits.maxNodesSource}" allows at most ${limits.maxNodes} node(s); ${nodes} requested.`,
      })
    }
    if (toCount(cluster.nodes) > 0 && nodes > toCount(cluster.nodes)) {
      errors.push({
        field: 'nodes',
        message: `The target has only ${toCount(cluster.nodes)} node(s); ${nodes} requested.`,
      })
    }
  }

  if (cpusPerNode < 1) {
    errors.push({ field: 'cpusPerNode', message: 'Request at least one CPU per node.' })
  } else {
    if (limits.maxCpusPerNode > 0 && cpusPerNode > limits.maxCpusPerNode) {
      errors.push({
        field: 'cpusPerNode',
        message: `Queue "${limits.maxCpusPerNodeSource}" allows at most ${limits.maxCpusPerNode} CPU(s) per node; ${cpusPerNode} requested.`,
      })
    }
    if (toCount(cluster.maxCpusPerNode) > 0 && cpusPerNode > toCount(cluster.maxCpusPerNode)) {
      errors.push({
        field: 'cpusPerNode',
        message: `The largest node on the target has ${toCount(cluster.maxCpusPerNode)} CPU(s); ${cpusPerNode} requested per node.`,
      })
    }
    const totalCpus = nodes * cpusPerNode
    if (limits.maxCpus > 0 && totalCpus > limits.maxCpus) {
      errors.push({
        field: 'cpusPerNode',
        message: `Queue "${limits.maxCpusSource}" allows at most ${limits.maxCpus} CPU(s) per job; ${nodes} × ${cpusPerNode} = ${totalCpus} requested.`,
      })
    }
    if (toCount(cluster.cpus) > 0 && totalCpus > toCount(cluster.cpus)) {
      errors.push({
        field: 'cpusPerNode',
        message: `The target has only ${toCount(cluster.cpus)} CPU(s) in total; ${totalCpus} requested.`,
      })
    }
  }

  if (ramMb < 1) {
    errors.push({ field: 'ramMb', message: 'Request at least some memory per node.' })
  } else {
    if (limits.maxMemMbPerNode > 0 && ramMb > limits.maxMemMbPerNode) {
      errors.push({
        field: 'ramMb',
        message: `Queue "${limits.maxMemMbPerNodeSource}" allows at most ${formatMemoryMb(limits.maxMemMbPerNode)} per node; ${formatMemoryMb(ramMb)} requested.`,
      })
    }
    if (toCount(cluster.maxMemMbPerNode) > 0 && ramMb > toCount(cluster.maxMemMbPerNode)) {
      errors.push({
        field: 'ramMb',
        message: `The largest node on the target has ${formatMemoryMb(toCount(cluster.maxMemMbPerNode))}; ${formatMemoryMb(ramMb)} requested per node.`,
      })
    }
    const totalRam = nodes * ramMb
    if (limits.maxMemMb > 0 && totalRam > limits.maxMemMb) {
      errors.push({
        field: 'ramMb',
        message: `Queue "${limits.maxMemMbSource}" allows at most ${formatMemoryMb(limits.maxMemMb)} per job; ${formatMemoryMb(totalRam)} requested in total.`,
      })
    }
    if (toCount(cluster.memMb) > 0 && totalRam > toCount(cluster.memMb)) {
      errors.push({
        field: 'ramMb',
        message: `The target has only ${formatMemoryMb(toCount(cluster.memMb))} in total; ${formatMemoryMb(totalRam)} requested.`,
      })
    }
  }

  if (gpusPerNode > 0) {
    const type = typeof plan.gpuType === 'string' ? plan.gpuType : ''
    const gpu = gpuByName(catalog, type)
    if (type.length === 0) {
      errors.push({ field: 'gpuType', message: 'Choose a GPU type, or request zero GPUs.' })
    } else if (gpu === undefined) {
      const available = catalogGpus(catalog).map((entry) => entry.type).join(', ')
      errors.push({
        field: 'gpuType',
        message: `GPU type "${type}" is not available on this target${available.length > 0 ? `; available: ${available}` : ''}.`,
      })
    } else {
      const perNodeCap = limits.maxGpusPerNode > 0 ? limits.maxGpusPerNode : toCount(gpu.maxPerNode)
      if (perNodeCap > 0 && gpusPerNode > perNodeCap) {
        errors.push({
          field: 'gpusPerNode',
          message: limits.maxGpusPerNode > 0
            ? `Queue "${limits.maxGpusPerNodeSource}" allows at most ${perNodeCap} ${type} GPU(s) per node; ${gpusPerNode} requested.`
            : `Each node has at most ${perNodeCap} ${type} GPU(s); ${gpusPerNode} requested.`,
        })
      }
      if (toCount(gpu.count) > 0 && nodes * gpusPerNode > toCount(gpu.count)) {
        errors.push({
          field: 'gpusPerNode',
          message: `Only ${toCount(gpu.count)} ${type} GPU(s) are available in total; ${nodes} × ${gpusPerNode} = ${nodes * gpusPerNode} requested.`,
        })
      }
    }
  }

  const walltime = toCount(plan.walltimeSeconds)
  if (walltime < 1) {
    errors.push({ field: 'walltime', message: 'Set a walltime in DD-HH-MM-SS.' })
  } else if (limits.maxWalltimeSeconds > 0 && walltime > limits.maxWalltimeSeconds) {
    errors.push({
      field: 'walltime',
      message: `Queue "${limits.maxWalltimeSource}" allows at most ${formatWalltime(limits.maxWalltimeSeconds)}; ${formatWalltime(walltime)} requested.`,
    })
  } else if (walltime > MAX_WALLTIME_SECONDS) {
    errors.push({ field: 'walltime', message: 'Walltime is longer than one year.' })
  }

  if (plan.arrayMode !== 'none') {
    if (plan.arrayMode !== 'parallel' && plan.arrayMode !== 'serial') {
      errors.push({ field: 'arrayMode', message: 'Choose parallel, serial, or no array.' })
    }
    const size = toCount(plan.arraySize)
    const cap = Math.min(
      options.maxArraySize ?? MAX_ARRAY_SIZE,
      limits.maxArraySize > 0 ? limits.maxArraySize : MAX_ARRAY_SIZE,
    )
    if (size < 1) {
      errors.push({ field: 'arraySize', message: 'An array needs at least one task.' })
    } else if (size > cap) {
      const source = limits.maxArraySize > 0 && limits.maxArraySizeSource.length > 0
        ? `queue "${limits.maxArraySizeSource}"`
        : 'the scheduler'
      errors.push({ field: 'arraySize', message: `At most ${cap} array task(s) are allowed by ${source}; ${size} requested.` })
    }
    if (plan.arrayMode === 'serial') {
      const gap = toCount(plan.arrayGapSeconds)
      if (gap < MIN_ARRAY_GAP_SECONDS || gap > MAX_ARRAY_GAP_SECONDS) {
        errors.push({
          field: 'arrayGap',
          message: `The serial array gap must be between 1 minute and 24 hours; ${Math.round(gap / 60)} min requested.`,
        })
      }
    }
  }

  return errors
}

/**
 * Build a schema-shaped plan from arbitrary wire values, without checking it
 * against a catalog. The caller validates it afterwards; the projection fold
 * uses this so the committed state always matches the schema even when the
 * catalog was still loading while the command was appended.
 *
 * @param {unknown} raw
 * @param {string} targetKey
 * @returns {object}
 */
export function coercePlan(raw, targetKey) {
  const source = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const queues = []
  for (const name of Array.isArray(source.queues) ? source.queues : []) {
    if (typeof name !== 'string' || name.length === 0) continue
    if (!queues.includes(name)) queues.push(name)
  }
  const plan = {
    enabled: source.enabled !== false,
    scheduler: typeof source.scheduler === 'string' ? source.scheduler : 'none',
    queues,
    nodes: parseCountField(source.nodes, 1),
    cpusPerNode: parseCountField(source.cpusPerNode, 1),
    ramMb: parseCountField(source.ramMb, 1024),
    gpuType: typeof source.gpuType === 'string' ? source.gpuType : '',
    gpusPerNode: parseCountField(source.gpusPerNode, 0),
    walltimeSeconds: parseCountField(source.walltimeSeconds, 0),
    arrayMode: ['none', 'parallel', 'serial'].includes(source.arrayMode) ? source.arrayMode : 'none',
    arraySize: parseCountField(source.arraySize, DEFAULT_ARRAY_SIZE),
    arrayGapSeconds: parseCountField(source.arrayGapSeconds, DEFAULT_ARRAY_GAP_SECONDS),
    targetKey: typeof targetKey === 'string' ? targetKey : '',
  }
  if (plan.arrayMode === 'none') {
    plan.arraySize = 1
    plan.arrayGapSeconds = DEFAULT_ARRAY_GAP_SECONDS
  }
  return plan
}

/**
 * Validate and normalize one wire plan. The client sends the whole plan; the
 * host is the authority, so a stale or forged payload cannot skip a check.
 *
 * @param {unknown} raw
 * @param {{ catalog: object, targetKey: string, maxArraySize?: number }} context
 * @returns {{ ok: true, plan: object } | { ok: false, errors: Array<{field: string, message: string}> }}
 */
export function normalizePlan(raw, context) {
  const catalog = context?.catalog ?? {}
  const targetKey = typeof context?.targetKey === 'string' ? context.targetKey : ''
  const maxArraySize = context?.maxArraySize ?? MAX_ARRAY_SIZE
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: [{ field: 'plan', message: 'The queue plan payload is not an object.' }] }
  }
  const plan = coercePlan(raw, targetKey)
  const enabled = plan.enabled
  if (!enabled) {
    const sanitized = disabledPlan(catalog, targetKey, plan)
    return { ok: true, plan: sanitized }
  }

  const errors = []
  if (catalog.scheduler === 'none' || catalog.scheduler === undefined) {
    errors.push({ field: 'scheduler', message: 'No queue system was detected on this target.' })
  }
  if (typeof raw.scheduler !== 'string' || raw.scheduler !== catalog.scheduler) {
    errors.push({ field: 'scheduler', message: 'The detected queue system changed; reopen the panel and try again.' })
  }
  if (raw.targetKey !== undefined && raw.targetKey !== targetKey) {
    errors.push({ field: 'targetKey', message: 'The execution target changed; reopen the panel and try again.' })
  }
  if (plan.queues.length === 0) {
    errors.push({ field: 'queues', message: 'Select at least one queue.' })
  }
  for (const error of validatePlanValues(plan, catalog, { maxArraySize })) {
    if (!errors.some((seen) => seen.field === error.field && seen.message === error.message)) errors.push(error)
  }
  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, plan }
}
