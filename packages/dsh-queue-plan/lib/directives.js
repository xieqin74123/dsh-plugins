/**
 * Scheduler-specific submission guidance.
 *
 * The queue plan is scheduler-neutral; this module turns it into the directives
 * a job script needs, together with the notes that keep the Agent honest about
 * syntax that differs between scheduler versions. It only *guides* submission:
 * the Agent still creates and submits the job with its normal tools.
 *
 * @module @local/dsh-queue-plan/lib/directives
 */

import {
  effectiveLimits,
  formatDuration,
  formatMemoryMb,
  formatWalltime,
  planArrayText,
  planResourceText,
  SCHEDULER_NAMES,
} from './limits.js'

function pad(value, width = 2) {
  return String(value).padStart(width, '0')
}

function clockTime(seconds) {
  const total = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(total / 3_600)
  const minutes = Math.floor((total % 3_600) / 60)
  const secs = total % 60
  return `${pad(hours)}:${pad(minutes)}:${pad(secs)}`
}

function slurmTime(seconds) {
  const total = Math.max(0, Math.floor(seconds))
  const days = Math.floor(total / 86_400)
  const hours = Math.floor((total % 86_400) / 3_600)
  const minutes = Math.floor((total % 3_600) / 60)
  const secs = total % 60
  const clock = `${pad(hours)}:${pad(minutes)}:${pad(secs)}`
  return days > 0 ? `${days}-${clock}` : clock
}

function lsfTime(seconds) {
  const total = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(total / 3_600)
  const minutes = Math.floor((total % 3_600) / 60)
  return `${pad(hours)}:${pad(minutes)}`
}

function memoryToken(mb) {
  return formatMemoryMb(mb).replace(/\s+/g, '')
}

/** The scheduler label used in sentences. */
export function schedulerLabel(catalog) {
  return catalog?.label && String(catalog.label).length > 0
    ? String(catalog.label)
    : (SCHEDULER_NAMES[catalog?.scheduler] ?? 'Queue system')
}

/** Directive lines for the job script. Empty when the plan is disabled. */
export function directivesFor(catalog, plan) {
  if (!plan || plan.enabled !== true) return []
  const scheduler = catalog?.scheduler
  const gpu = plan.gpusPerNode > 0 && typeof plan.gpuType === 'string' && plan.gpuType.length > 0
  const array = plan.arrayMode === 'none' ? 0 : plan.arraySize
  const lines = []
  if (scheduler === 'slurm') {
    lines.push(`#SBATCH --partition=${plan.queues.join(',')}`)
    lines.push(`#SBATCH --nodes=${plan.nodes}`)
    lines.push(`#SBATCH --cpus-per-task=${plan.cpusPerNode}`)
    lines.push(`#SBATCH --mem=${plan.ramMb}M`)
    if (gpu) lines.push(`#SBATCH --gres=gpu:${plan.gpuType}:${plan.gpusPerNode}`)
    lines.push(`#SBATCH --time=${slurmTime(plan.walltimeSeconds)}`)
    if (array > 0) lines.push(`#SBATCH --array=1-${array}${plan.arrayMode === 'serial' ? '%1' : ''}`)
  } else if (scheduler === 'pbs') {
    // A PBS job names one queue, so the first selected queue leads and the
    // caller is told to submit once per queue.
    lines.push(`#PBS -q ${plan.queues[0] ?? 'default'}`)
    const select = [`${plan.nodes}`, `ncpus=${plan.cpusPerNode}`, `mem=${plan.ramMb}mb`]
    if (gpu) select.push(`ngpus=${plan.gpusPerNode}`)
    lines.push(`#PBS -l select=${select.join(':')}`)
    lines.push(`#PBS -l walltime=${clockTime(plan.walltimeSeconds)}`)
    if (array > 0) lines.push(`#PBS -J 1-${array}`)
  } else if (scheduler === 'sge') {
    lines.push(`#$ -q ${plan.queues.join(',')}`)
    lines.push(`#$ -pe smp ${plan.nodes * plan.cpusPerNode}`)
    lines.push(`#$ -l h_vmem=${memoryToken(plan.ramMb)}`)
    lines.push(`#$ -l h_rt=${clockTime(plan.walltimeSeconds)}`)
    if (gpu) lines.push(`#$ -l gpu=${plan.gpusPerNode}`)
    if (array > 0) lines.push(`#$ -t 1-${array}${plan.arrayMode === 'serial' ? ' -tc 1' : ''}`)
  } else if (scheduler === 'lsf') {
    lines.push(`#BSUB -q ${plan.queues[0] ?? 'normal'}`)
    lines.push(`#BSUB -n ${plan.nodes * plan.cpusPerNode}`)
    lines.push(`#BSUB -R "span[ptile=${plan.cpusPerNode}]"`)
    lines.push(`#BSUB -M ${plan.ramMb}`)
    lines.push(`#BSUB -W ${lsfTime(plan.walltimeSeconds)}`)
    if (gpu) lines.push(`#BSUB -gpu "num=${plan.gpusPerNode}:gmodel=${plan.gpuType}"`)
    if (array > 0) lines.push(`#BSUB -J "job[1-${array}]${plan.arrayMode === 'serial' ? '%1' : ''}"`)
  } else if (scheduler === 'htcondor') {
    lines.push('request_cpus = ' + plan.cpusPerNode)
    lines.push('request_memory = ' + plan.ramMb)
    if (gpu) lines.push('request_gpus = ' + plan.gpusPerNode)
    lines.push('queue ' + (array > 0 ? array : 1))
  }
  return lines
}

