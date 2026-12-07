import assert from 'node:assert/strict'
import test from 'node:test'

import { parseQueueProbe } from '../lib/probe.js'
import { defaultPlan, effectiveLimits, validatePlanValues } from '../lib/limits.js'
import { directivesFor, planContextText } from '../lib/directives.js'

const SLURM = [
  '__DSH_QUEUE_BEGIN__',
  '@@SYS\tslurm\tlogin1',
  '@@CMD\tslurm.version\t0',
  'slurm 23.11.4',
  '@@END',
  '@@CMD\tslurm.partitions\t0',
  'PartitionName=debug Default=YES MaxTime=86400 MaxNodes=4 MaxCPUsPerNode=32 MaxMemPerNode=128000M State=UP',
  '@@END',
  '@@CMD\tslurm.nodes\t0',
  'debug*|n1|idle|0/32/0/32|128000|128000|(null)',
  'debug*|n2|mixed|16/16/0/32|128000|64000|gpu:a100:4(S:0-1)',
  '@@END',
  '@@CMD\tslurm.info\t0',
  'debug*|up|1-00:00:00|2|idle|32|128000|gpu:a100:4',
  '@@END',
  '__DSH_QUEUE_END__',
].join('\n')

const PBS = [
  '__DSH_QUEUE_BEGIN__',
  '@@SYS\tpbs\tlogin2',
  '@@CMD\tpbs.version\t0',
  'PBS Pro 20.0.1',
  '@@END',
  '@@CMD\tpbs.queues\t0',
  'Queue: workq',
  '    enabled = True',
  '    started = True',
  '    resources_max.ncpus = 64',
  '    resources_max.mem = 256gb',
  '    resources_max.walltime = 48:00:00',
  '    resources_max.nodes = 2',
  'Queue: debug',
  '    enabled = False',
  '    started = False',
  '@@END',
  '@@CMD\tpbs.nodes\t0',
  'node1',
  '    state = free',
  '    resources_available.ncpus = 64',
  '    resources_available.mem = 256gb',
  'node2',
  '    state = job-exclusive',
  '    resources_available.ncpus = 64',
  '    resources_available.mem = 256gb',
  '    resources_available.ngpus = 4',
  '    resources_available.gpu_model = a100',
  '@@END',
  '__DSH_QUEUE_END__',
].join('\n')

test('Slurm probe output feeds a valid default plan and directives', () => {
  const catalog = parseQueueProbe(SLURM)
  assert.equal(catalog.scheduler, 'slurm')
  assert.equal(catalog.label, 'Slurm')
  assert.equal(catalog.version, 'slurm 23.11.4')
  assert.equal(catalog.queues.length, 1)
  assert.equal(catalog.queues[0].name, 'debug')
  assert.equal(catalog.queues[0].maxWalltimeSeconds, 86_400)
  assert.equal(catalog.queues[0].maxCpusPerNode, 32)
  assert.equal(catalog.queues[0].nodesTotal, 2)
  assert.equal(catalog.queues[0].nodesMixed, 1)
  assert.deepEqual(catalog.gpus.map((gpu) => gpu.type), ['a100'])

  const plan = defaultPlan(catalog, 'localhost')
  assert.deepEqual(validatePlanValues(plan, catalog), [])
  assert.deepEqual(effectiveLimits(catalog, plan.queues).maxNodes, 4)

  const directives = directivesFor(catalog, {
    ...plan,
    nodes: 2,
    cpusPerNode: 16,
    gpuType: 'a100',
    gpusPerNode: 1,
    walltimeSeconds: 86_400,
  })
  assert.ok(directives.includes('#SBATCH --partition=debug'))
  assert.ok(directives.includes('#SBATCH --gres=gpu:a100:1'))
  assert.ok(directives.includes('#SBATCH --time=1-00:00:00'))
  assert.match(planContextText(catalog, plan, 'localhost'), /Scheduler: Slurm/)
})

test('PBS probe output keeps a down queue and the per-node limits', () => {
  const catalog = parseQueueProbe(PBS)
  assert.equal(catalog.scheduler, 'pbs')
  assert.equal(catalog.flavor, 'pbspro')
  assert.equal(catalog.version, 'PBS Pro 20.0.1')
  const workq = catalog.queues.find((queue) => queue.name === 'workq')
  const debug = catalog.queues.find((queue) => queue.name === 'debug')
  assert.equal(workq.state, 'up')
  assert.equal(debug.state, 'down')
  assert.equal(workq.maxCpus, 64)
  assert.equal(workq.maxMemMb, 262_144)
  assert.equal(workq.maxMemMbPerNode, 262_144)
  assert.equal(workq.maxWalltimeSeconds, 172_800)
  assert.equal(workq.maxNodes, 2)
  assert.equal(workq.nodesTotal, 2)
  assert.equal(catalog.pool.length, 2)
  assert.deepEqual(catalog.gpus.map((gpu) => gpu.type), ['a100'])

  const plan = defaultPlan(catalog, 'localhost')
  assert.deepEqual(validatePlanValues(plan, catalog), [])

  const downPlan = { ...plan, queues: ['debug'] }
  const errors = validatePlanValues(downPlan, catalog)
  assert.ok(errors.some((error) => /down/.test(error.message)))

  const tooMuchRam = validatePlanValues({ ...plan, nodes: 2, ramMb: 200_000 }, catalog)
  assert.ok(tooMuchRam.some((error) => /per job/.test(error.message)))
})
