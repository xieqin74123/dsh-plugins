/**
 * Batch queue system probe and its output parser.
 *
 * The same POSIX `sh` fragment runs on localhost and on an SSH host. It detects
 * the scheduler with `command -v` (Slurm, PBS Pro/OpenPBS/Torque, SGE, LSF, or
 * HTCondor), then queries its queues, node states, limits, and GPUs. Queries are
 * bounded by `timeout`, records live between two markers, and the parser turns
 * the text into one JSON-safe catalog without ever throwing.
 *
 * @module @local/dsh-queue-plan/lib/probe
 */

const BEGIN_MARKER = '__DSH_QUEUE_BEGIN__'
const END_MARKER = '__DSH_QUEUE_END__'
const SYSTEM_KEYS = new Set(['slurm', 'pbs', 'sge', 'lsf', 'htcondor', 'none'])
const SYSTEM_LABELS = {
  slurm: 'Slurm', pbs: 'PBS', sge: 'SGE', lsf: 'LSF', htcondor: 'HTCondor', none: 'No queue system',
}
const PBS_NOTE = 'PBS queues have no partition ownership; the node pool is shared.'
const SGE_NOTE = 'Resource limits are unknown; qstat reports shared slots.'
const CONDOR_NOTE = 'HTCondor has no partition concept; jobs are described in a submit file.'
/** Memory suffixes in kibibytes, so `toMb` normalizes every scheduler. */
const MEMORY_KB = {
  '': 1, k: 1, kb: 1, m: 1024, mb: 1024, g: 1024 ** 2, gb: 1024 ** 2, t: 1024 ** 3, tb: 1024 ** 3,
}
/** Defaults shared by every queue, so all catalog fields are always present. */
const QUEUE_ZEROS = {
  maxWalltimeSeconds: 0, maxNodes: 0, maxCpus: 0, maxMemMb: 0, maxCpusPerNode: 0, maxMemMbPerNode: 0, maxGpusPerNode: 0,
  maxArraySize: 0, nodesTotal: 0, nodesIdle: 0, nodesMixed: 0, nodesAlloc: 0, nodesDown: 0, nodesOther: 0,
  cpusTotal: 0, memMbTotal: 0,
}

// ── probe script ─────────────────────────────────────────────────────────────

/**
 * Build the queue probe script. It is POSIX `sh`, run through the target's login
 * shell, so it avoids bashisms and `set -e`. `@@SYS` names the detected system
 * and host; each `@@CMD` section carries one query's combined output and status.
 *
 * @returns {string}
 */
export function buildQueueProbeScript() {
  return `set +e
export LC_ALL=C
printf '${BEGIN_MARKER}\\n'

# Login shells can print banners, so records live between the markers only.
have() { command -v "$1" >/dev/null 2>&1; }

host_name=$(uname -n 2>/dev/null)
if [ -z "$host_name" ]; then host_name=$(hostname 2>/dev/null); fi

# PBS lists nodes with pbsnodes (PBS Pro / OpenPBS) or qnodes (Torque).
pbs_nodes_cmd=
if have pbsnodes; then pbs_nodes_cmd=pbsnodes
elif have qnodes; then pbs_nodes_cmd=qnodes
fi

# Precedence when several systems are installed: the first complete set wins.
sys=none
if have sinfo && have scontrol; then
  sys=slurm
elif have qsub && have qstat && [ -n "$pbs_nodes_cmd" ]; then
  sys=pbs
elif have qconf && have qstat; then
  sys=sge
elif have bqueues && have bsub; then
  sys=lsf
elif have condor_submit && have condor_status; then
  sys=htcondor
fi

printf '@@SYS\\t%s\\t%s\\n' "$sys" "$host_name"

# One query, bounded by an eight second timeout. Output is printed verbatim
# because tabs and blank lines are meaningful.
section() {
  section_name=$1
  shift
  if command -v timeout >/dev/null 2>&1; then
    out=$(timeout 8 "$@" 2>&1); rc=$?
  else
    out=$("$@" 2>&1); rc=$?
  fi
  printf '@@CMD\\t%s\\t%s\\n' "$section_name" "$rc"
  printf '%s\\n' "$out"
  printf '@@END\\n'
}

case "$sys" in
  slurm)
    section slurm.version sinfo -V
    section slurm.partitions scontrol show partition -o
    section slurm.nodes sinfo -N -h -o "%P|%N|%T|%C|%m|%e|%G"
    section slurm.info sinfo -h -o "%P|%a|%l|%D|%t|%c|%m|%G"
    ;;
  pbs)
    section pbs.version qstat --version
    section pbs.queues qstat -Qf
    section pbs.nodes "$pbs_nodes_cmd" -a
    section pbs.server qstat -B
    ;;
  sge)
    section sge.version qstat -help
    section sge.queues qstat -g c
    section sge.nodes qhost
    ;;
  lsf)
    section lsf.version lsid
    section lsf.queues bqueues -w
    section lsf.hosts bhosts -w
    ;;
  htcondor)
    section condor.version condor_version
    section condor.status condor_status -total
    ;;
esac

printf '${END_MARKER}\\n'
`
}