/** Scheduler notes that go with the directives. */
export function directiveNotes(catalog, plan) {
  const scheduler = catalog?.scheduler
  const notes = []
  if (plan.arrayMode === 'serial' && plan.arraySize > 0) {
    const gap = formatDuration(plan.arrayGapSeconds)
    if (scheduler === 'slurm' || scheduler === 'lsf') {
      notes.push(
        `Serial array: the %1 concurrency suffix keeps one task running; make each task sleep ${gap} before it exits so consecutive starts are at least ${gap} apart.`,
      )
    } else if (scheduler === 'sge') {
      notes.push(
        `Serial array: -tc 1 keeps one task running; make each task sleep ${gap} before it exits so consecutive starts are at least ${gap} apart.`,
      )
    } else if (scheduler === 'pbs') {
      notes.push(
        `PBS arrays have no concurrency cap: serialize the tasks yourself (an afterok dependency chain or a launcher with a lock) and keep ${gap} between task starts; -J only numbers the tasks.`,
      )
    } else if (scheduler === 'htcondor') {
      notes.push(
        `HTCondor \`queue ${plan.arraySize}\` starts all jobs: for a serial array use a DAG with maxjobs 1, or submit one job at a time, and keep ${gap} between task starts.`,
      )
    }
  }
  if (scheduler === 'slurm') {
    notes.push(
      `--cpus-per-task=${plan.cpusPerNode} gives one task all CPUs on its node; for an MPI job use --ntasks-per-node=${plan.cpusPerNode} with --cpus-per-task=1 instead.`,
    )
  }
  if (scheduler === 'pbs') {
    if (plan.queues.length > 1) {
      notes.push(
        `PBS accepts one queue per job: submit the same script once for each selected queue (${plan.queues.join(', ')}).`,
      )
    }
    notes.push(
      'On Torque/node-based PBS use `#PBS -l nodes=' + plan.nodes + ':ppn=' + plan.cpusPerNode + '` (plus `gpus=' + plan.gpusPerNode + '` when GPUs are requested) instead of the `select=` chunk.',
    )
    if (plan.arrayMode !== 'none') {
      notes.push('Torque uses `#PBS -t 1-N` for job arrays and may not support the `-J` syntax used here.')
    }
  }
  if (scheduler === 'sge') {
    notes.push('SGE `h_vmem` is enforced per slot on most clusters; confirm whether it must be multiplied by the slot count.')
    if (plan.nodes > 1) {
      notes.push('SGE `smp` is a per-host environment; use the cluster\'s MPI parallel environment for a multi-node job.')
    }
  }
  if (scheduler === 'lsf') {
    if (plan.queues.length > 1) {
      notes.push(
        `LSF accepts one queue per job: submit the same script once for each selected queue (${plan.queues.join(', ')}).`,
      )
    }
    notes.push('LSF `-W` is HH:MM (hours and minutes), not days.')
  }
  if (scheduler === 'htcondor') {
    notes.push('HTCondor has no queue/partition selection; this is a submit-file fragment, not a scheduler directive block.')
  }
  if (plan.gpusPerNode > 0 && typeof plan.gpuType === 'string' && plan.gpuType.length > 0) {
    notes.push(`Confirm the GPU resource name (${plan.gpuType}) this cluster expects: GRES names, PBS ngpus/gpu_model, SGE -l gpu or LSF -gpu differ between sites.`)
  }
  notes.push('Directive spelling varies by scheduler version; check `sbatch --help`, `qsub -?` or `bqueues -l` on the target before submitting.')
  return notes
}

