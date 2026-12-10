import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'

import { buildQueueProbeScript, parseQueueProbe } from '../lib/probe.js'

const BEGIN = '__DSH_QUEUE_BEGIN__'
const END = '__DSH_QUEUE_END__'

const CATALOG_KEYS = [
  'scheduler',
  'label',
  'version',
  'flavor',
  'host',
  'queues',
  'pool',
  'poolTruncated',
  'gpus',
  'cluster',
  'warnings',
  'error',
]

const QUEUE_KEYS = [
  'name',
  'state',
  'maxWalltimeSeconds',
  'maxNodes',
  'maxCpus',
  'maxCpusPerNode',
  'maxMemMb',
  'maxMemMbPerNode',
  'maxGpusPerNode',
  'maxArraySize',
  'nodesTotal',
  'nodesIdle',
  'nodesMixed',
  'nodesAlloc',
  'nodesDown',
  'nodesOther',
  'cpusTotal',
  'memMbTotal',
  'nodes',
  'nodesTruncated',
  'note',
]

const NODE_KEYS = ['name', 'state', 'cpusUsed', 'cpusTotal', 'memUsedMb', 'memTotalMb', 'gpus']

/** Frame one probe result the way the real script prints it. */
function probeOutput({ system = 'slurm', host = 'testhost', sections = {} } = {}) {
  const lines = [BEGIN, `@@SYS\t${system}\t${host}`]
  for (const [name, body] of Object.entries(sections)) {
    lines.push(`@@CMD\t${name}\t0`)
    lines.push(...String(body).replace(/\n+$/, '').split('\n'))
    lines.push('@@END')
  }
  lines.push(END)
  return `${lines.join('\n')}\n`
}

function assertCatalogShape(catalog) {
  assert.deepEqual(Object.keys(catalog).sort(), [...CATALOG_KEYS].sort())
  assert.ok(catalog.warnings.every((warning) => typeof warning === 'string'))
  assert.ok(catalog.error === null || typeof catalog.error === 'string')
  assert.deepEqual(Object.keys(catalog.cluster).sort(), [
    'cpus', 'maxCpusPerNode', 'maxMemMbPerNode', 'memMb', 'nodes',
  ])
  for (const queue of catalog.queues) {
    assert.deepEqual(Object.keys(queue).sort(), [...QUEUE_KEYS].sort())
    for (const node of queue.nodes) assert.deepEqual(Object.keys(node).sort(), [...NODE_KEYS].sort())
  }
  for (const node of catalog.pool) {
    assert.deepEqual(Object.keys(node).sort(), [...NODE_KEYS].sort())
    for (const gpu of node.gpus) assert.deepEqual(Object.keys(gpu).sort(), ['count', 'maxPerNode', 'type'])
  }
  for (const gpu of catalog.gpus) assert.deepEqual(Object.keys(gpu).sort(), ['count', 'maxPerNode', 'type'])
}

/** Every queue's five node buckets must add up to nodesTotal. */
function assertNodeCounts(queue) {
  assert.equal(
    queue.nodesIdle + queue.nodesMixed + queue.nodesAlloc + queue.nodesDown + queue.nodesOther,
    queue.nodesTotal,
    `${queue.name}: idle+mixed+alloc+down+other must equal nodesTotal`,
  )
}

function nodeNames(nodes) {
  return nodes.map((node) => node.name)
}

function queueNames(catalog) {
  return catalog.queues.map((queue) => queue.name)
}

// ── Slurm ────────────────────────────────────────────────────────────────────