// ── small helpers ────────────────────────────────────────────────────────────

const linesOf = (body) => String(body ?? '').split(/\r?\n/)

/** One non-negative finite integer, or 0 when the text is not a number. */
function toInt(value, max = Number.MAX_SAFE_INTEGER) {
  const text = String(value ?? '').trim()
  if (!/^-?\d+(?:\.\d+)?$/.test(text)) return 0
  const parsed = Math.floor(Number(text))
  return !Number.isFinite(parsed) || parsed < 0 ? 0 : Math.min(parsed, max)
}

/** Memory in megabytes; plain numbers are kilobytes (PBS style). */
function toMb(value) {
  const text = String(value ?? '').trim().toLowerCase()
  if (text === '' || /^(unlimited|n\/a|-|unknown)$/.test(text)) return 0
  const match = /^([0-9]+(?:\.[0-9]+)?)\s*([a-z]*)$/.exec(text)
  const unit = match === null ? undefined : MEMORY_KB[match[2] ?? '']
  return unit === undefined ? 0 : Math.round((Number(match[1]) * unit) / 1024)
}

/** Seconds from `UNLIMITED`, plain seconds, `D-HH:MM:SS` or `HH:MM:SS`. */
function toSeconds(value) {
  const text = String(value ?? '').trim()
  if (text === '' || /^(unlimited|infinite|n\/a|-)$/i.test(text)) return 0
  if (/^\d+$/.test(text)) return Math.min(Number(text), Number.MAX_SAFE_INTEGER)
  let match = /^(\d+)-(\d+):(\d+):(\d+)$/.exec(text)
  if (match !== null) return Number(match[1]) * 86400 + Number(match[2]) * 3600 + Number(match[3]) * 60 + Number(match[4])
  match = /^(\d+):(\d+):(\d+)$/.exec(text)
  return match === null ? 0 : Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])
}

/** `True`/`true`/`1`/`yes`/`on` mean true; everything else is false. */
function toBool(value) {
  return ['true', '1', 'yes', 'y', 'on'].includes(String(value ?? '').trim().toLowerCase())
}

/** Stable case-insensitive text order, used for every returned array. */
function compareText(left, right) {
  const a = String(left ?? '').toLowerCase()
  const b = String(right ?? '').toLowerCase()
  if (a !== b) return a < b ? -1 : 1
  const x = String(left ?? '')
  const y = String(right ?? '')
  return x === y ? 0 : x < y ? -1 : 1
}

const sortByName = (list) => list.sort((left, right) => compareText(left.name, right.name))
const sortByType = (list) => list.sort((left, right) => compareText(left.type, right.type))
const sumBy = (list, key) => list.reduce((total, item) => total + item[key], 0)

function positiveOption(value, fallback) {
  const parsed = Number(value)
  return !Number.isFinite(parsed) || parsed <= 0 ? fallback : Math.floor(parsed)
}

function addWarning(warnings, message) {
  const text = String(message ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)
  if (text !== '') warnings.push(text)
}

/** Trim, deduplicate and cap the collected warnings. */
function finalizeWarnings(warnings, maxWarnings) {
  const unique = []
  for (const warning of warnings) {
    const text = String(warning).replace(/\s+/g, ' ').trim().slice(0, 300)
    if (text === '' || unique.includes(text)) continue
    unique.push(text)
    if (unique.length >= maxWarnings) break
  }
  return unique
}

const emptyCluster = () => ({ nodes: 0, cpus: 0, memMb: 0, maxCpusPerNode: 0, maxMemMbPerNode: 0 })

const emptyCatalog = () => ({
  scheduler: 'none', label: SYSTEM_LABELS.none, version: '', flavor: '', host: '',
  queues: [], pool: [], poolTruncated: false, gpus: [], cluster: emptyCluster(), warnings: [], error: null,
})

const makeQueue = (name) => ({ name, state: 'unknown', ...QUEUE_ZEROS, nodes: [], nodesTruncated: false, note: '' })

const makeNode = (name) => ({
  name, state: 'other', cpusUsed: 0, cpusTotal: 0, memUsedMb: 0, memTotalMb: 0, gpus: [],
})

const NODE_STATE_KEY = { idle: 'nodesIdle', mixed: 'nodesMixed', alloc: 'nodesAlloc', down: 'nodesDown' }

/** Count node states so the five buckets always add up to nodesTotal. */
function nodeCounts(samples) {
  const counts = { nodesTotal: samples.length, nodesIdle: 0, nodesMixed: 0, nodesAlloc: 0, nodesDown: 0, nodesOther: 0 }
  for (const sample of samples) counts[NODE_STATE_KEY[sample.state] ?? 'nodesOther'] += 1
  return counts
}