/** Known queue limits and target capacity as English lines. */
export function limitsSummary(catalog, plan) {
  const lines = []
  const queues = new Map((catalog?.queues ?? []).map((queue) => [queue.name, queue]))
  for (const name of plan.queues) {
    const queue = queues.get(name)
    if (queue === undefined) continue
    const parts = []
    if (queue.maxWalltimeSeconds > 0) parts.push(`walltime ≤ ${formatWalltime(queue.maxWalltimeSeconds)}`)
    if (queue.maxNodes > 0) parts.push(`nodes ≤ ${queue.maxNodes}`)
    if (queue.maxCpusPerNode > 0) parts.push(`CPUs/node ≤ ${queue.maxCpusPerNode}`)
    if (queue.maxCpus > 0) parts.push(`CPUs/job ≤ ${queue.maxCpus}`)
    if (queue.maxMemMb > 0) parts.push(`RAM/job ≤ ${formatMemoryMb(queue.maxMemMb)}`)
    if (queue.maxMemMbPerNode > 0) parts.push(`RAM/node ≤ ${formatMemoryMb(queue.maxMemMbPerNode)}`)
    if (queue.maxGpusPerNode > 0) parts.push(`GPUs/node ≤ ${queue.maxGpusPerNode}`)
    if (queue.maxArraySize > 0) parts.push(`array ≤ ${queue.maxArraySize}`)
    lines.push(`Queue ${name}: ${parts.length > 0 ? parts.join(', ') : 'limits not reported'}`)
  }
  const cluster = catalog?.cluster ?? {}
  const capacity = []
  if (cluster.nodes > 0) capacity.push(`${cluster.nodes} nodes`)
  if (cluster.cpus > 0) capacity.push(`${cluster.cpus} CPUs`)
  if (cluster.memMb > 0) capacity.push(`${formatMemoryMb(cluster.memMb)} RAM`)
  const gpus = (catalog?.gpus ?? []).map((gpu) => `${gpu.type} × ${gpu.count}`)
  if (gpus.length > 0) capacity.push(`GPUs: ${gpus.join(', ')}`)
  if (capacity.length > 0) lines.push(`Target capacity: ${capacity.join(', ')}.`)
  const limits = effectiveLimits(catalog, plan.queues)
  if (limits.maxWalltimeSeconds > 0 && limits.maxWalltimeSource.length > 0) {
    lines.push(`The tightest walltime limit comes from queue ${limits.maxWalltimeSource}.`)
  }
  return lines
}

