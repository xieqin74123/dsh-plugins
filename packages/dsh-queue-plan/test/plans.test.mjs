import assert from 'node:assert/strict'
import test from 'node:test'

import { commitPlan, planApplies, planFor } from '../lib/plans.js'

function plan(targetKey, overrides = {}) {
  return {
    enabled: true,
    scheduler: 'slurm',
    queues: ['normal'],
    nodes: 1,
    cpusPerNode: 8,
    ramMb: 16_384,
    gpuType: '',
    gpusPerNode: 0,
    walltimeSeconds: 86_400,
    arrayMode: 'none',
    arraySize: 1,
    arrayGapSeconds: 300,
    targetKey,
    ...overrides,
  }
}

test('a session keeps one plan per target', () => {
  let state = { plans: {} }
  state.plans = commitPlan(state, plan('host:gpu-pro6000', { cpusPerNode: 32 }))
  state.plans = commitPlan(state, plan('host:cpu-group', { queues: ['8488C'], cpusPerNode: 48 }))

  assert.equal(planFor(state, 'host:gpu-pro6000').cpusPerNode, 32)
  assert.equal(planFor(state, 'host:cpu-group').cpusPerNode, 48)
  assert.equal(planFor(state, 'host:spark'), null)

  const off = plan('host:spark', { enabled: false, scheduler: 'none' })
  state.plans = commitPlan(state, off)
  assert.equal(planFor(state, 'host:spark').enabled, false)
  assert.equal(planFor(state, 'host:gpu-pro6000').cpusPerNode, 32, 'other targets keep their plan')
  assert.equal(planFor(state, 'host:cpu-group').queues[0], '8488C')

  // Switching back simply reads the same key again.
  assert.equal(planFor(state, 'host:gpu-pro6000').targetKey, 'host:gpu-pro6000')
})

test('a plan applies only on its target and scheduler', () => {
  const slurmPlan = plan('host:gpu-pro6000')
  assert.equal(planApplies(slurmPlan, 'host:gpu-pro6000', 'slurm'), true)
  assert.equal(planApplies(slurmPlan, 'host:gpu-pro6000', undefined), true)
  assert.equal(planApplies(slurmPlan, 'host:cpu-group', 'slurm'), false)
  assert.equal(planApplies(slurmPlan, 'host:gpu-pro6000', 'pbs'), false)
  assert.equal(planApplies(null, 'host:gpu-pro6000', 'slurm'), false)

  const offPlan = plan('host:ly-pc', { enabled: false, scheduler: 'none' })
  assert.equal(planApplies(offPlan, 'host:ly-pc', 'slurm'), true)
  assert.equal(planApplies(offPlan, 'host:other', 'slurm'), false)

  const offSlurm = plan('host:ly-pc', { enabled: false, scheduler: 'slurm' })
  assert.equal(planApplies(offSlurm, 'host:ly-pc', 'pbs'), true, 'off applies even if the scheduler changed')
  assert.equal(planApplies(offSlurm, 'host:ly-pc', 'none'), true)
})

test('commitPlan does not mutate the previous table', () => {
  const first = { plans: { 'host:a': plan('host:a') } }
  const next = commitPlan(first, plan('host:b'))
  assert.equal(Object.keys(first.plans).length, 1)
  assert.equal(Object.keys(next).length, 2)
  assert.notEqual(next, first.plans)
})