/** Cluster totals over already-unique node samples. */
function clusterFromSamples(samples) {
  const cluster = emptyCluster()
  cluster.nodes = samples.length
  for (const sample of samples) {
    cluster.cpus += sample.cpusTotal
    cluster.memMb += sample.memTotalMb
    cluster.maxCpusPerNode = Math.max(cluster.maxCpusPerNode, sample.cpusTotal)
    cluster.maxMemMbPerNode = Math.max(cluster.maxMemMbPerNode, sample.memTotalMb)
  }
  return cluster
}

/** Cluster-wide GPU totals, with the largest per-node count of each type. */
function mergeGpus(samples) {
  const types = new Map()
  for (const sample of samples) {
    for (const gpu of sample.gpus) {
      const entry = types.get(gpu.type) ?? { type: gpu.type, count: 0, maxPerNode: 0 }
      entry.count += gpu.count
      entry.maxPerNode = Math.max(entry.maxPerNode, gpu.count)
      types.set(gpu.type, entry)
    }
  }
  return sortByType([...types.values()])
}

/** Honor the maxNodes safety cap; `overflow` records that rows were dropped. */
function capSamples(samples, maxNodes) {
  return samples.length <= maxNodes
    ? { samples, overflow: false }
    : { samples: samples.slice(0, maxNodes), overflow: true }
}

/** Cap one returned node list at nodeLimit and flag any truncation. */
function pageSamples(samples, nodeLimit, overflow) {
  return { nodes: samples.slice(0, nodeLimit), truncated: overflow || samples.length > nodeLimit }
}

/** Pool metrics shared by PBS, SGE and LSF (their nodes are not per-queue). */
function summarizePool(samples, limits) {
  const capped = capSamples(samples, limits.maxNodes)
  const all = sortByName(capped.samples)
  const page = pageSamples(all, limits.nodeLimit, capped.overflow)
  return {
    pool: page.nodes, poolTruncated: page.truncated, counts: nodeCounts(all),
    cpusTotal: sumBy(all, 'cpusTotal'), memMbTotal: sumBy(all, 'memTotalMb'),
    cluster: clusterFromSamples(all), gpus: mergeGpus(all),
  }
}

/** Give every queue the shared pool's stats, and optionally its node maxima. */
function applySharedPool(queues, summary, fillLimits = false) {
  for (const queue of queues) {
    Object.assign(queue, summary.counts)
    queue.cpusTotal = summary.cpusTotal
    queue.memMbTotal = summary.memMbTotal
    if (fillLimits && queue.maxCpusPerNode === 0) queue.maxCpusPerNode = summary.cluster.maxCpusPerNode
    if (fillLimits && queue.maxMemMbPerNode === 0) queue.maxMemMbPerNode = summary.cluster.maxMemMbPerNode
  }
}

/**
 * Parse blocks that start with an unindented header line and continue with
 * indented `key = value` attributes (PBS queues and PBS nodes).
 */
function parseIndentedBlocks(body, header) {
  const entries = []
  let current = null
  for (const line of linesOf(body)) {
    if (line.trim() === '') continue
    if (!/^\s/.test(line)) {
      if (current !== null) entries.push(current)
      current = { name: header(line.trim()), fields: {} }
      if (current.name === '') current = null
      continue
    }
    if (current === null) continue
    const match = /^([A-Za-z0-9_.-]+)\s*=\s*(.*)$/.exec(line.trim())
    if (match !== null) current.fields[match[1].toLowerCase()] = match[2].trim()
  }
  if (current !== null) entries.push(current)
  return entries
}

/** Split a header row and its whitespace-separated data rows. */
function tableRows(body, patterns) {
  const lines = linesOf(body).filter((line) => line.trim() !== '')
  const headerIndex = lines.findIndex((line) => patterns.some((pattern) => pattern.test(line.trim())))
  return {
    header: headerIndex >= 0 ? lines[headerIndex].trim().split(/\s+/) : [],
    rows: lines.slice(headerIndex + 1)
      .map((line) => line.trim().split(/\s+/))
      .filter((tokens) => tokens.length >= 2 && !/^[-=]+$/.test(tokens[0])),
  }
}

function columnIndex(header, names, fallback) {
  for (const name of names) {
    const index = header.findIndex((token) => token.toUpperCase() === name)
    if (index >= 0) return index
  }
  return fallback
}

// ── probe text framing ───────────────────────────────────────────────────────

/** Read only the text between the markers, or all of it when @@SYS is present. */
function extractProbeLines(stdout) {
  const lines = linesOf(stdout)
  const begin = lines.indexOf(BEGIN_MARKER)
  const end = lines.indexOf(END_MARKER)
  const sawBegin = begin >= 0
  const sawEnd = end >= 0
  if (sawBegin) {
    const stop = sawEnd && end > begin ? end : lines.length
    return { lines: lines.slice(begin + 1, stop), sawBegin, sawEnd, truncated: !sawEnd || end <= begin, missing: false }
  }
  if (lines.some((line) => line.startsWith('@@SYS'))) {
    return { lines: sawEnd ? lines.slice(0, end) : lines, sawBegin, sawEnd, truncated: !sawEnd, missing: false }
  }
  return { lines: [], sawBegin, sawEnd, truncated: true, missing: true }
}

