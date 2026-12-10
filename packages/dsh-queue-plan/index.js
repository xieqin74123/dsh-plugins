/**
 * Queue-submission guide for DeepSeek Harness.
 *
 * The plugin detects the batch queue system on the current execution target
 * (localhost, or an SSH host when the SSH plugin provides `sshExecution`),
 * shows its queues and per-queue node allocation, and lets the user record a
 * validated submission plan for the conversation: queues, nodes, CPUs per node,
 * memory, GPU type and count, walltime and array-job settings. The plan is
 * folded into a `queue-plan` session projection, re-asserted on every user turn,
 * and injected into the Agent's context together with scheduler-specific
 * directives, so the Agent knows exactly how the user wants the job submitted.
 *
 * The plugin only *guides*: it never submits a job itself. The Agent keeps using
 * its normal tools on the target.
 *
 * @module @local/dsh-queue-plan
 */

import z from '@deepseek-ai/schemastery'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { z as zod } from 'zod'

import { runLocalCommand } from './lib/local-exec.js'
import { buildQueueProbeScript, parseQueueProbe } from './lib/probe.js'
import {
  coercePlan,
  disabledPlan,
  normalizePlan,
  planSummaryText,
  toCount,
} from './lib/limits.js'
import {
  catalogSummaryText,
  directivesFor,
  planContextText,
  schedulerLabel,
} from './lib/directives.js'
import { commitPlan, planApplies, planFor } from './lib/plans.js'

/* ── Per-turn session settings snapshot ───────────────────────────────────
   A long run or a compaction must not lose these dock settings, so every
   user-initiated step carries one durable snapshot naming the current
   execution target, Python environment, CPU allocation, GPU switch, and queue
   plan. The agent's own follow-up steps never add one: the snapshot is built
   only when the claimed inbox carries a real user message. Each plugin merges
   its line into the same message, so one turn shows one settings card that
   supersedes the previous one. */
const SETTINGS_KIND = 'session-settings'
const SETTINGS_HEADER = 'Session settings — set by the user in the composer bars and in effect until the user changes them:'
const SETTINGS_SECTIONS = ['Execution target', 'Python environment', 'CPU allocation', 'GPU access', 'Queue submission']

function settingsSnapshot(sections) {
  const ordered = [...sections].sort(
    (left, right) => SETTINGS_SECTIONS.indexOf(left.name) - SETTINGS_SECTIONS.indexOf(right.name),
  )
  return createUserMessage({
    content: [
      {
        type: 'text',
        text: `${SETTINGS_HEADER}\n\n${ordered.map((section) => `- ${section.name}: ${section.text}`).join('\n')}`,
      },
    ],
    source: { kind: SETTINGS_KIND, form: 'snapshot', sections: ordered },
  })
}

function withSettingsSection(messages, section) {
  const index = messages.findIndex((message) => message?.source?.kind === SETTINGS_KIND)
  if (index < 0) return [...messages, settingsSnapshot([section])]
  const sections = (messages[index].source.sections ?? []).filter((entry) => entry.name !== section.name)
  return messages.map((message, at) => (at === index ? settingsSnapshot([...sections, section]) : message))
}

function hasUserMessage(messages) {
  return messages.some((message) => message?.source?.kind === 'user')
}

/** Loader plugin name. */
export const name = 'queue-plan'

/** Required services; `commands` is optional and injected below. */
export const inject = ['tools', 'systemPrompt', 'sessionProjections']

/** Tunables live in the user's patch layer so they survive upgrades. */
export const Config = z.object({
  /** Timeout for one queue probe on a target, in milliseconds. */
  discoveryTimeoutMs: z.number().default(30_000),
  /** How long a probe result is reused before the next refresh. */
  cacheTtlMs: z.number().default(60_000),
  /** Tail retained per output stream, in bytes/characters. */
  maxOutputBytes: z.number().default(1_048_576),
  /** Node rows kept per queue for the hover detail and the tool. */
  nodeLimit: z.number().default(60),
  /** Hard ceiling for parsed node rows, to keep probes and messages sane. */
  maxNodes: z.number().default(5_000),
  /** Hard ceiling for one array job, also bounded by scheduler limits. */
  maxArraySize: z.number().default(10_000),
  /** Register the human `/queue` command. */
  enableCommands: z.boolean().default(true),
})

const COMMAND_NAME = 'queue'
const PROJECTION_KEY = 'queue-plan'
const PROMPT_ORDER = 5300
const LOCAL_COMMAND = 'ssh-local'
const MAX_PAYLOAD_CHARS = 12_000

/** The localhost target used when the SSH plugin is not loaded. */
const LOCAL_TARGET = Object.freeze({ kind: 'localhost', name: 'localhost', key: 'localhost' })

const gpuSchema = zod.object({
  type: zod.string(),
  count: zod.number(),
  maxPerNode: zod.number(),
})

const nodeSchema = zod.object({
  name: zod.string(),
  state: zod.string(),
  cpusUsed: zod.number(),
  cpusTotal: zod.number(),
  memUsedMb: zod.number(),
  memTotalMb: zod.number(),
  gpus: zod.array(gpuSchema),
})