const SLURM_PROBE = probeOutput({
  system: 'slurm',
  host: 'slurm-head',
  sections: {
    'slurm.version': 'slurm 23.11.4',
    'slurm.partitions': [
      'PartitionName=debug Default=YES MaxTime=UNLIMITED MaxNodes=4 MaxCPUsPerNode=32 MaxMemPerNode=128000M State=UP',
      'PartitionName=gpu MaxTime=86400 MaxNodes=4 MaxCPUsPerNode=32 MaxMemPerNode=128000M State=UP',
    ].join('\n'),
    'slurm.nodes': [
      'debug*|node1|idle|0/64/0/64|256000|250000|(null)',
      'debug*|node2|mixed|32/32/0/64|256000|120000|(null)',
      'debug*|node3|alloc|64/0/0/64|256000|2000|gpu:a100:4(S:0-1)',
      'gpu|node3|alloc|64/0/0/64|256000|2000|gpu:a100:4(S:0-1)',
      'gpu|node4|idle|0/64/0/64|256000|255000|gpu:a100:4',
    ].join('\n'),
    'slurm.info': [
      'debug*|up|UNLIMITED|3|idle|64|256000|(null)',
      'gpu|up|1-00:00:00|2|idle|64|256000|gpu:a100:4',
    ].join('\n'),
  },
})

test('Slurm: two partitions, per-queue counts, cluster dedupe and GPU union', () => {
  const catalog = parseQueueProbe(SLURM_PROBE)
  assertCatalogShape(catalog)

  assert.equal(catalog.scheduler, 'slurm')
  assert.equal(catalog.label, 'Slurm')
  assert.equal(catalog.version, 'slurm 23.11.4')
  assert.equal(catalog.flavor, '')
  assert.equal(catalog.host, 'slurm-head')
  assert.equal(catalog.error, null)
  assert.deepEqual(catalog.warnings, [])
  assert.deepEqual(catalog.pool, [])
  assert.equal(catalog.poolTruncated, false)
  assert.deepEqual(queueNames(catalog), ['debug', 'gpu'])

  const [debug, gpu] = catalog.queues

  // scontrol limits win over the sinfo fallback columns.
  assert.equal(debug.state, 'up')
  assert.equal(debug.maxWalltimeSeconds, 0, 'UNLIMITED maps to 0')
  assert.equal(debug.maxNodes, 4)
  assert.equal(debug.maxCpus, 0)
  assert.equal(debug.maxCpusPerNode, 32)
  assert.equal(debug.maxMemMbPerNode, 128000)
  assert.equal(debug.maxGpusPerNode, 0)
  assert.equal(debug.maxArraySize, 1001)
  assert.equal(debug.note, '')
  assert.equal(debug.nodesTruncated, false)
  assert.equal(debug.nodesTotal, 3)
  assert.equal(debug.nodesIdle, 1)
  assert.equal(debug.nodesMixed, 1)
  assert.equal(debug.nodesAlloc, 1)
  assert.equal(debug.nodesDown, 0)
  assert.equal(debug.nodesOther, 0)
  assert.equal(debug.cpusTotal, 192)
  assert.equal(debug.memMbTotal, 768000)
  assert.deepEqual(nodeNames(debug.nodes), ['node1', 'node2', 'node3'])
  assertNodeCounts(debug)

  assert.equal(gpu.state, 'up')
  assert.equal(gpu.maxWalltimeSeconds, 86400)
  assert.equal(gpu.maxCpusPerNode, 32)
  assert.equal(gpu.nodesTotal, 2)
  assert.equal(gpu.nodesIdle, 1)
  assert.equal(gpu.nodesAlloc, 1)
  assert.equal(gpu.nodesMixed, 0)
  assert.equal(gpu.nodesDown, 0)
  assert.equal(gpu.nodesOther, 0)
  assert.equal(gpu.cpusTotal, 128)
  assert.equal(gpu.memMbTotal, 512000)
  assert.deepEqual(nodeNames(gpu.nodes), ['node3', 'node4'])
  assertNodeCounts(gpu)

  // Per-node CPU, memory and GRES parsing.
  const node2 = debug.nodes.find((node) => node.name === 'node2')
  assert.equal(node2.state, 'mixed')
  assert.equal(node2.cpusUsed, 32)
  assert.equal(node2.cpusTotal, 64)
  assert.equal(node2.memTotalMb, 256000)
  assert.equal(node2.memUsedMb, 136000)
  assert.deepEqual(node2.gpus, [])
  const node3 = gpu.nodes.find((node) => node.name === 'node3')
  assert.equal(node3.cpusUsed, 64)
  assert.equal(node3.memUsedMb, 254000)
  assert.deepEqual(node3.gpus, [{ type: 'a100', count: 4, maxPerNode: 4 }])

  // A node in both partitions counts once per queue, but once for the cluster.
  assert.deepEqual(catalog.cluster, {
    nodes: 4,
    cpus: 256,
    memMb: 1024000,
    maxCpusPerNode: 64,
    maxMemMbPerNode: 256000,
  })
  assert.deepEqual(catalog.gpus, [{ type: 'a100', count: 8, maxPerNode: 4 }])
})