function findSystemLine(lines) {
  for (const line of lines) {
    if (line !== '@@SYS' && !line.startsWith('@@SYS\t')) continue
    const parts = line.split('\t')
    return {
      key: String(parts[1] ?? '').trim().toLowerCase(),
      host: String(parts[2] ?? '').trim().slice(0, 255),
    }
  }
  return null
}

/** Split the framed records into `@@CMD` sections keyed by name. */
function parseProbeSections(lines) {
  const sections = new Map()
  let current = null
  for (const line of lines) {
    if (line.startsWith('@@CMD\t')) {
      const parts = line.split('\t')
      current = null
      if (String(parts[1] ?? '').trim() === '' || sections.has(String(parts[1]).trim())) continue
      current = { name: String(parts[1]).trim(), exit: toInt(parts[2]), body: [] }
      sections.set(current.name, current)
      continue
    }
    if (line === '@@END') current = null
    else if (current !== null) current.body.push(line)
  }
  return sections
}

function sectionBody(sections, name) {
  const section = sections.get(name)
  return section === undefined ? '' : section.body.join('\n')
}

/** First non-empty line, trimmed and capped: the scheduler's version string. */
function sectionVersion(sections, name) {
  for (const line of linesOf(sectionBody(sections, name))) {
    const text = line.trim()
    if (text !== '') return text.slice(0, 120)
  }
  return ''
}

/** `Slurm`, `PBS`, or a composite such as `Slurm (PBS)` when both are present. */
function systemLabel(scheduler, sections) {
  const has = (names) => names.some((name) => sections.has(name))
  if (scheduler === 'slurm' && has(['pbs.version', 'pbs.queues', 'pbs.nodes'])) return 'Slurm (PBS)'
  if (scheduler === 'pbs' && has(['slurm.version', 'slurm.partitions', 'slurm.nodes'])) return 'PBS (Slurm)'
  return SYSTEM_LABELS[scheduler]
}

// ── Slurm ────────────────────────────────────────────────────────────────────

/** Partition state from `State=` or `%a`: only up/down matter for jobs. */
function slurmPartitionState(raw) {
  const state = String(raw ?? '').trim().toLowerCase().replace(/[*~!]+$/, '')
  if (state.startsWith('up')) return 'up'
  if (state.startsWith('down') || state === 'inactive') return 'down'
  return 'unknown'
}

/** Node state bucket from `%T` (idle, mix, alloc, down, drain, ...). */
function slurmNodeState(raw) {
  const state = String(raw ?? '').trim().toLowerCase().replace(/[*~!]+$/, '')
  if (state === 'idle') return 'idle'
  if (state === 'mix' || state === 'mixed') return 'mixed'
  if (/^(alloc|comp)/.test(state)) return 'alloc'
  if (/^(down|drain|drng|fail|maint|unknown|future|planned|power|reboot)/.test(state)) return 'down'
  return 'other'
}

/** Parse `%G` GRES into GPU totals: `gpu:a100:4` and `gpu:4`. */
function parseGres(raw) {
  const text = String(raw ?? '').trim()
  if (text === '' || /^\(null\)$/i.test(text)) return []
  const totals = new Map()
  for (const part of text.split(',')) {
    const token = part.trim().replace(/\([^)]*\)/g, '').trim()
    if (token === '') continue
    const fields = token.split(':')
    if (fields[0].toLowerCase() !== 'gpu') continue
    let type = 'gpu'
    let count = 0
    if (fields.length === 1) count = 1
    else if (fields.length === 2 && /^\d+$/.test(fields[1])) count = toInt(fields[1])
    else if (/^\d+$/.test(fields[fields.length - 1])) {
      count = toInt(fields[fields.length - 1])
      type = fields.slice(1, -1).join(':').toLowerCase() || 'gpu'
    }
    if (count <= 0) continue
    const entry = totals.get(type) ?? { type, count: 0, maxPerNode: 0 }
    entry.count += count
    entry.maxPerNode = entry.count
    totals.set(type, entry)
  }
  return sortByType([...totals.values()])
}

function slurmDraft(partitions, name) {
  let draft = partitions.get(name)
  if (draft === undefined) {
    draft = {
      queue: makeQueue(name), samples: [], sampleNames: new Set(), infoNodeCount: 0, infoCpus: 0, infoMemMb: 0,
      hasState: false, hasWalltime: false, hasMaxCpusPerNode: false, hasMaxMemMbPerNode: false,
    }
    draft.queue.maxArraySize = 1001
    partitions.set(name, draft)
  }
  return draft
}