const queueSchema = zod.object({
  name: zod.string(),
  state: zod.enum(['up', 'down', 'unknown']),
  maxWalltimeSeconds: zod.number(),
  maxNodes: zod.number(),
  maxCpus: zod.number(),
  maxMemMb: zod.number(),
  maxCpusPerNode: zod.number(),
  maxMemMbPerNode: zod.number(),
  maxGpusPerNode: zod.number(),
  maxArraySize: zod.number(),
  nodesTotal: zod.number(),
  nodesIdle: zod.number(),
  nodesMixed: zod.number(),
  nodesAlloc: zod.number(),
  nodesDown: zod.number(),
  nodesOther: zod.number(),
  cpusTotal: zod.number(),
  memMbTotal: zod.number(),
  nodes: zod.array(nodeSchema),
  nodesTruncated: zod.boolean(),
  note: zod.string(),
})

const clusterSchema = zod.object({
  nodes: zod.number(),
  cpus: zod.number(),
  memMb: zod.number(),
  maxCpusPerNode: zod.number(),
  maxMemMbPerNode: zod.number(),
})

const planSchema = zod.object({
  enabled: zod.boolean(),
  scheduler: zod.string(),
  queues: zod.array(zod.string()),
  nodes: zod.number(),
  cpusPerNode: zod.number(),
  ramMb: zod.number(),
  gpuType: zod.string(),
  gpusPerNode: zod.number(),
  walltimeSeconds: zod.number(),
  arrayMode: zod.enum(['none', 'parallel', 'serial']),
  arraySize: zod.number(),
  arrayGapSeconds: zod.number(),
  targetKey: zod.string(),
})

const stateSchema = zod.object({
  sshCommand: zod.string(),
  sshArgs: zod.string(),
  /** In-flight `/ssh` invocation; the target commits only after success. */
  pendingSshRun: zod.object({
    id: zod.string(),
    args: zod.string(),
  }).optional(),
  /** Applied queue plans keyed by execution target key, so switching targets
   *  and switching back restores that target's own plan. */
  plans: zod.record(zod.string(), planSchema),
  /** In-flight `/queue apply|off`; the plan commits only after success. */
  pendingApply: zod.object({
    id: zod.string(),
    plan: planSchema,
  }).optional(),
  revision: zod.number(),
})

const viewSchema = zod.object({
  target: zod.string(),
  targetKind: zod.enum(['localhost', 'host', 'unknown']),
  targetKey: zod.string(),
  targetAddress: zod.string(),
  scheduler: zod.string(),
  label: zod.string(),
  version: zod.string(),
  flavor: zod.string(),
  host: zod.string(),
  detected: zod.boolean(),
  loading: zod.boolean(),
  error: zod.string(),
  queues: zod.array(queueSchema),
  pool: zod.array(nodeSchema),
  poolTruncated: zod.boolean(),
  gpus: zod.array(gpuSchema),
  cluster: clusterSchema,
  plan: planSchema.nullable(),
  applied: zod.boolean(),
  directives: zod.string(),
  revision: zod.number(),
})

function warn(ctx, message) {
  try {
    ctx.logger?.warn(`queue-plan: ${message}`)
  } catch {
    // Logging must never fail a tool call or a reload.
  }
}

function positiveInteger(value, fallback, minimum, maximum) {
  if (!Number.isFinite(value)) return fallback
  return Math.min(maximum, Math.max(minimum, Math.floor(value)))
}

function errorMessage(error) {
  if (error instanceof Error && error.message.length > 0) return error.message
  return String(error)
}

function initialSelectionState() {
  return {
    sshCommand: LOCAL_COMMAND,
    sshArgs: '',
    plans: {},
    revision: 0,
  }
}

function targetSummary(target) {
  if (target.kind === 'host') {
    return `SSH host "${target.name}"${target.address === undefined ? '' : ` — ${target.address}`}`
  }
  if (target.kind === 'unknown') return `unresolved selection "${target.name}"`
  return 'localhost (this machine)'
}

/** The empty catalog record used for failures and unresolved targets. */
function emptyRecord(error) {
  return {
    loadedAt: Date.now(),
    scheduler: 'none',
    label: 'No queue system',
    version: '',
    flavor: '',
    host: '',
    queues: [],
    pool: [],
    poolTruncated: false,
    gpus: [],
    cluster: { nodes: 0, cpus: 0, memMb: 0, maxCpusPerNode: 0, maxMemMbPerNode: 0 },
    warnings: [],
    error: error ?? '',
  }
}

function text(value) {
  return typeof value === 'string' ? value : ''
}