test('Slurm: a partition only in sinfo gets limits from %l/%c/%m', () => {
  const raw = probeOutput({
    system: 'slurm',
    host: 'sinfo-only',
    sections: {
      'slurm.info': 'solo|up|1-00:00:00|2|idle|16|64000|(null)',
    },
  })
  const catalog = parseQueueProbe(raw)
  assert.equal(catalog.scheduler, 'slurm')
  const [solo] = catalog.queues
  assert.equal(solo.name, 'solo')
  assert.equal(solo.state, 'up')
  assert.equal(solo.maxWalltimeSeconds, 86400)
  assert.equal(solo.maxCpusPerNode, 16)
  assert.equal(solo.maxMemMbPerNode, 64000)
  assert.equal(solo.nodesTotal, 2)
  assert.equal(solo.nodesOther, 2)
  assert.equal(solo.cpusTotal, 32)
  assert.equal(solo.memMbTotal, 128000)
  assert.deepEqual(solo.nodes, [])
  assertNodeCounts(solo)
  assert.deepEqual(catalog.pool, [])
  assert.deepEqual(catalog.cluster, {
    nodes: 0, cpus: 0, memMb: 0, maxCpusPerNode: 0, maxMemMbPerNode: 0,
  })
})

// ── PBS ──────────────────────────────────────────────────────────────────────

const PBS_PROBE = probeOutput({
  system: 'pbs',
  host: 'pbs-host',
  sections: {
    'pbs.version': 'PBS Pro 20.0.1',
    'pbs.server': [
      'Server: pbshead',
      '    server_state = Active',
      '    pbs_version = 20.0.1',
    ].join('\n'),
    'pbs.queues': [
      'Queue: workq',
      '    queue_type = Execution',
      '    resources_max.ncpus = 128',
      '    resources_max.mem = 512gb',
      '    resources_max.walltime = 48:00:00',
      '    resources_max.nodes = 4',
      '    max_user_queuable = 100',
      '    enabled = True',
      '    started = True',
      '',
      'Queue: gpuq',
      '    queue_type = Execution',
      '    resources_max.ncpus = 32',
      '    resources_max.mem = 256gb',
      '    resources_max.walltime = 1-00:00:00',
      '    resources_max.nodect = 2',
      '    enabled = False',
      '    started = True',
    ].join('\n'),
    'pbs.nodes': [
      'node01',
      '    state = free',
      '    pcpus = 64',
      '    resources_available.ncpus = 64',
      '    resources_available.mem = 512gb',
      '    resources_assigned.ncpus = 0',
      '    resources_available.ngpus = 4',
      '    resources_available.gpu_model = a100',
      '',
      'node02',
      '    state = job-exclusive',
      '    pcpus = 64',
      '    resources_available.ncpus = 64',
      '    resources_available.mem = 512gb',
      '    resources_assigned.ncpus = 64',
      '    resources_available.ngpus = 4',
      '    resources_available.gpu_model = a100',
      '',
      'node03',
      '    state = offline',
      '    pcpus = 32',
      '    resources_available.ncpus = 32',
      '    resources_available.mem = 512gb',
      '    resources_assigned.ncpus = 0',
      '    gpu_id = 0',
    ].join('\n'),
  },
})