/** `scontrol show partition -o`: space-separated Key=Value tokens. */
function applySlurmPartitions(body, partitions) {
  for (const line of linesOf(body)) {
    const trimmed = line.trim()
    if (trimmed === '') continue
    const record = {}
    for (const token of trimmed.split(/\s+/)) {
      const equals = token.indexOf('=')
      if (equals > 0) record[token.slice(0, equals).toLowerCase()] = token.slice(equals + 1)
    }
    const name = String(record.partitionname ?? '').trim()
    if (name === '') continue
    const draft = slurmDraft(partitions, name)
    if (record.state !== undefined) {
      draft.queue.state = slurmPartitionState(record.state)
      draft.hasState = true
    }
    if (record.maxtime !== undefined) {
      draft.queue.maxWalltimeSeconds = toSeconds(record.maxtime)
      draft.hasWalltime = true
    }
    if (record.maxnodes !== undefined) draft.queue.maxNodes = toInt(record.maxnodes)
    if (record.maxcpus !== undefined) draft.queue.maxCpus = toInt(record.maxcpus)
    if (record.maxcpuspernode !== undefined) {
      draft.queue.maxCpusPerNode = toInt(record.maxcpuspernode)
      draft.hasMaxCpusPerNode = true
    }
    if (record.maxmempernode !== undefined) {
      draft.queue.maxMemMbPerNode = toMb(record.maxmempernode)
      draft.hasMaxMemMbPerNode = true
    }
    if (record.maxgpuspernode !== undefined) draft.queue.maxGpusPerNode = toInt(record.maxgpuspernode)
  }
}

/** `sinfo -h -o "%P|%a|%l|%D|%t|%c|%m|%G"`: limits and missing partitions. */
const SLURM_NAME = /^[A-Za-z0-9_.-]{1,128}$/

function applySlurmInfo(body, partitions) {
  for (const line of linesOf(body)) {
    const fields = line.split('|')
    const name = String(fields[0] ?? '').trim().replace(/\*+$/, '')
    // `sinfo` may print error text without any pipes; never turn that into a
    // partition name.
    if (name === '' || fields.length < 4 || !SLURM_NAME.test(name)) continue
    const draft = slurmDraft(partitions, name)
    if (!draft.hasState) {
      const state = slurmPartitionState(fields[1])
      if (state !== 'unknown') draft.queue.state = state
    }
    if (!draft.hasWalltime) draft.queue.maxWalltimeSeconds = toSeconds(fields[2])
    draft.infoNodeCount = toInt(fields[3]) || draft.infoNodeCount
    draft.infoCpus = toInt(fields[5]) || draft.infoCpus
    draft.infoMemMb = toInt(fields[6]) || draft.infoMemMb
    if (!draft.hasMaxCpusPerNode) draft.queue.maxCpusPerNode = toInt(fields[5])
    if (!draft.hasMaxMemMbPerNode) draft.queue.maxMemMbPerNode = toInt(fields[6])
  }
}

/** `sinfo -N -h -o "%P|%N|%T|%C|%m|%e|%G"`: one node in one partition. */
function applySlurmNodes(body, partitions) {
  for (const line of linesOf(body)) {
    const fields = line.split('|')
    const partition = String(fields[0] ?? '').trim().replace(/\*+$/, '')
    const name = String(fields[1] ?? '').trim()
    if (fields.length < 4 || !SLURM_NAME.test(partition) || !SLURM_NAME.test(name)) continue
    const draft = slurmDraft(partitions, partition)
    if (draft.sampleNames.has(name)) continue
    draft.sampleNames.add(name)
    const sample = makeNode(name)
    sample.state = slurmNodeState(fields[2])
    const cpuParts = String(fields[3] ?? '').split('/')
    sample.cpusUsed = toInt(cpuParts[0])
    sample.cpusTotal = toInt(cpuParts[3]) || toInt(cpuParts[0]) + toInt(cpuParts[1]) + toInt(cpuParts[2])
    sample.memTotalMb = toInt(fields[4])
    const freeText = String(fields[5] ?? '').trim()
    sample.memUsedMb = /^\d+$/.test(freeText) ? Math.max(0, sample.memTotalMb - toInt(freeText)) : 0
    sample.gpus = parseGres(fields[6])
    draft.samples.push(sample)
  }
}

function finalizeSlurmQueue(draft, limits) {
  const capped = capSamples(draft.samples, limits.maxNodes)
  const samples = sortByName(capped.samples)
  const queue = draft.queue
  const counts = samples.length > 0
    ? nodeCounts(samples)
    : draft.infoNodeCount > 0
      ? { nodesTotal: draft.infoNodeCount, nodesIdle: 0, nodesMixed: 0, nodesAlloc: 0, nodesDown: 0, nodesOther: draft.infoNodeCount }
      : nodeCounts([])
  Object.assign(queue, counts)
  queue.cpusTotal = samples.length > 0 ? sumBy(samples, 'cpusTotal') : draft.infoCpus * draft.infoNodeCount
  queue.memMbTotal = samples.length > 0 ? sumBy(samples, 'memTotalMb') : draft.infoMemMb * draft.infoNodeCount
  const page = pageSamples(samples, limits.nodeLimit, capped.overflow)
  queue.nodes = page.nodes
  queue.nodesTruncated = page.truncated
  return queue
}