/** Clamp a parsed probe into the exact shape the view and tool expect. */
function sanitizeCatalog(probe) {
  const scheduler = ['slurm', 'pbs', 'sge', 'lsf', 'htcondor'].includes(probe?.scheduler)
    ? probe.scheduler
    : 'none'
  const gpus = (Array.isArray(probe?.gpus) ? probe.gpus : [])
    .map((gpu) => ({
      type: text(gpu?.type),
      count: toCount(gpu?.count),
      maxPerNode: toCount(gpu?.maxPerNode),
    }))
    .filter((gpu) => gpu.type.length > 0)
  const nodes = (list) => (Array.isArray(list) ? list : []).map((node) => ({
    name: text(node?.name),
    state: ['idle', 'mixed', 'alloc', 'down', 'other'].includes(node?.state) ? node.state : 'other',
    cpusUsed: toCount(node?.cpusUsed),
    cpusTotal: toCount(node?.cpusTotal),
    memUsedMb: toCount(node?.memUsedMb),
    memTotalMb: toCount(node?.memTotalMb),
    gpus: (Array.isArray(node?.gpus) ? node.gpus : [])
      .map((gpu) => ({ type: text(gpu?.type), count: toCount(gpu?.count), maxPerNode: toCount(gpu?.maxPerNode) }))
      .filter((gpu) => gpu.type.length > 0),
  }))
  const rawVersion = text(probe?.version)
  const label = text(probe?.label) || (scheduler === 'none' ? 'No queue system' : scheduler)
  // `sinfo -V` prints "slurm 23.11.4" and `qstat --version` may print
  // "PBS Pro 20.0.1"; the banner already shows the label, so drop a leading
  // copy of it rather than printing "Slurm slurm 23.11.4".
  const lowerVersion = rawVersion.toLowerCase()
  const lowerLabel = label.toLowerCase()
  let version = rawVersion
  if (lowerLabel.length > 0 && lowerVersion.startsWith(`${lowerLabel} `)) {
    version = rawVersion.slice(label.length + 1)
  } else {
    version = rawVersion.replace(/^(slurm|pbs|sge|lsf|htcondor)[\s:]+/i, '')
  }
  return {
    scheduler,
    label,
    version: version.slice(0, 120),
    flavor: text(probe?.flavor),
    host: text(probe?.host),
    queues: (Array.isArray(probe?.queues) ? probe.queues : []).map((queue) => ({
      name: text(queue?.name),
      state: ['up', 'down', 'unknown'].includes(queue?.state) ? queue.state : 'unknown',
      maxWalltimeSeconds: toCount(queue?.maxWalltimeSeconds),
      maxNodes: toCount(queue?.maxNodes),
      maxCpus: toCount(queue?.maxCpus),
      maxMemMb: toCount(queue?.maxMemMb),
      maxCpusPerNode: toCount(queue?.maxCpusPerNode),
      maxMemMbPerNode: toCount(queue?.maxMemMbPerNode),
      maxGpusPerNode: toCount(queue?.maxGpusPerNode),
      maxArraySize: toCount(queue?.maxArraySize),
      nodesTotal: toCount(queue?.nodesTotal),
      nodesIdle: toCount(queue?.nodesIdle),
      nodesMixed: toCount(queue?.nodesMixed),
      nodesAlloc: toCount(queue?.nodesAlloc),
      nodesDown: toCount(queue?.nodesDown),
      nodesOther: toCount(queue?.nodesOther),
      cpusTotal: toCount(queue?.cpusTotal),
      memMbTotal: toCount(queue?.memMbTotal),
      nodes: nodes(queue?.nodes),
      nodesTruncated: queue?.nodesTruncated === true,
      note: text(queue?.note),
    })).filter((queue) => queue.name.length > 0),
    pool: nodes(probe?.pool),
    poolTruncated: probe?.poolTruncated === true,
    gpus,
    cluster: {
      nodes: toCount(probe?.cluster?.nodes),
      cpus: toCount(probe?.cluster?.cpus),
      memMb: toCount(probe?.cluster?.memMb),
      maxCpusPerNode: toCount(probe?.cluster?.maxCpusPerNode),
      maxMemMbPerNode: toCount(probe?.cluster?.maxMemMbPerNode),
    },
    warnings: (Array.isArray(probe?.warnings) ? probe.warnings : [])
      .map((warning) => text(warning))
      .filter((warning) => warning.length > 0),
  }
}

/** One line of node allocation for the tool's per-queue detail. */
function nodeLine(node) {
  const gpus = node.gpus.map((gpu) => `${gpu.type}×${gpu.count}`).join(' ')
  const memory = node.memTotalMb > 0 ? `, ${node.memUsedMb}/${node.memTotalMb} MB` : ''
  return `  - ${node.name}: ${node.state}, ${node.cpusUsed}/${node.cpusTotal} CPU${memory}${gpus.length > 0 ? `, ${gpus}` : ''}`
}

/** One-line queue plan for the per-turn settings snapshot. */
function settingsQueueText(selection) {
  const { target, record, plan, applied } = selection
  if (target.kind === 'unknown') {
    return 'No target yet — pick localhost or a host before adding scheduler directives.'
  }
  if (record === undefined) {
    return 'Queue information for this target has not been read yet; call `queue_info` before adding scheduler directives.'
  }
  if (record.scheduler === 'none') {
    return record.error.length > 0
      ? `Queue detection failed on ${targetSummary(target)} (${record.error}); do not add scheduler directives.`
      : `No supported queue system was detected on ${targetSummary(target)}; do not add scheduler directives.`
  }
  if (plan === null) {
    return `Queue submission is not configured on this target (${schedulerLabel(record)} available); do not add scheduler directives unless the user asks.`
  }
  if (!applied) {
    return `A queue plan is saved for ${targetSummary(target)} but was recorded under a different queue system; it does not apply. Do not add scheduler directives unless the user asks.`
  }
  if (!plan.enabled) {
    return 'The user turned queue submission off for this conversation; do not add scheduler directives or submit through the scheduler.'
  }
  return `${schedulerLabel(record)} on ${targetSummary(target)} — ${planSummaryText(plan)}. Rule: 所有并行任务必须以队列任务形式提交，禁止在登陆节点运行并行任务。 Use the matching directives from the Queue submission section.`
}