test('PBS: queue limits, down state, shared node pool and GPU aggregation', () => {
  const catalog = parseQueueProbe(PBS_PROBE)
  assertCatalogShape(catalog)

  assert.equal(catalog.scheduler, 'pbs')
  assert.equal(catalog.label, 'PBS')
  assert.equal(catalog.version, 'PBS Pro 20.0.1')
  assert.equal(catalog.flavor, 'pbspro')
  assert.equal(catalog.host, 'pbs-host')
  assert.equal(catalog.error, null)
  assert.equal(catalog.poolTruncated, false)
  assert.deepEqual(queueNames(catalog), ['gpuq', 'workq'])

  assert.deepEqual(nodeNames(catalog.pool), ['node01', 'node02', 'node03'])
  assert.deepEqual(catalog.pool.map((node) => node.state), ['idle', 'alloc', 'down'])
  assert.equal(catalog.pool[0].cpusUsed, 0)
  assert.equal(catalog.pool[1].cpusUsed, 64)
  assert.equal(catalog.pool[0].memTotalMb, 524288)
  assert.equal(catalog.pool[0].memUsedMb, 0)
  assert.deepEqual(catalog.pool[2].gpus, [{ type: 'gpu', count: 1, maxPerNode: 1 }])

  const [gpuq, workq] = catalog.queues
  assert.equal(workq.state, 'up')
  assert.equal(workq.maxWalltimeSeconds, 172800)
  assert.equal(workq.maxNodes, 4)
  assert.equal(workq.maxCpus, 128)
  assert.equal(workq.maxCpusPerNode, 64, 'falls back to the cluster maximum')
  assert.equal(workq.maxMemMb, 524288)
  assert.equal(workq.maxMemMbPerNode, 524288)
  assert.equal(workq.maxGpusPerNode, 0)
  assert.equal(workq.maxArraySize, 20000)
  assert.equal(workq.note, 'PBS queues have no partition ownership; the node pool is shared.')
  assert.equal(workq.nodesTotal, 3)
  assert.equal(workq.nodesIdle, 1)
  assert.equal(workq.nodesMixed, 0)
  assert.equal(workq.nodesAlloc, 1)
  assert.equal(workq.nodesDown, 1)
  assert.equal(workq.nodesOther, 0)
  assert.equal(workq.cpusTotal, 160)
  assert.equal(workq.memMbTotal, 1572864)
  assert.deepEqual(workq.nodes, [])
  assert.equal(workq.nodesTruncated, false)
  assertNodeCounts(workq)

  assert.equal(gpuq.state, 'down', 'enabled = False turns the queue down')
  assert.equal(gpuq.maxWalltimeSeconds, 86400)
  assert.equal(gpuq.maxNodes, 2)
  assert.equal(gpuq.maxCpus, 32)
  assert.equal(gpuq.maxMemMb, 262144)
  assert.equal(gpuq.maxMemMbPerNode, 524288, 'node capacity falls back to the cluster maximum')
  assert.equal(gpuq.maxCpusPerNode, 64)
  assert.equal(gpuq.nodesTotal, 3)
  assert.equal(gpuq.cpusTotal, 160)
  assert.equal(gpuq.memMbTotal, 1572864)
  assertNodeCounts(gpuq)

  assert.deepEqual(catalog.cluster, {
    nodes: 3,
    cpus: 160,
    memMb: 1572864,
    maxCpusPerNode: 64,
    maxMemMbPerNode: 524288,
  })
  assert.deepEqual(catalog.gpus, [
    { type: 'a100', count: 8, maxPerNode: 4 },
    { type: 'gpu', count: 1, maxPerNode: 1 },
  ])
})

// ── SGE ──────────────────────────────────────────────────────────────────────