function parseSlurm(sections, limits) {
  const partitions = new Map()
  applySlurmPartitions(sectionBody(sections, 'slurm.partitions'), partitions)
  applySlurmInfo(sectionBody(sections, 'slurm.info'), partitions)
  applySlurmNodes(sectionBody(sections, 'slurm.nodes'), partitions)
  const queues = []
  const unique = new Map()
  for (const draft of partitions.values()) {
    queues.push(finalizeSlurmQueue(draft, limits))
    for (const sample of draft.samples) {
      if (unique.size >= limits.maxNodes) break
      if (!unique.has(sample.name)) unique.set(sample.name, sample)
    }
  }
  const uniqueSamples = sortByName([...unique.values()])
  return {
    version: sectionVersion(sections, 'slurm.version'), flavor: '', queues: sortByName(queues),
    pool: [], poolTruncated: false, gpus: mergeGpus(uniqueSamples), cluster: clusterFromSamples(uniqueSamples),
  }
}

// ── PBS ──────────────────────────────────────────────────────────────────────

const parsePbsQueues = (body) => parseIndentedBlocks(body, (line) => {
  const match = /^Queue\s*:\s*(.+)$/i.exec(line)
  return match === null ? '' : match[1].trim()
})

const parsePbsNodes = (body) => parseIndentedBlocks(body, (line) => line)

function pbsNodeState(raw) {
  const state = String(raw ?? '').trim().toLowerCase()
  if (state === 'free') return 'idle'
  if (state === 'job-sharing' || state === 'mixed') return 'mixed'
  if (state === 'job-exclusive' || state === 'busy' || state === 'allocated') return 'alloc'
  if (state === 'offline' || state === 'down' || state === 'stale') return 'down'
  return 'other'
}

function pbsNodeGpus(fields) {
  let count = toInt(fields['resources_available.ngpus'])
  if (count === 0) count = toInt(fields.gpus)
  if (count === 0) {
    const ids = String(fields.gpu_id ?? fields.gpu_ids ?? '').trim()
    if (ids !== '') count = ids.split(/[;,]/).filter((part) => part.trim() !== '').length
  }
  if (count <= 0) return []
  const type = String(
    fields['resources_available.gpu_model'] ?? fields['resources_available.gpu_type']
      ?? fields['resources_available.gpu'] ?? 'gpu',
  ).trim().toLowerCase()
  return [{ type: type === '' ? 'gpu' : type, count, maxPerNode: count }]
}

function buildPbsNode(entry) {
  const fields = entry.fields
  const node = makeNode(entry.name)
  node.state = pbsNodeState(fields.state)
  node.cpusTotal = toInt(fields['resources_available.ncpus']) || toInt(fields.pcpus) || toInt(fields.np)
  node.cpusUsed = toInt(fields['resources_assigned.ncpus'])
  node.memTotalMb = toMb(fields['resources_available.mem'])
  node.gpus = pbsNodeGpus(fields)
  return node
}

function buildPbsQueue(entry) {
  const fields = entry.fields
  const queue = makeQueue(entry.name)
  const enabled = Object.hasOwn(fields, 'enabled') ? toBool(fields.enabled) : null
  const started = Object.hasOwn(fields, 'started') ? toBool(fields.started) : null
  if (enabled === false || started === false) queue.state = 'down'
  else if (enabled === true || started === true) queue.state = 'up'
  queue.maxCpus = toInt(fields['resources_max.ncpus'])
  // PBS resources_max.mem is a per-job cap; node capacity comes from the pool.
  queue.maxMemMb = toMb(fields['resources_max.mem'])
  queue.maxWalltimeSeconds = toSeconds(fields['resources_max.walltime'])
  const maxNodes = String(fields['resources_max.nodes'] ?? '').trim()
  const maxNodeCount = String(fields['resources_max.nodect'] ?? '').trim()
  queue.maxNodes = /^\d+$/.test(maxNodes) ? toInt(maxNodes) : /^\d+$/.test(maxNodeCount) ? toInt(maxNodeCount) : 0
  queue.maxArraySize = 20000
  queue.note = PBS_NOTE
  return queue
}

function parsePbs(sections, limits) {
  const flavorText = `${sectionBody(sections, 'pbs.version')}\n${sectionBody(sections, 'pbs.server')}`
  const flavor = /pbs\s*pro/i.test(flavorText) ? 'pbspro' : /torque/i.test(flavorText) ? 'torque' : 'openpbs'
  const nodes = []
  const seen = new Set()
  for (const entry of parsePbsNodes(sectionBody(sections, 'pbs.nodes'))) {
    if (seen.has(entry.name)) continue
    seen.add(entry.name)
    nodes.push(buildPbsNode(entry))
  }
  const summary = summarizePool(nodes, limits)
  const queues = sortByName(parsePbsQueues(sectionBody(sections, 'pbs.queues')).map(buildPbsQueue))
  applySharedPool(queues, summary, true)
  return {
    version: sectionVersion(sections, 'pbs.version'), flavor, queues,
    pool: summary.pool, poolTruncated: summary.poolTruncated, gpus: summary.gpus, cluster: summary.cluster,
  }
}

