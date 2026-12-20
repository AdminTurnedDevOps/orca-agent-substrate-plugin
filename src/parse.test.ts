import { test } from 'orca/testing'
import assert from 'node:assert/strict'
import { parseActors, parseTemplates, alertsFrom, parseWorkers, parseWorkerTop, sumCapacity } from './parse.ts'

test('empty actor list json is {}', () => {
  assert.deepEqual(parseActors({}), [])
})

test('crashed actor becomes an alert', () => {
  const actors = parseActors({
    actors: [{
      metadata: { atespace: 'ate-demo-counter', name: 'my-counter-1' },
      actorTemplate: { atespace: 'ate-demo-counter', name: 'counter' },
      status: { state: 'ACTOR_STATE_CRASHED', crash: { message: 'wakeup probe failed' } }
    }]
  })
  const alerts = alertsFrom(actors, [])
  assert.equal(alerts.crashedActors[0].id, 'ate-demo-counter/my-counter-1')
  assert.equal(alerts.crashedActors[0].message, 'wakeup probe failed')
})

test('golden template error becomes an alert', () => {
  const templates = parseTemplates({
    actorTemplates: [{
      metadata: { atespace: 'ate-demo-counter', name: 'counter' },
      status: { goldenSnapshotStatus: { errorMessage: 'snapshot upload timed out' } }
    }]
  })
  const alerts = alertsFrom([], templates)
  assert.equal(alerts.failedTemplates[0].id, 'ate-demo-counter/counter')
  assert.equal(alerts.failedTemplates[0].message, 'snapshot upload timed out')
})

test('empty workers json is {}', () => {
  assert.deepEqual(parseWorkers({}), [])
})

test('free cpu is capacity minus allocated', () => {
  const workers = parseWorkers({
    workers: [{
      metadata: { name: 'w1' },
      workerPool: 'counter',
      workerNamespace: 'ate-demo-counter',
      workerPod: 'counter-abc',
      nodeName: 'node-a',
      status: {
        state: 'WORKER_STATE_ACTIVE',
        capacity: { cpuMillicores: 2000, memoryBytes: 1000, actors: 10 },
        allocated: { cpuMillicores: 500, memoryBytes: 200, actors: 2 },
        sandboxClasses: [{ sandboxClass: 'gvisor' }]
      }
    }]
  })
  const sum = sumCapacity(workers)
  assert.equal(sum.cpuFree, 1500)
  assert.equal(sum.memoryFree, 800)
  assert.equal(sum.actorsFree, 8)
})

test('top workers null list is empty', () => {
  assert.deepEqual(parseWorkerTop({ workers: null }), [])
})
