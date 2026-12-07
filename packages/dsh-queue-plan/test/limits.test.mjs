import assert from 'node:assert/strict'
import test from 'node:test'

import {
  coercePlan,
  defaultPlan,
  disabledPlan,
  effectiveLimits,
  formatWalltime,
  normalizePlan,
  parseWalltime,
  planSummaryText,
  validatePlanValues,
} from '../lib/limits.js'
import { directivesFor, limitsSummary, planContextText } from '../lib/directives.js'

function queue(overrides = {}) {
  return {
    name: 'normal',
    state: 'up',
    maxWalltimeSeconds: 86_400,
    maxNodes: 4,
    maxCpus: 0,
    maxCpusPerNode: 32,
    maxMemMbPerNode: 131_072,
    maxGpusPerNode: 0,
    maxArraySize: 1_001,
    nodesTotal: 8,
    nodesIdle: 4,
    nodesMixed: 2,
    nodesAlloc: 1,
    nodesDown: 1,
    nodesOther: 0,
    cpusTotal: 256,
    memMbTotal: 1_048_576,
    nodes: [],
    nodesTruncated: false,
    note: '',
    ...overrides,
  }
}

function catalog(overrides = {}) {
  return {
    scheduler: 'slurm',
    label: 'Slurm',
    version: '23.11.4',
    flavor: '',
    host: 'login1',
    queues: [
      queue(),
      queue({
        name: 'gpu',
        maxWalltimeSeconds: 172_800,
        maxNodes: 2,
        maxCpusPerNode: 16,
        maxMemMbPerNode: 65_536,
        maxGpusPerNode: 4,
      }),
    ],
    pool: [],
    gpus: [{ type: 'a100', count: 8, maxPerNode: 4 }],
    cluster: {
      nodes: 8,
      cpus: 256,
      memMb: 1_048_576,
      maxCpusPerNode: 32,
      maxMemMbPerNode: 131_072,
    },
    warnings: [],
    error: '',
    ...overrides,
  }
}

function plan(overrides = {}) {
  return {
    enabled: true,
    scheduler: 'slurm',
    queues: ['normal'],
    nodes: 2,
    cpusPerNode: 16,
    ramMb: 65_536,
    gpuType: '',
    gpusPerNode: 0,
    walltimeSeconds: 86_400,
    arrayMode: 'none',
    arraySize: 1,
    arrayGapSeconds: 300,
    targetKey: 'localhost',
    ...overrides,
  }
}

test('walltime round trip', () => {
  assert.equal(formatWalltime(86_400), '01-00-00-00')
  assert.equal(formatWalltime(30 * 3600 + 61), '01-06-01-01')
  assert.deepEqual(parseWalltime('01-00-00-00'), { ok: true, seconds: 86_400 })
  assert.deepEqual(parseWalltime('24:00:00'), { ok: true, seconds: 86_400 })
  assert.equal(parseWalltime('00-24-00-00').ok, false)
  assert.equal(parseWalltime('01-00-00-00-00').ok, false)
  assert.equal(parseWalltime('01-02-03-04').seconds, 93_784)
})

test('effective limits take the tightest queue', () => {
  const limits = effectiveLimits(catalog(), ['normal', 'gpu'])
  assert.equal(limits.maxNodes, 2)
  assert.equal(limits.maxNodesSource, 'gpu')
  assert.equal(limits.maxCpusPerNode, 16)
  assert.equal(limits.maxGpusPerNode, 4)
  assert.equal(limits.maxWalltimeSeconds, 86_400)
  assert.equal(limits.maxArraySize, 1_001)
})

test('default plan is valid on the first queue', () => {
  const cat = catalog()
  const defaults = defaultPlan(cat, 'localhost')
  assert.deepEqual(defaults.queues, ['normal'])
  assert.equal(defaults.nodes, 1)
  assert.equal(defaults.cpusPerNode, 8)
  assert.equal(defaults.ramMb, 16_384)
  assert.equal(defaults.walltimeSeconds, 86_400)
  assert.equal(defaults.gpuType, '')
  assert.deepEqual(validatePlanValues(defaults, cat), [])
})