// ── SGE ──────────────────────────────────────────────────────────────────────

/** `qstat -g c`: header row, then `queue used res avail total ...` rows. */
function parseSgeQueues(body) {
  const { header, rows } = tableRows(body, [/CLUSTER[\s_]+QUEUE/i, /^QUEUE\b/i])
  let columns = header
  if (columns[0] === 'CLUSTER' && columns[1] === 'QUEUE') columns = ['QUEUE', ...columns.slice(2)]
  const usedIndex = columnIndex(columns, ['USED'], 2)
  const availIndex = columnIndex(columns, ['AVAIL'], 4)
  const totalIndex = columnIndex(columns, ['TOTAL'], 5)
  return rows.map((tokens) => {
    const queue = makeQueue(tokens[0])
    const total = toInt(tokens[totalIndex])
    const alloc = Math.min(toInt(tokens[usedIndex]), total)
    const idle = Math.min(toInt(tokens[availIndex]), total - alloc)
    queue.state = 'up'
    queue.maxArraySize = 100000
    queue.note = SGE_NOTE
    queue.nodesTotal = total
    queue.nodesIdle = idle
    queue.nodesAlloc = alloc
    queue.nodesOther = total - alloc - idle
    return queue
  })
}

/** `qhost`: one node per row; LOAD decides idle vs mixed. */
function parseSgeHosts(body) {
  const { header, rows } = tableRows(body, [/^HOSTNAME\b/i])
  if (header.length === 0) return []
  const cpuIndex = columnIndex(header, ['NCPU'], 2)
  const loadIndex = columnIndex(header, ['LOAD'], 6)
  const memTotalIndex = columnIndex(header, ['MEMTOT'], 7)
  const memUsedIndex = columnIndex(header, ['MEMUSE'], 8)
  return rows.map((tokens) => {
    const load = Number(tokens[loadIndex])
    const node = makeNode(tokens[0])
    node.cpusTotal = toInt(tokens[cpuIndex])
    node.state = Number.isFinite(load) && load <= 0.1 ? 'idle' : 'mixed'
    node.memTotalMb = toMb(tokens[memTotalIndex])
    node.memUsedMb = toMb(tokens[memUsedIndex])
    return node
  })
}

function parseSge(sections, limits) {
  const summary = summarizePool(parseSgeHosts(sectionBody(sections, 'sge.nodes')), limits)
  // qstat -g c reports slots, not nodes: use the qhost pool for node counts and
  // capacity so the queue row and the tooltip describe the same hosts. The
  // queue list still comes from qstat, and limits stay unknown.
  const queues = sortByName(parseSgeQueues(sectionBody(sections, 'sge.queues')))
  // Only replace the qstat slot counts when qhost actually returned hosts; an
  // empty qhost must not turn a usable queue row into zero nodes.
  if (summary.counts.nodesTotal > 0) applySharedPool(queues, summary, false)
  return {
    version: sectionVersion(sections, 'sge.version'), flavor: '',
    queues,
    pool: summary.pool, poolTruncated: summary.poolTruncated, gpus: summary.gpus, cluster: summary.cluster,
  }
}

// ── LSF ──────────────────────────────────────────────────────────────────────

/** `Open` + `Active` means accepting jobs; any other status is down. */
function lsfQueueState(raw) {
  const tokens = String(raw ?? '').trim().toLowerCase().split(/[:\s]+/).filter(Boolean)
  if (tokens.includes('open') && tokens.includes('active')) return 'up'
  return String(raw ?? '').trim() === '' ? 'unknown' : 'down'
}

/** `bqueues -w`: QUEUE_NAME PRIO STATUS ... rows. */
function parseLsfQueues(body) {
  const { header, rows } = tableRows(body, [/^QUEUE_NAME\b/i])
  const statusIndex = columnIndex(header, ['STATUS'], 2)
  return rows.map((tokens) => {
    const queue = makeQueue(tokens[columnIndex(header, ['QUEUE_NAME'], 0)])
    queue.state = lsfQueueState(tokens[statusIndex])
    return queue
  })
}