const SGE_PROBE = probeOutput({
  system: 'sge',
  host: 'sge-head',
  sections: {
    'sge.version': ['SGE 8.1.9', 'usage: qstat [-f] ...'].join('\n'),
    'sge.queues': [
      'CLUSTER QUEUE                   CQLOAD   USED    RES  AVAIL  TOTAL aoACDS  cdsuE',
      '--------------------------------------------------------------------------------',
      'all.q                             0.20      2      1      5      8      0      0',
      'gpu.q                             0.05      1      0      1      2      0      0',
    ].join('\n'),
    'sge.nodes': [
      'HOSTNAME                ARCH         NCPU NSOC NCOR NTHR  LOAD  MEMTOT  MEMUSE  SWAPTO  SWAPUS',
      '----------------------------------------------------------------------------------------------',
      'nodeA                   lx-amd64       32    1   16   32  0.00   126.0G    8.0G     0.0     0.0',
      'nodeB                   lx-amd64       32    1   16   32  1.75   126.0G   60.0G     0.0     0.0',
    ].join('\n'),
  },
})

test('SGE: queues from qstat and node capacity from qhost', () => {
  const catalog = parseQueueProbe(SGE_PROBE)
  assertCatalogShape(catalog)

  assert.equal(catalog.scheduler, 'sge')
  assert.equal(catalog.label, 'SGE')
  assert.equal(catalog.version, 'SGE 8.1.9')
  assert.equal(catalog.flavor, '')
  assert.equal(catalog.host, 'sge-head')
  assert.equal(catalog.error, null)
  assert.equal(catalog.poolTruncated, false)
  assert.deepEqual(queueNames(catalog), ['all.q', 'gpu.q'])
  assert.deepEqual(catalog.gpus, [])

  const [allq, gpuq] = catalog.queues
  assert.equal(allq.state, 'up')
  assert.equal(allq.maxArraySize, 100000)
  assert.match(allq.note, /unknown/i)
  assert.equal(allq.nodesTotal, 2)
  assert.equal(allq.nodesIdle, 1)
  assert.equal(allq.nodesMixed, 1)
  assert.equal(allq.nodesAlloc, 0)
  assert.equal(allq.nodesDown, 0)
  assert.equal(allq.nodesOther, 0)
  assert.equal(allq.cpusTotal, 64)
  assert.equal(allq.memMbTotal, 258048)
  assert.deepEqual(allq.nodes, [])
  assertNodeCounts(allq)

  assert.equal(gpuq.nodesTotal, 2)
  assert.equal(gpuq.nodesAlloc, 0)
  assert.equal(gpuq.nodesIdle, 1)
  assert.equal(gpuq.nodesMixed, 1)
  assert.equal(gpuq.nodesOther, 0)
  assertNodeCounts(gpuq)

  assert.deepEqual(nodeNames(catalog.pool), ['nodeA', 'nodeB'])
  assert.deepEqual(catalog.pool.map((node) => node.state), ['idle', 'mixed'])
  assert.equal(catalog.pool[0].cpusTotal, 32)
  assert.equal(catalog.pool[0].memTotalMb, 129024)
  assert.equal(catalog.pool[0].memUsedMb, 8192)
  assert.equal(catalog.pool[1].memUsedMb, 61440)
  assert.deepEqual(catalog.pool[0].gpus, [])

  assert.deepEqual(catalog.cluster, {
    nodes: 2,
    cpus: 64,
    memMb: 258048,
    maxCpusPerNode: 32,
    maxMemMbPerNode: 129024,
  })
})

// ── LSF ──────────────────────────────────────────────────────────────────────

const LSF_PROBE = probeOutput({
  system: 'lsf',
  host: 'lsf-head',
  sections: {
    'lsf.version': ['LSF Version 10.1.0.0', 'My cluster'].join('\n'),
    'lsf.queues': [
      'QUEUE_NAME      PRIO STATUS          MAX JL/U JL/P JL/H NJOBS  PEND   RUN  SUSP',
      'normal           50  Open:Active       -    -    -    -     0     0     0     0',
      'night            30  Open:Inactive     -    -    -    -     0     0     0     0',
    ].join('\n'),
    'lsf.hosts': [
      'HOST_NAME  STATUS       JL/U   MAX   NJOBS   RUN  SSUSP  USUSP  RSV',
      'hostA      ok            -     64      12      8      0      2      0',
      'hostB      ok            -     64       0      0      0      0      0',
      'hostC      unavail       -     32       0      0      0      0      0',
    ].join('\n'),
  },
})