test('validation reports queue and cluster limits', () => {
  const cat = catalog()
  const tooManyNodes = validatePlanValues(plan({ nodes: 5 }), cat)
  assert.ok(tooManyNodes.some((error) => error.field === 'nodes' && /at most 4/.test(error.message)))

  const tooManyCpus = validatePlanValues(plan({ cpusPerNode: 33 }), cat)
  assert.ok(tooManyCpus.some((error) => error.field === 'cpusPerNode' && /at most 32/.test(error.message)))

  const tooLong = validatePlanValues(plan({ walltimeSeconds: 200_000 }), cat)
  assert.ok(tooLong.some((error) => error.field === 'walltime' && /allows at most/.test(error.message)))

  const tooMuchRam = validatePlanValues(plan({ ramMb: 200_000 }), cat)
  assert.ok(tooMuchRam.some((error) => error.field === 'ramMb'))

  const jobMemoryQueue = queue({ maxMemMb: 100_000 })
  const jobMemoryCat = catalog({ queues: [jobMemoryQueue] })
  const tooMuchJobRam = validatePlanValues(plan({ nodes: 2, ramMb: 65_536 }), jobMemoryCat)
  assert.ok(tooMuchJobRam.some((error) => error.field === 'ramMb' && /per job/.test(error.message)))

  const tooBigArray = validatePlanValues(plan({ arrayMode: 'parallel', arraySize: 5_000 }), cat)
  assert.ok(tooBigArray.some((error) => error.field === 'arraySize'))

  const badGpu = validatePlanValues(plan({ gpuType: 'h100', gpusPerNode: 1 }), catalog())
  assert.ok(badGpu.some((error) => error.field === 'gpuType'))

  const gpu = validatePlanValues(
    plan({ queues: ['gpu'], nodes: 2, cpusPerNode: 16, ramMb: 65_536, gpuType: 'a100', gpusPerNode: 4 }),
    catalog(),
  )
  assert.deepEqual(gpu, [])

  const tooManyGpus = validatePlanValues(
    plan({ queues: ['gpu'], nodes: 2, cpusPerNode: 16, gpuType: 'a100', gpusPerNode: 5 }),
    catalog(),
  )
  assert.ok(tooManyGpus.some((error) => error.field === 'gpusPerNode'))
})

test('normalizePlan validates the wire payload', () => {
  const cat = catalog()
  const accepted = normalizePlan(plan(), { catalog: cat, targetKey: 'localhost' })
  assert.equal(accepted.ok, true)
  assert.equal(accepted.plan.targetKey, 'localhost')

  const rejected = normalizePlan(plan({ nodes: 0 }), { catalog: cat, targetKey: 'localhost' })
  assert.equal(rejected.ok, false)

  const wrongTarget = normalizePlan(plan({ targetKey: 'host:x' }), { catalog: cat, targetKey: 'localhost' })
  assert.equal(wrongTarget.ok, false)

  const noQueues = normalizePlan(plan({ queues: [] }), { catalog: cat, targetKey: 'localhost' })
  assert.equal(noQueues.ok, false)
})

test('a disabled plan skips resource validation but stays coherent', () => {
  const cat = catalog()
  const raw = plan({ enabled: false, nodes: 999, queues: ['normal'] })
  const normalized = normalizePlan(raw, { catalog: cat, targetKey: 'localhost' })
  assert.equal(normalized.ok, true)
  assert.equal(normalized.plan.enabled, false)
  assert.equal(normalized.plan.targetKey, 'localhost')
  assert.ok(normalized.plan.nodes === 999)
  assert.match(planSummaryText(normalized.plan), /turned queue submission off/)

  const off = disabledPlan(cat, 'localhost', plan())
  assert.equal(off.enabled, false)
  assert.equal(coercePlan({}, 'localhost').arraySize, 1)
})

test('slurm directives include every requested parameter', () => {
  const cat = catalog()
  const lines = directivesFor(cat, plan({
    queues: ['gpu'],
    nodes: 2,
    cpusPerNode: 16,
    ramMb: 65_536,
    gpuType: 'a100',
    gpusPerNode: 1,
    walltimeSeconds: 90_061,
    arrayMode: 'serial',
    arraySize: 8,
    arrayGapSeconds: 300,
  }))
  assert.ok(lines.includes('#SBATCH --partition=gpu'))
  assert.ok(lines.includes('#SBATCH --nodes=2'))
  assert.ok(lines.includes('#SBATCH --cpus-per-task=16'))
  assert.ok(lines.includes('#SBATCH --mem=65536M'))
  assert.ok(lines.includes('#SBATCH --gres=gpu:a100:1'))
  assert.ok(lines.includes('#SBATCH --time=1-01:01:01'))
  assert.ok(lines.includes('#SBATCH --array=1-8%1'))

  const context = planContextText(cat, plan({ arrayMode: 'serial', arraySize: 3 }), 'localhost')
  assert.match(context, /所有并行任务必须以队列任务形式提交，禁止在登陆节点运行并行任务/)
  assert.match(context, /Suggested directives:/)
  assert.match(context, /serial array of 3 tasks with a 5 min gap/)
  assert.match(context, /never submit/i)
})

test('pbs directives select one queue per job', () => {
  const cat = catalog({ scheduler: 'pbs', label: 'PBS', flavor: 'pbspro', queues: [queue(), queue({ name: 'workq' })] })
  const lines = directivesFor(cat, plan({
    scheduler: 'pbs',
    queues: ['normal', 'workq'],
    nodes: 2,
    ramMb: 65_536,
    gpuType: 'a100',
    gpusPerNode: 1,
  }))
  assert.ok(lines.includes('#PBS -q normal'))
  assert.ok(lines.includes('#PBS -l select=2:ncpus=16:mem=65536mb:ngpus=1'))
  assert.ok(lines.includes('#PBS -l walltime=24:00:00'))
  const summary = limitsSummary(cat, plan({ scheduler: 'pbs', queues: ['normal', 'workq'] }))
  assert.ok(summary.some((line) => line.includes('Queue normal')))
})