/** Everything the Agent needs to write and submit the job. */
export function planContextText(catalog, plan, targetLabel) {
  const lines = [
    `The user configured queue submission for this conversation on ${targetLabel}.`,
    `Scheduler: ${schedulerLabel(catalog)}${catalog?.version ? ` (${catalog.version})` : ''}${catalog?.host ? ` on ${catalog.host}` : ''}.`,
    `Selected queues: ${plan.queues.join(', ') || '(none)'}.`,
    '**Mandatory:** 所有并行任务必须以队列任务形式提交，禁止在登陆节点运行并行任务。 (Submit every parallel task as a queue job; never run parallel tasks on login nodes.)',
  ]
  const resources = planResourceText(plan)
  if (resources.length > 0) lines.push(`Resources: ${resources}.`)
  if (plan.walltimeSeconds > 0) {
    lines.push(`Walltime: ${formatWalltime(plan.walltimeSeconds)} (DD-HH-MM-SS).`)
  }
  const array = planArrayText(plan)
  if (array.length > 0) lines.push(`Array job: ${array}.`)
  const directives = directivesFor(catalog, plan)
  if (directives.length > 0) {
    lines.push('', 'Suggested directives:', '```', ...directives, '```')
  }
  lines.push('', ...limitsSummary(catalog, plan))
  const notes = directiveNotes(catalog, plan)
  if (notes.length > 0) lines.push('', ...notes.map((note) => `- ${note}`))
  lines.push(
    '',
    'Keep these settings unless the user asks to change them. You still create and submit the job with your normal tools on the target; never submit, cancel or modify jobs without the user\'s explicit request.',
  )
  return lines.join('\n')
}

/** A compact catalog description for `/queue`, the tool and the prompt. */
export function catalogSummaryText(catalog, targetLabel) {
  if (catalog === undefined || catalog === null) return `Target: ${targetLabel}. Queue information has not been read yet.`
  if (catalog.scheduler === 'none') {
    return catalog.error
      ? `Target: ${targetLabel}. Queue detection failed: ${catalog.error} Re-run \`queue_info\` with refresh=true, or \`/queue refresh\`, after checking the target.`
      : `Target: ${targetLabel}. No supported queue system was detected. Re-run \`queue_info\` with refresh=true, or \`/queue refresh\`, after switching targets or installing a scheduler.`
  }
  const lines = [
    `Target: ${targetLabel}.`,
    `Detected: ${schedulerLabel(catalog)}${catalog.version ? ` ${catalog.version}` : ''}${catalog.flavor ? ` (${catalog.flavor})` : ''}${catalog.host ? ` on ${catalog.host}` : ''}.`,
  ]
  for (const queue of catalog.queues ?? []) {
    const states = queue.nodesTotal > 0
      ? `${queue.nodesTotal} node(s) — ${queue.nodesIdle} idle, ${queue.nodesMixed} mixed, ${queue.nodesAlloc} allocated, ${queue.nodesDown} down, ${queue.nodesOther} other`
      : 'node counts not reported'
    const limits = []
    if (queue.maxWalltimeSeconds > 0) limits.push(`walltime ≤ ${formatWalltime(queue.maxWalltimeSeconds)}`)
    if (queue.maxNodes > 0) limits.push(`nodes ≤ ${queue.maxNodes}`)
    if (queue.maxCpusPerNode > 0) limits.push(`CPUs/node ≤ ${queue.maxCpusPerNode}`)
    if (queue.maxCpus > 0) limits.push(`CPUs/job ≤ ${queue.maxCpus}`)
    if (queue.maxMemMbPerNode > 0) limits.push(`RAM/node ≤ ${formatMemoryMb(queue.maxMemMbPerNode)}`)
    if (queue.maxMemMb > 0) limits.push(`RAM/job ≤ ${formatMemoryMb(queue.maxMemMb)}`)
    if (queue.maxGpusPerNode > 0) limits.push(`GPUs/node ≤ ${queue.maxGpusPerNode}`)
    const stateLabel = queue.state === 'up' ? 'up' : queue.state === 'down' ? 'down' : 'unknown state'
    lines.push(
      `- ${queue.name} (${stateLabel}): ${states}${queue.cpusTotal > 0 ? `, ${queue.cpusTotal} CPUs` : ''}${limits.length > 0 ? `; limits: ${limits.join(', ')}` : ''}.`,
    )
  }
  const gpus = (catalog.gpus ?? []).map((gpu) => `${gpu.type} × ${gpu.count} (up to ${gpu.maxPerNode}/node)`)
  if (gpus.length > 0) lines.push(`GPUs: ${gpus.join(', ')}.`)
  if (catalog.error) lines.push(`Probe note: ${catalog.error}`)
  if (Array.isArray(catalog.warnings) && catalog.warnings.length > 0) {
    lines.push(`Probe note: ${catalog.warnings.join(' ')}`)
  }
  return lines.join('\n')
}