test('LSF: queue status and host pool', () => {
  const catalog = parseQueueProbe(LSF_PROBE)
  assertCatalogShape(catalog)

  assert.equal(catalog.scheduler, 'lsf')
  assert.equal(catalog.label, 'LSF')
  assert.equal(catalog.version, 'LSF Version 10.1.0.0')
  assert.equal(catalog.flavor, '')
  assert.equal(catalog.host, 'lsf-head')
  assert.equal(catalog.error, null)
  assert.deepEqual(queueNames(catalog), ['night', 'normal'])
  const [night, normal] = catalog.queues
  assert.equal(normal.state, 'up')
  assert.equal(night.state, 'down')
  assert.equal(normal.maxArraySize, 0)
  assert.equal(normal.nodesTotal, 3, 'LSF queues share every host in the pool')
  assert.equal(normal.nodesIdle, 1)
  assert.equal(normal.nodesMixed, 1)
  assert.equal(normal.nodesDown, 1)
  assert.equal(normal.nodesAlloc, 0)
  assert.equal(normal.nodesOther, 0)
  assert.equal(normal.cpusTotal, 160)
  assert.equal(normal.memMbTotal, 0)
  assert.equal(normal.maxCpusPerNode, 0)
  assert.deepEqual(normal.nodes, [])
  assertNodeCounts(normal)
  assertNodeCounts(night)

  assert.deepEqual(nodeNames(catalog.pool), ['hostA', 'hostB', 'hostC'])
  assert.deepEqual(catalog.pool.map((node) => node.state), ['mixed', 'idle', 'down'])
  assert.equal(catalog.pool[0].cpusTotal, 64)
  assert.equal(catalog.pool[0].cpusUsed, 8)
  assert.equal(catalog.pool[1].cpusUsed, 0)
  assert.equal(catalog.pool[2].cpusUsed, 0)
  assert.deepEqual(catalog.pool[0].gpus, [])

  assert.deepEqual(catalog.cluster, {
    nodes: 3,
    cpus: 160,
    memMb: 0,
    maxCpusPerNode: 64,
    maxMemMbPerNode: 0,
  })
  assert.deepEqual(catalog.gpus, [])
})

// ── HTCondor ─────────────────────────────────────────────────────────────────

test('HTCondor: one synthetic queue and no node pool', () => {
  const raw = probeOutput({
    system: 'htcondor',
    host: 'condor-head',
    sections: {
      'condor.version': '$CondorVersion: 23.0.1 2024-01-01 $',
      'condor.status': 'Total: 12',
    },
  })
  const catalog = parseQueueProbe(raw)
  assertCatalogShape(catalog)
  assert.equal(catalog.scheduler, 'htcondor')
  assert.equal(catalog.label, 'HTCondor')
  assert.equal(catalog.version, '$CondorVersion: 23.0.1 2024-01-01 $')
  assert.equal(catalog.error, null)
  assert.equal(catalog.queues.length, 1)
  const [queue] = catalog.queues
  assert.equal(queue.name, 'default')
  assert.equal(queue.state, 'up')
  assert.equal(queue.maxArraySize, 0)
  assert.equal(queue.note, 'HTCondor has no partition concept; jobs are described in a submit file.')
  assert.equal(queue.nodesTotal, 0)
  assert.deepEqual(catalog.pool, [])
  assert.deepEqual(catalog.gpus, [])
  assert.deepEqual(catalog.cluster, {
    nodes: 0, cpus: 0, memMb: 0, maxCpusPerNode: 0, maxMemMbPerNode: 0,
  })
})

// ── no system / malformed input ──────────────────────────────────────────────