/** `bhosts -w`: HOST_NAME STATUS JL/U MAX NJOBS RUN ... rows. */
function parseLsfHosts(body) {
  const { header, rows } = tableRows(body, [/^HOST_NAME\b/i])
  if (header.length === 0) return []
  const statusIndex = columnIndex(header, ['STATUS'], 1)
  const maxIndex = columnIndex(header, ['MAX'], 3)
  const runIndex = columnIndex(header, ['RUN'], 5)
  return rows.map((tokens) => {
    const status = String(tokens[statusIndex] ?? '').toLowerCase()
    const run = toInt(tokens[runIndex])
    const node = makeNode(tokens[0])
    node.cpusTotal = toInt(tokens[maxIndex])
    node.cpusUsed = run
    if (/unreachable|unavail|closed/.test(status)) node.state = 'down'
    else if (run > 0) node.state = 'mixed'
    else if (status === 'ok') node.state = 'idle'
    return node
  })
}

function parseLsf(sections, limits) {
  const summary = summarizePool(parseLsfHosts(sectionBody(sections, 'lsf.hosts')), limits)
  const queues = sortByName(parseLsfQueues(sectionBody(sections, 'lsf.queues')))
  applySharedPool(queues, summary)
  return {
    version: sectionVersion(sections, 'lsf.version'), flavor: '', queues,
    pool: summary.pool, poolTruncated: summary.poolTruncated, gpus: [], cluster: summary.cluster,
  }
}

// ── HTCondor ─────────────────────────────────────────────────────────────────

/** HTCondor has no partitions: one synthetic queue, no node pool. */
function parseHtcondor(sections) {
  const queue = makeQueue('default')
  queue.state = 'up'
  queue.note = CONDOR_NOTE
  return {
    version: sectionVersion(sections, 'condor.version'), flavor: '', queues: [queue],
    pool: [], poolTruncated: false, gpus: [], cluster: emptyCluster(),
  }
}

const PARSERS = { slurm: parseSlurm, pbs: parsePbs, sge: parseSge, lsf: parseLsf, htcondor: parseHtcondor }

// ── public parser ────────────────────────────────────────────────────────────

/**
 * Parse the probe script's output into one catalog.
 *
 * Malformed input never throws: whatever can be read is returned and the rest
 * becomes `warnings`, with `error` set when a detected system yielded no usable
 * data. Node lists are capped by `maxNodes` while metrics keep counting every
 * parsed node, and each returned node list is capped by `nodeLimit`.
 *
 * @param {string} stdout
 * @param {string} [stderr]
 * @param {{ maxNodes?: number, nodeLimit?: number, maxWarnings?: number }} [options]
 * @returns {{
 *   scheduler: 'slurm'|'pbs'|'sge'|'lsf'|'htcondor'|'none',
 *   label: string, version: string, flavor: string, host: string,
 *   queues: object[], pool: object[], poolTruncated: boolean, gpus: object[],
 *   cluster: { nodes: number, cpus: number, memMb: number, maxCpusPerNode: number, maxMemMbPerNode: number },
 *   warnings: string[], error: string|null,
 * }}
 */
export function parseQueueProbe(stdout, stderr = '', options = {}) {
  const limits = {
    maxNodes: positiveOption(options.maxNodes, 5000),
    nodeLimit: positiveOption(options.nodeLimit, 60),
  }
  const maxWarnings = positiveOption(options.maxWarnings, 8)
  const warnings = []
  const catalog = emptyCatalog()
  for (const line of linesOf(stderr)) {
    if (line.trim() !== '') addWarning(warnings, line)
  }
  const finish = () => {
    catalog.warnings = finalizeWarnings(warnings, maxWarnings)
    return catalog
  }

  const extracted = extractProbeLines(stdout)
  if (extracted.missing) {
    addWarning(warnings, 'The probe output contained no queue probe markers or @@SYS line.')
    catalog.error = 'No queue system metadata found in probe output.'
    return finish()
  }
  const system = findSystemLine(extracted.lines)
  if (system === null) {
    addWarning(warnings, 'The probe output did not contain a @@SYS line.')
    catalog.error = 'No queue system metadata found in probe output.'
    return finish()
  }
  catalog.host = system.host
  if (extracted.truncated) addWarning(warnings, 'Probe output was truncated; results may be incomplete.')
  if (!extracted.sawBegin) addWarning(warnings, 'Probe start marker was missing; parsed the whole output.')
  if (!SYSTEM_KEYS.has(system.key)) {
    addWarning(warnings, `Unknown queue system "${system.key || 'unknown'}".`)
    catalog.error = 'The probe reported an unknown queue system.'
    return finish()
  }
  if (system.key === 'none') return finish()

  const sections = parseProbeSections(extracted.lines)
  catalog.scheduler = system.key
  catalog.label = systemLabel(system.key, sections)
  const parsed = (PARSERS[system.key] ?? parseHtcondor)(sections, limits)
  catalog.version = parsed.version
  catalog.flavor = parsed.flavor
  catalog.queues = parsed.queues
  catalog.pool = parsed.pool
  catalog.poolTruncated = parsed.poolTruncated
  catalog.gpus = parsed.gpus
  catalog.cluster = parsed.cluster
  if (catalog.queues.length === 0 && catalog.pool.length === 0) {
    catalog.error = `${catalog.label} was detected but the probe returned no usable queue data.`
  }
  return finish()
}
