import { test } from 'orca/testing'
import assert from 'node:assert/strict'
import { collectSnapshot } from './snapshot.ts'

const API_IMAGE =
  'ghcr.io/agent-substrate/substrate/ateapi:v1.0.0@sha256:2f1ee444b126b6e3620045b61d2a87507fb0f889da0249656c474ab59dc2beaf'

const NODE_NAME = 'gke-substrate01-default-pool-a7c7448c-07w9'

function fixture(key: string): { stdout: string; stderr: string; code: number } {
  if (key === 'kubectl config current-context') {
    return { stdout: 'gke_gold-mode-297211_us-east1-b_substrate01\n', stderr: '', code: 0 }
  }
  if (key.includes('config view --minify')) {
    return { stdout: 'gke_gold-mode-297211_us-east1-b_substrate01', stderr: '', code: 0 }
  }
  if (key.includes('get deploy ate-api-server')) {
    return {
      stdout: JSON.stringify({
        spec: { template: { spec: { containers: [{ name: 'ate-api-server', image: API_IMAGE }] } } },
        status: { readyReplicas: 2, replicas: 2 }
      }),
      stderr: '',
      code: 0
    }
  }
  if (key.includes('get deploy,ds,sts')) {
    return {
      stdout: JSON.stringify({
        items: [
          { kind: 'Deployment', metadata: { name: 'ate-api-server' }, spec: { replicas: 2 }, status: { readyReplicas: 2, replicas: 2 } },
          { kind: 'DaemonSet', metadata: { name: 'atelet' }, status: { numberReady: 1, desiredNumberScheduled: 1 } },
          { kind: 'StatefulSet', metadata: { name: 'postgres' }, spec: { replicas: 1 }, status: { readyReplicas: 1, replicas: 1 } }
        ]
      }),
      stderr: '',
      code: 0
    }
  }
  if (key.includes('workerpools.ate.dev')) {
    return { stdout: JSON.stringify({ apiVersion: 'v1', items: [], kind: 'List' }), stderr: '', code: 0 }
  }
  if (key.includes('ate get actors') || key.includes('ate get workers') || key.includes('ate get actor-templates')) {
    return { stdout: '{}\n', stderr: 'Warning: no --token-file given\n', code: 0 }
  }
  if (key.includes('ate top workers')) {
    return { stdout: '{\n  "workers": null\n}\n', stderr: '', code: 0 }
  }
  if (key.includes('get nodes')) {
    return {
      stdout: JSON.stringify({
        items: [
          {
            metadata: { name: NODE_NAME },
            status: {
              allocatable: { cpu: '3920m', memory: '6168476Ki' },
              conditions: [{ type: 'Ready', status: 'True' }]
            }
          }
        ]
      }),
      stderr: '',
      code: 0
    }
  }
  if (key.includes('top nodes')) {
    return { stdout: `${NODE_NAME}   510m   13%   3038Mi   50%\n`, stderr: '', code: 0 }
  }
  return { stdout: '', stderr: `unexpected command: ${key}`, code: 1 }
}

test('node top failure keeps node list', async () => {
  const run = async (bin: string, args: string[]) => {
    const key = [bin, ...args].join(' ')
    if (key.includes('top nodes')) return { stdout: '', stderr: 'metrics not available', code: 1 }
    return fixture(key)
  }
  const snap = await collectSnapshot(run)
  assert.equal(snap.nodes.length, 1)
  assert.equal(snap.nodes[0].cpuUsed, null)
  assert.equal(snap.errors.some((e: { section: string }) => e.section === 'nodeUsage'), true)
})

test('unreachable cluster is not labeled substrate missing', async () => {
  const run = async (bin: string, args: string[]) => {
    const key = [bin, ...args].join(' ')
    if (key.includes('ate-api-server')) {
      return {
        stdout: '',
        stderr: 'The connection to the server 127.0.0.1:53456 was refused - did you specify the right host or port?',
        code: 1
      }
    }
    return fixture(key)
  }
  await assert.rejects(() => collectSnapshot(run), /unreachable|connection to the server/i)
  await assert.rejects(() => collectSnapshot(run), (err: Error) => {
    assert.equal(/Substrate not installed/i.test(err.message), false)
    return true
  })
})

test('top nodes timeout keeps node list', async () => {
  const run = async (bin: string, args: string[]) => {
    const key = [bin, ...args].join(' ')
    if (key.includes('top nodes')) {
      throw new Error('kubectl top nodes --no-headers timed out after 15000ms')
    }
    return fixture(key)
  }
  const snap = await collectSnapshot(run)
  assert.equal(snap.nodes.length, 1)
  assert.equal(snap.nodes[0].cpuUsed, null)
  assert.equal(snap.errors.some((e: { section: string }) => e.section === 'nodeUsage'), true)
})

test('worker metrics unavailable is a partial error', async () => {
  const run = async (bin: string, args: string[]) => {
    const key = [bin, ...args].join(' ')
    if (key.includes('ate get workers')) {
      return {
        stdout: JSON.stringify({
          workers: [{
            metadata: { name: 'w1' },
            workerPool: 'counter',
            workerNamespace: 'ate-demo-counter',
            workerPod: 'counter-abc',
            nodeName: NODE_NAME,
            status: {
              state: 'WORKER_STATE_ACTIVE',
              capacity: { cpuMillicores: 2000, memoryBytes: 1000, actors: 10 },
              allocated: { cpuMillicores: 500, memoryBytes: 200, actors: 2 },
              sandboxClasses: [{ sandboxClass: 'gvisor' }]
            }
          }]
        }),
        stderr: '',
        code: 0
      }
    }
    if (key.includes('ate top workers')) {
      return {
        stdout: JSON.stringify({
          workers: [{
            namespace: 'ate-demo-counter',
            pod: 'counter-abc',
            cpu: 'metrics unavailable',
            memory: 'metrics unavailable'
          }]
        }),
        stderr: '',
        code: 0
      }
    }
    return fixture(key)
  }
  const snap = await collectSnapshot(run)
  assert.equal(snap.workers.length, 1)
  assert.equal(snap.errors.some((e: { section: string }) => e.section === 'workerUsage'), true)
})

test('missing kubectl ate is a fatal error', async () => {
  const run = async (bin: string, args: string[]) => {
    if (bin === 'kubectl' && args[0] === 'ate') {
      throw Object.assign(new Error('spawn kubectl ENOENT'), { code: 'ENOENT' })
    }
    const key = [bin, ...args].join(' ')
    return fixture(key)
  }
  await assert.rejects(() => collectSnapshot(run), /kubectl ate/)
})