test('none: no queue system, clean error, stderr becomes warnings', () => {
  const raw = probeOutput({ system: 'none', host: 'buildbox' })
  const catalog = parseQueueProbe(raw, 'Warning: no scheduler here\nsecond stderr line\n')
  assertCatalogShape(catalog)
  assert.equal(catalog.scheduler, 'none')
  assert.equal(catalog.label, 'No queue system')
  assert.equal(catalog.version, '')
  assert.equal(catalog.flavor, '')
  assert.equal(catalog.host, 'buildbox')
  assert.equal(catalog.error, null)
  assert.deepEqual(catalog.queues, [])
  assert.deepEqual(catalog.pool, [])
  assert.deepEqual(catalog.gpus, [])
  assert.deepEqual(catalog.cluster, {
    nodes: 0, cpus: 0, memMb: 0, maxCpusPerNode: 0, maxMemMbPerNode: 0,
  })
  assert.deepEqual(catalog.warnings, ['Warning: no scheduler here', 'second stderr line'])

  const capped = parseQueueProbe(raw, 'a\nb\nc\n', { maxWarnings: 2 })
  assert.deepEqual(capped.warnings, ['a', 'b'])
})

test('malformed output never throws and reports a clear error', () => {
  const cases = [
    '',
    'login banner\nsome random text\n',
    `${BEGIN}\nnoise in the middle\n${END}\n`,
  ]
  for (const raw of cases) {
    const catalog = parseQueueProbe(raw)
    assertCatalogShape(catalog)
    assert.equal(catalog.scheduler, 'none')
    assert.equal(catalog.label, 'No queue system')
    assert.equal(typeof catalog.error, 'string')
    assert.ok(catalog.error.length > 0)
    assert.deepEqual(catalog.queues, [])
  }

  const unknown = parseQueueProbe(`${BEGIN}\n@@SYS\tkubernetes\tkube-node\n${END}\n`)
  assert.equal(unknown.scheduler, 'none')
  assert.equal(unknown.host, 'kube-node')
  assert.ok(unknown.error.length > 0)
  assert.ok(unknown.warnings.some((warning) => /kubernetes/.test(warning)))
})

test('mangled output without markers still parses when @@SYS is present', () => {
  const raw = [
    '@@SYS\tpbs\thost',
    '@@CMD\tpbs.queues\t0',
    'Queue: q',
    '    enabled = True',
    '    started = True',
    '@@END',
  ].join('\n')
  const catalog = parseQueueProbe(raw)
  assert.equal(catalog.scheduler, 'pbs')
  assert.equal(catalog.host, 'host')
  assert.deepEqual(queueNames(catalog), ['q'])
  assert.ok(catalog.warnings.some((warning) => /marker/i.test(warning)))
  assert.equal(catalog.error, null)
})

test('truncated output is parsed best effort with a warning', () => {
  const raw = [
    BEGIN,
    '@@SYS\tslurm\thost',
    '@@CMD\tslurm.nodes\t0',
    'p*|nodeA|idle|0/8/0/8|16000|15000|(null)',
  ].join('\n')
  const catalog = parseQueueProbe(raw)
  assert.equal(catalog.scheduler, 'slurm')
  assert.equal(catalog.queues.length, 1)
  const [queue] = catalog.queues
  assert.equal(queue.name, 'p')
  assert.equal(queue.nodesTotal, 1)
  assert.equal(queue.nodesIdle, 1)
  assert.equal(queue.nodes[0].name, 'nodeA')
  assert.equal(queue.nodes[0].memUsedMb, 1000)
  assert.ok(catalog.warnings.some((warning) => /truncated/i.test(warning)))
})

// ── caps ─────────────────────────────────────────────────────────────────────