export function apply(ctx, config = {}) {
  const settings = {
    discoveryTimeoutMs: positiveInteger(config.discoveryTimeoutMs, 30_000, 1_000, 86_400_000),
    cacheTtlMs: positiveInteger(config.cacheTtlMs, 60_000, 1_000, 86_400_000),
    maxOutputBytes: positiveInteger(config.maxOutputBytes, 1_048_576, 4_096, 16 * 1024 * 1024),
    nodeLimit: positiveInteger(config.nodeLimit, 60, 1, 500),
    maxNodes: positiveInteger(config.maxNodes, 5_000, 1, 100_000),
    maxArraySize: positiveInteger(config.maxArraySize, 10_000, 1, 1_000_000),
    enableCommands: config.enableCommands !== false,
  }
  const PROBE_SCRIPT = buildQueueProbeScript()

  /** target key → probe record */
  const catalogs = new Map()
  /** target key → in-flight probe */
  const inflight = new Map()
  let projection
  let disposed = false
  let commandContext
  let commandDisposers = []

  function sshService() {
    if (disposed) return undefined
    try {
      return ctx.get('sshExecution')
    } catch {
      return undefined
    }
  }

  function readSelectionState(session) {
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

  /**
   * Resolve one mirrored `ssh-target` state to a target. Without the SSH plugin
   * only localhost exists: a historical remote selection must not be applied to
   * this machine, so it becomes an unresolved target instead.
   */
  function resolveMirroredTarget(command, args) {
    const local = command === LOCAL_COMMAND || command === '' || command === undefined
    const ssh = sshService()
    if (ssh === undefined) {
      if (local) return LOCAL_TARGET
      const name = typeof args === 'string' && args.length > 0 ? args : String(command)
      return { kind: 'unknown', name, key: `unknown:${name}` }
    }
    try {
      return ssh.resolveState({ command, args })
    } catch {
      const name = typeof args === 'string' && args.length > 0 ? args : String(command)
      return { kind: 'unknown', name, key: `unknown:${name}` }
    }
  }

  /** The target the session is actually on: SSH target when available, else localhost. */
  function resolveSessionTarget(session) {
    const ssh = sshService()
    if (ssh === undefined) return LOCAL_TARGET
    try {
      return ssh.resolveSession(session)
    } catch {
      return LOCAL_TARGET
    }
  }

  /**
   * The target a mirrored `ssh-target` state maps to for the current session.
   * Without the SSH plugin a remote mirror is not a real target here: this
   * machine is, so only a local mirror keeps its meaning.
   */
  function currentTargetForState(projected) {
    if (sshService() === undefined) return LOCAL_TARGET
    return resolveMirroredTarget(projected.sshCommand, projected.sshArgs)
  }

  function selectionFor(session) {
    const state = readSelectionState(session) ?? initialSelectionState()
    const target = resolveSessionTarget(session)
    const record = catalogs.get(target.key)
    const plan = planFor(state, target.key)
    const applied = planApplies(plan, target.key, record?.scheduler)
    return { state, target, record, plan, applied }
  }

  async function runOnTarget(target, command, options) {
    const ssh = sshService()
    if (ssh !== undefined) {
      return ssh.run({
        target,
        command,
        timeoutMs: options.timeoutMs,
        maxOutputBytes: options.maxOutputBytes,
        signal: options.signal,
      })
    }
    if (target.kind !== 'localhost') {
      throw new Error(`the execution target ${target.name} needs the SSH plugin, which is not loaded`)
    }
    return runLocalCommand({
      command,
      timeoutMs: options.timeoutMs,
      maxOutputBytes: options.maxOutputBytes,
      signal: options.signal,
    })
  }

  /**
   * Probe one target, reusing a fresh cached record. Concurrent callers share
   * one probe; `force` bypasses the cache but still joins an in-flight probe.
   */
  async function ensureCatalog(target, options = {}) {
    if (target.kind === 'unknown') {
      const record = emptyRecord(
        `The execution target is unresolved (${target.name}); choose localhost or an SSH host in the target bar first.`,
      )
      catalogs.set(target.key, record)
      return record
    }
    const key = target.key
    const cached = catalogs.get(key)
    const fresh = cached !== undefined
      && cached.error === ''
      && (Date.now() - cached.loadedAt) < settings.cacheTtlMs
    if (!options.force && fresh) return cached
    const running = inflight.get(key)
    if (running !== undefined) return running

    const promise = (async () => {
      let result
      try {
        result = await runOnTarget(target, PROBE_SCRIPT, {
          timeoutMs: settings.discoveryTimeoutMs,
          maxOutputBytes: settings.maxOutputBytes,
          signal: options.signal,
        })
      } catch (error) {
        const message = `Could not probe the queue system on ${targetSummary(target)}: ${errorMessage(error)}`
        const previous = catalogs.get(key)
        // A transient probe failure must not erase a good catalog and disable
        // the bar; keep the last successful result and report the failure.
        const record = previous !== undefined && previous.scheduler !== 'none'
          ? { ...previous, loadedAt: Date.now(), error: message }
          : emptyRecord(message)
        catalogs.set(key, record)
        return record
      }
      if (disposed) return emptyRecord('the plugin is unloading')

      let probe
      try {
        probe = parseQueueProbe(result.stdout, result.stderr, {
          maxNodes: settings.maxNodes,
          nodeLimit: settings.nodeLimit,
        })
      } catch (error) {
        const message = `Could not parse the queue probe on ${targetSummary(target)}: ${errorMessage(error)}`
        const previous = catalogs.get(key)
        const record = previous !== undefined && previous.scheduler !== 'none'
          ? { ...previous, loadedAt: Date.now(), error: message }
          : emptyRecord(message)
        catalogs.set(key, record)
        return record
      }
      const catalog = sanitizeCatalog(probe)
      let error = ''
      if (result.timedOut) {
        error = `Queue discovery timed out after ${Math.round(result.durationMs)}ms on ${targetSummary(target)}.`
      } else if (result.spawnError !== undefined) {
        error = `Could not start queue discovery on ${targetSummary(target)}: ${result.spawnError}`
      } else if (result.aborted) {
        error = 'Queue discovery was cancelled.'
      } else if (catalog.scheduler === 'none') {
        error = text(probe?.error)
        if (error.length === 0 && result.exitCode !== undefined && result.exitCode !== 0) {
          const tail = [...catalog.warnings, text(result.stderr)].join(' ').trim()
          error = `Queue discovery exited with code ${result.exitCode} on ${targetSummary(target)}${tail.length > 0 ? `: ${tail.slice(0, 300)}` : '.'}`
        }
      } else if (result.exitCode !== undefined && result.exitCode !== 0) {
        error = `Queue discovery exited with code ${result.exitCode} on ${targetSummary(target)}; the report may be partial.`
      }
      let record = {
        ...catalog,
        loadedAt: Date.now(),
        error,
      }
      if (catalog.scheduler === 'none' && error.length > 0) {
        const previous = catalogs.get(key)
        if (previous !== undefined && previous.scheduler !== 'none') {
          record = {
            ...previous,
            loadedAt: Date.now(),
            error: `${error} The last successful probe is shown.`,
          }
        }
      }
      catalogs.set(key, record)
      return record
    })().finally(() => {
      inflight.delete(key)
    })
    inflight.set(key, promise)
    return promise
  }

  function appliedPlanOf(selection) {
    return selection.applied ? selection.plan : null
  }

  function planInjectionText(selection, record, plan) {
    if (plan.enabled) return planContextText(record, plan, targetSummary(selection.target))
    return queueOffText(selection.target)
  }

  function queueOffText(target) {
    return [
      `The user turned off queue submission for this conversation on ${targetSummary(target)}.`,
      'Do not add scheduler directives (#SBATCH, #PBS, #$, #BSUB, or submit-file equivalents) and do not submit through a queue system.',
      'Treat submission settings as "the user did not specify a queue system": ask before adding any scheduler-specific parameters.',
    ].join('\n')
  }

  function disposeCommands() {
    for (const dispose of commandDisposers) {
      try { dispose() } catch { /* already gone */ }
    }
    commandDisposers = []
  }

  function registerCommands() {
    disposeCommands()
    if (disposed || !settings.enableCommands || commandContext === undefined) return
    try {
      commandDisposers.push(commandContext.commands.register({
        name: COMMAND_NAME,
        description: 'Show the queue system detected on the target, or set the queue submission plan',
        input: { hint: '[show|refresh|off]' },
        handler: async ({ agent, rawInput, signal }) => {
          const input = rawInput.trim().replace(/^@/, '')
          const match = /^(\S+)(?:\s+([\s\S]*))?$/.exec(input)
          const verb = (match?.[1] ?? '').toLowerCase()
          const rest = (match?.[2] ?? '').trim()
          const target = resolveSessionTarget(agent.session)
          if (target.kind === 'unknown') {
            return {
              kind: 'error',
              text: `The execution target is unresolved (${target.name}). Choose localhost or an SSH host in the target bar first.`,
            }
          }
          const usage = 'Usage: /queue show, /queue refresh, /queue off. The composer bar applies a full plan.'

          if (verb === '' || verb === 'show' || verb === 'refresh') {
            const record = await ensureCatalog(target, { force: verb === 'refresh', signal })
            const selection = selectionFor(agent.session)
            const lines = [catalogSummaryText(record, targetSummary(target))]
            const plan = appliedPlanOf(selection)
            if (plan !== null) {
              lines.push('', planInjectionText(selection, record, plan))
            } else {
              lines.push('', 'No queue plan is applied on this target yet. Open the queue bar above the composer to set one.')
            }
            lines.push('', usage)
            return { kind: 'success', text: lines.join('\n') }
          }

          if (verb === 'off') {
            const record = await ensureCatalog(target)
            const selection = selectionFor(agent.session)
            try {
              agent.inject(createUserMessage({
                content: [{ type: 'text', text: queueOffText(target) }],
                source: { kind: 'user' },
              }))
            } catch (error) {
              return { kind: 'error', text: `Could not turn queue submission off: ${errorMessage(error)}` }
            }
            const previous = selection.plan
            const plan = disabledPlan(record, target.key, previous)
            return {
              kind: 'success',
              text: `Queue submission on ${targetSummary(target)}: off. ${planSummaryText(plan)}`,
            }
          }

          if (verb === 'apply') {
            if (rest.length === 0 || rest.length > MAX_PAYLOAD_CHARS) {
              return { kind: 'error', text: `The plan payload is missing or too large. ${usage}` }
            }
            if (!/^[A-Za-z0-9_-]+$/.test(rest)) {
              return { kind: 'error', text: `The plan payload is malformed. ${usage}` }
            }
            let parsed
            try {
              parsed = JSON.parse(Buffer.from(rest, 'base64url').toString('utf8'))
            } catch {
              return { kind: 'error', text: `The plan payload is not valid JSON. ${usage}` }
            }
            const record = await ensureCatalog(target, { signal })
            const normalized = normalizePlan(parsed, {
              catalog: record,
              targetKey: target.key,
              maxArraySize: settings.maxArraySize,
            })
            if (!normalized.ok) {
              const detail = normalized.errors.map((error) => error.message).join(' ')
              return { kind: 'error', text: `The queue plan was rejected: ${detail}` }
            }
            const plan = normalized.plan
            if (plan.enabled && record.scheduler === 'none') {
              return {
                kind: 'error',
                text: `No supported queue system was detected on ${targetSummary(target)}, so a queue plan cannot be applied.`,
              }
            }
            try {
              agent.inject(createUserMessage({
                content: [{ type: 'text', text: planInjectionText(selectionFor(agent.session), record, plan) }],
                source: { kind: 'user' },
              }))
            } catch (error) {
              return { kind: 'error', text: `Could not apply the queue plan: ${errorMessage(error)}` }
            }
            return {
              kind: 'success',
              text: plan.enabled
                ? `Queue plan applied on ${targetSummary(target)}: ${planSummaryText(plan)}. The Agent will use it from your next message.`
                : `Queue submission is now off on ${targetSummary(target)}. The Agent will not add scheduler directives.`,
            }
          }

          return { kind: 'error', text: `Unknown queue command "${verb}". ${usage}` }
        },
      }))
    } catch (error) {
      warn(ctx, `could not register /${COMMAND_NAME}: ${String(error)}`)
    }
  }

  function planForView(projected, target, record) {
    const plan = planFor(projected, target.key)
    return { plan, applied: planApplies(plan, target.key, record?.scheduler) }
  }

  async function initializeProjection() {
    // Wait for the SSH catalog before the first view is computed, so a resumed
    // session with a remote target does not publish an "unknown" target that no
    // later state change would refresh. Without the SSH plugin this is skipped.
    const ssh = sshService()
    if (ssh !== undefined) {
      try {
        await Promise.race([
          ssh.ready(),
          new Promise((resolve) => setTimeout(resolve, 8_000)),
        ])
      } catch {
        // The plugin still works with the SSH service's partially loaded catalog.
      }
    }
    if (disposed || projection !== undefined) return
    try {
      projection = await ctx.sessionProjections.register({
        key: PROJECTION_KEY,
        stateSchema,
        stateVersion: 2,
        init: () => initialSelectionState(),
        apply: (previous, event) => {
          // Discovery is asynchronous and starts after `command/run` is
          // appended. `command/done` is the first event guaranteed to arrive
          // after the handler populated the catalog, so every completion bumps
          // the revision and makes the client view recompute with fresh data.
          if (event.type === 'command/done') {
            const next = { ...previous, revision: previous.revision + 1 }
            const pendingSsh = previous.pendingSshRun
            if (pendingSsh !== undefined && pendingSsh.id === event.data.commandId) {
              next.pendingSshRun = undefined
              // An empty args listing only republishes the catalog; a failed
              // switch keeps the old target. This mirrors ssh-target exactly.
              if (pendingSsh.args.length > 0 && event.data.kind === 'success') {
                next.sshCommand = 'ssh'
                next.sshArgs = pendingSsh.args
              }
            }
            const pendingApply = previous.pendingApply
            if (pendingApply !== undefined && pendingApply.id === event.data.commandId) {
              next.pendingApply = undefined
              // Only a successful selection command commits the plan; a
              // rejected resource or a failed context injection keeps the old one.
              // Plans are keyed by target, so applying on another target (or
              // turning queues off there) never replaces this target's plan.
              if (event.data.kind === 'success') {
                next.plans = commitPlan(previous, pendingApply.plan)
              }
            }
            return next
          }
          if (event.type !== 'command/run') return previous
          const command = event.data.name
          const args = (event.data.args ?? '').trim().replace(/^@/, '')
          if (command === 'ssh') {
            return { ...previous, pendingSshRun: { id: event.data.commandId, args } }
          }
          if (command === LOCAL_COMMAND) {
            if (previous.sshCommand === LOCAL_COMMAND && previous.pendingSshRun === undefined) return previous
            return { ...previous, sshCommand: LOCAL_COMMAND, sshArgs: '', pendingSshRun: undefined }
          }
          if (command.startsWith('ssh-')) {
            if (previous.sshCommand === command && previous.pendingSshRun === undefined) return previous
            return { ...previous, sshCommand: command, sshArgs: '', pendingSshRun: undefined }
          }
          if (command !== COMMAND_NAME) return previous
          const lowered = args.toLowerCase()
          if (lowered.length === 0 || lowered === 'show' || lowered === 'refresh') {
            return { ...previous, revision: previous.revision + 1 }
          }
          const target = resolveMirroredTarget(previous.sshCommand, previous.sshArgs)
          if (target.kind === 'unknown') return previous
          if (lowered === 'off') {
            const catalog = catalogs.get(target.key) ?? emptyRecord('')
            return {
              ...previous,
              pendingApply: {
                id: event.data.commandId,
                plan: disabledPlan(catalog, target.key, planFor(previous, target.key)),
              },
            }
          }
          if (!/^apply\s+/i.test(args)) return previous
          // Base64url is case-sensitive, so slice the original arguments, not
          // the lowercased verb copy used for the show/refresh/off checks.
          const payload = args.replace(/^apply\s+/i, '').trim()
          if (payload.length === 0) return previous
          let parsed
          try {
            parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
          } catch {
            return previous
          }
          const catalog = catalogs.get(target.key)
          const normalized = catalog === undefined
            ? { ok: true, plan: coercePlan(parsed, target.key) }
            : normalizePlan(parsed, { catalog, targetKey: target.key, maxArraySize: settings.maxArraySize })
          if (!normalized.ok) return previous
          return {
            ...previous,
            pendingApply: { id: event.data.commandId, plan: normalized.plan },
          }
        },
        wire: {
          viewSchema,
          view: (projected) => {
            const target = currentTargetForState(projected)
            const record = catalogs.get(target.key)
            const planState = planForView(projected, target, record)
            const catalog = record ?? emptyRecord('')
            const loading = record === undefined && target.kind !== 'unknown'
            const directives = planState.applied && planState.plan?.enabled === true && record !== undefined
              ? directivesFor(record, planState.plan).join('\n')
              : ''
            return {
              target: target.name,
              targetKind: target.kind,
              targetKey: target.key,
              targetAddress: target.address ?? '',
              scheduler: catalog.scheduler,
              label: catalog.label,
              version: catalog.version,
              flavor: catalog.flavor,
              host: catalog.host,
              detected: record !== undefined && catalog.scheduler !== 'none',
              loading,
              error: record?.error ?? '',
              queues: catalog.queues,
              pool: catalog.pool,
              poolTruncated: catalog.poolTruncated,
              gpus: catalog.gpus,
              cluster: catalog.cluster,
              plan: planState.plan,
              applied: planState.applied,
              directives,
              revision: projected.revision,
            }
          },
          summary: true,
        },
      })
    } catch (error) {
      warn(ctx, `could not register queue projection: ${String(error)}`)
    }
  }

  ctx.effect(() => () => {
    disposed = true
    disposeCommands()
  }, 'queue-plan: registration lifetime')

  // Model-facing tool. It probes on demand, so a cluster whose nodes changed is
  // visible without a reload.
  ctx.tools.register(defineTool({
    name: 'queue_info',
    description: [
      'Report the batch queue system detected on the current execution target (Slurm, PBS, SGE, LSF or HTCondor) and the queue submission plan the user set for this conversation.',
      'The target follows the target bar: localhost reads this machine, an SSH host is queried through OpenSSH when the SSH plugin is loaded.',
      'The result lists every queue with its node states, known limits and GPU types, plus the directives the user asked for. Pass queue to list the node allocation of one queue.',
      'Call this before writing or submitting a batch job, and set refresh=true after the cluster changed.',
    ].join(' '),
    parameters: {
      refresh: {
        type: 'boolean',
        description: 'Probe the target again instead of using the cached result.',
      },
      queue: {
        type: 'string',
        description: 'Return the node allocation of this queue.',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args, exec) {
      if (exec.signal.aborted) throw new Error('queue_info was cancelled')
      const selection = selectionFor(exec.agent.session)
      const record = await ensureCatalog(selection.target, {
        force: args.refresh === true,
        signal: exec.signal,
      })
      const current = selectionFor(exec.agent.session)
      const lines = [catalogSummaryText(record, targetSummary(current.target))]
      if (typeof args.queue === 'string' && args.queue.trim().length > 0) {
        const wanted = args.queue.trim()
        const queue = record.queues.find((entry) => entry.name === wanted)
        if (queue === undefined) {
          lines.push('', `Queue "${wanted}" was not found on this target.`)
        } else {
          const nodes = queue.nodes.length > 0 ? queue.nodes : record.pool
          const truncated = queue.nodes.length > 0 ? queue.nodesTruncated : record.poolTruncated
          lines.push('', `Node allocation for queue ${wanted}${queue.nodes.length === 0 ? ' (shared pool)' : ''}:`)
          if (nodes.length === 0) lines.push('  (no node detail was reported)')
          for (const node of nodes) lines.push(nodeLine(node))
          if (truncated) lines.push(`  … more nodes not shown; ${queue.nodesTotal} node(s) in total.`)
        }
      }
      const plan = appliedPlanOf(current)
      if (plan !== null) {
        lines.push('', planInjectionText(current, record, plan))
      } else if (record.scheduler !== 'none') {
        lines.push('', 'No queue plan is applied on this target. Do not add scheduler directives unless the user asks; ask the user to set the queue bar above the composer.')
      }
      return lines.join('\n')
    },
    presentCall: () => ({ card: 'generic', title: 'Queue information', kind: 'read' }),
  }))

  ctx.systemPrompt.section({
    name: 'queue:submission',
    order: PROMPT_ORDER,
    interpolate: false,
    text: (promptContext) => {
      const agent = promptContext?.agent
      const selection = agent === undefined
        ? {
            state: undefined,
            target: LOCAL_TARGET,
            record: catalogs.get(LOCAL_TARGET.key),
            plan: null,
            applied: false,
          }
        : selectionFor(agent.session)
      const target = selection.target
      const record = selection.record
      // Warm the catalog for the next message when the first prompt arrives
      // before the initial probe finished. The view republishes when it lands.
      if (agent !== undefined && record === undefined && target.kind !== 'unknown') {
        void ensureCatalog(target).catch(() => {})
      }
      const lines = ['## Queue submission', '', `Execution target: **${targetSummary(target)}**.`]
      if (target.kind === 'unknown') {
        lines.push(
          'The execution target is unresolved, so no queue system is known.',
          'Ask the user to pick localhost or an SSH host in the target bar before writing a batch job.',
        )
        return lines.join('\n')
      }
      if (record === undefined) {
        lines.push(
          'Queue system: not read yet for this target.',
          'Call `queue_info` before writing a job script; do not assume the scheduler or its limits.',
        )
        return lines.join('\n')
      }
      if (record.scheduler === 'none') {
        lines.push(
          record.error.length > 0
            ? `Queue detection failed: ${record.error}`
            : 'No supported queue system (Slurm, PBS, SGE, LSF, HTCondor) was detected on this target.',
          'Do not add scheduler directives or submit through a queue system unless the user explicitly asks and confirms the target.',
          'Use `queue_info` to retry detection, and follow the queue bar above the composer.',
        )
        return lines.join('\n')
      }
      lines.push(
        `Queue system: **${schedulerLabel(record)}**${record.version.length > 0 ? ` ${record.version}` : ''}${record.flavor.length > 0 ? ` (${record.flavor})` : ''}${record.host.length > 0 ? ` on ${record.host}` : ''}.`,
        `Queues: ${record.queues.length > 0 ? record.queues.map((queue) => `${queue.name} (${queue.state})`).join(', ') : '(none reported)'}.`,
      )
      if (selection.plan === null) {
        lines.push(
          '',
          'The user has not configured queue submission on this target.',
          'Do not add scheduler directives unless the user asks; call `queue_info` to inspect capacity first.',
        )
      } else if (!selection.applied) {
        lines.push(
          '',
          'A queue plan is saved for this target but was recorded under a different queue system, so it does not apply here.',
          'Do not reuse its queues or directives; ask the user to configure the queue bar for this target.',
        )
      } else if (selection.plan.enabled !== true) {
        lines.push('', queueOffText(target))
      } else {
        lines.push('', planContextText(record, selection.plan, targetSummary(target)))
      }
      lines.push(
        '',
        'Use `queue_info` to re-read the target, and follow the plan shown in the queue bar above the composer.',
        'Never submit, cancel or modify jobs without the user\'s explicit request.',
      )
      return lines.join('\n')
    },
  })

  ctx.inject(['commands'], (commandsCtx) => {
    commandContext = commandsCtx
    registerCommands()
    return () => {
      commandContext = undefined
      disposeCommands()
    }
  })

  async function initialize() {
    await initializeProjection()
    if (disposed) return
    // Warm localhost so the chip is decided without opening the panel. A remote
    // target probes lazily when the chip is opened or a command needs it.
    try {
      await ensureCatalog(LOCAL_TARGET)
    } catch (error) {
      warn(ctx, `initial queue probe failed: ${String(error)}`)
    }
  }

  // Re-assert the queue plan on every user turn.
  ctx.on('agent/pre-step', async ({ agent, messages }, next) => {
    const decision = await next()
    if (decision.kind === 'reject' || !hasUserMessage(messages)) return decision
    try {
      return {
        ...decision,
        messages: withSettingsSection(decision.messages, {
          name: 'Queue submission',
          text: settingsQueueText(selectionFor(agent.session)),
        }),
      }
    } catch (error) {
      warn(ctx, `settings reminder failed: ${String(error)}`)
      return decision
    }
  })

  void initialize()
}