test('node caps: nodeLimit paginates lists while counts cover all parsed nodes', () => {
  const nodes = Array.from({ length: 100 }, (_, index) => {
    const name = `node${String(index + 1).padStart(3, '0')}`
    return `plain*|${name}|idle|0/8/0/8|16000|15000|(null)`
  })
  const raw = probeOutput({
    system: 'slurm',
    host: 'big',
    sections: {
      'slurm.partitions': 'PartitionName=plain MaxTime=3600 MaxNodes=100 MaxCPUsPerNode=8 State=UP',
      'slurm.nodes': nodes.join('\n'),
    },
  })

  const catalog = parseQueueProbe(raw, '', { nodeLimit: 3 })
  assert.equal(catalog.queues.length, 1)
  const [queue] = catalog.queues
  assert.equal(queue.nodesTotal, 100)
  assert.equal(queue.nodesIdle, 100)
  assert.equal(queue.nodes.length, 3)
  assert.equal(queue.nodesTruncated, true)
  assertNodeCounts(queue)
  assert.equal(catalog.cluster.nodes, 100)
  assert.equal(catalog.cluster.cpus, 800)
  assert.equal(catalog.cluster.memMb, 1600000)
  assert.equal(catalog.cluster.maxCpusPerNode, 8)
  assert.equal(catalog.cluster.maxMemMbPerNode, 16000)

  const capped = parseQueueProbe(raw, '', { maxNodes: 10, nodeLimit: 3 })
  const [cappedQueue] = capped.queues
  assert.equal(cappedQueue.nodesTotal, 10)
  assert.equal(cappedQueue.nodesTruncated, true)
  assert.equal(cappedQueue.nodes.length, 3)
  assert.equal(capped.cluster.nodes, 10)
})

// ── probe script ─────────────────────────────────────────────────────────────

test('probe script covers all systems, is framed, and passes sh -n', () => {
  const script = buildQueueProbeScript()
  assert.ok(script.startsWith('set +e\n'))
  assert.ok(script.includes('export LC_ALL=C'))
  assert.ok(script.includes('__DSH_QUEUE_BEGIN__'))
  assert.ok(script.includes('__DSH_QUEUE_END__'))
  assert.ok(script.includes('@@CMD'))
  assert.ok(script.includes('@@SYS'))
  assert.ok(script.includes('timeout 8'))
  assert.ok(script.includes('command -v timeout'))

  for (const command of [
    'sinfo -V',
    'scontrol show partition -o',
    'sinfo -N -h -o',
    'sinfo -h -o',
    'qstat -Qf',
    'pbsnodes',
    'qnodes',
    'qstat -B',
    'qstat -g c',
    'qhost',
    'bqueues -w',
    'bhosts -w',
    'condor_version',
    'condor_status -total',
  ]) {
    assert.ok(script.includes(command), `script should run: ${command}`)
  }

  for (const section of [
    'slurm.version', 'slurm.partitions', 'slurm.nodes', 'slurm.info',
    'pbs.version', 'pbs.queues', 'pbs.nodes', 'pbs.server',
    'sge.version', 'sge.queues', 'sge.nodes',
    'lsf.version', 'lsf.queues', 'lsf.hosts',
    'condor.version', 'condor.status',
  ]) {
    assert.ok(script.includes(`section ${section} `), `script should emit: ${section}`)
  }

  assert.equal(execFileSync('sh', ['-n'], { input: script, encoding: 'utf8' }), '')
})

test('Slurm: sinfo error lines are not parsed as partitions', () => {
  const catalog = parseQueueProbe(probeOutput({
    sections: {
      'slurm.version': 'sinfo: error: resolve_ctls_from_dns_srv: res_nsearch error',
      'slurm.info': [
        'sinfo: error: _establish_config_source: failed to fetch config',
        'sinfo: fatal: Could not establish a configuration source',
      ].join('\n'),
      'slurm.nodes': [
        'sinfo: error: resolve_ctls_from_dns_srv: res_nsearch error',
        'sinfo: fatal: Could not establish a configuration source',
      ].join('\n'),
    },
  }))
  assertCatalogShape(catalog)
  assert.equal(catalog.scheduler, 'slurm')
  assert.deepEqual(queueNames(catalog), [])
  assert.deepEqual(catalog.pool, [])
  assert.match(catalog.error, /no usable queue data/)
})
