export type Alert = {
  id: string
  message: string
}

export type ActorRow = {
  atespace: string
  name: string
  template: string
  state: string
  workerPod: string
  crashMessage: string
}

export type TemplateRow = {
  atespace: string
  name: string
  goldenTag: string
  goldenError: string
}

export type WorkerRow = {
  name: string
  pool: string
  namespace: string
  pod: string
  nodeName: string
  state: string
  sandboxClass: string
  cpuAllocated: number
  cpuCapacity: number
  memoryAllocated: number
  memoryCapacity: number
  actorsAllocated: number
  actorsCapacity: number
}

export type WorkerTopRow = {
  namespace: string
  pod: string
  cpu: string
  memory: string
}

export type CapacitySum = {
  cpuAllocated: number
  cpuCapacity: number
  cpuFree: number
  memoryAllocated: number
  memoryCapacity: number
  memoryFree: number
  actorsAllocated: number
  actorsCapacity: number
  actorsFree: number
}

export type ControlPlaneRow = {
  name: string
  ready: number
  desired: number
}

export type WorkerPoolRow = {
  namespace: string
  name: string
  desired: number
  ready: number
  sandboxClass: string
  sandboxConfig: string
}

export type NodeRow = {
  name: string
  ready: boolean
  cpuAllocatable: number
  cpuUsed: number | null
  memoryAllocatable: number
  memoryUsed: number | null
  hostsWorkers: boolean
}

export type WorkerSnapshotRow = WorkerRow & {
  liveCpu: string | null
  liveMemory: string | null
}

export type SnapshotError = {
  section: string
  message: string
}

export type StatsSnapshot = {
  context: string
  cluster: string
  substrateVersion: string
  collectedAt: string
  controlPlane: ControlPlaneRow[]
  workerPools: WorkerPoolRow[]
  actors: ActorRow[]
  workers: WorkerSnapshotRow[]
  templates: TemplateRow[]
  nodes: NodeRow[]
  alerts: { crashedActors: Alert[]; failedTemplates: Alert[] }
  errors: SnapshotError[]
}

import {
  alertsFrom,
  parseActors,
  parseApiServerImage,
  parseControlPlane,
  parseNodeTop,
  parseNodes,
  parseTemplates,
  parseWorkerPools,
  parseWorkerTop,
  parseWorkers,
  versionFromImage
} from './parse.ts'
import { CLI_TIMEOUT_MS, type CliRunner } from './run.ts'

function cliError(err: unknown): { code?: string; message: string } {
  if (err && typeof err === 'object') {
    const rec = err as { code?: string; message?: string }
    return { code: rec.code, message: rec.message ?? String(err) }
  }
  return { message: String(err) }
}

function isAte(args: string[]): boolean {
  return args[0] === 'ate'
}

function missingBinaryMessage(bin: string, args: string[]): string {
  if (bin === 'kubectl' && isAte(args)) return 'kubectl ate is missing'
  if (bin === 'kubectl') return 'kubectl is missing'
  return `${bin} is missing`
}

function looksLikeAteMissing(stderr: string): boolean {
  const text = stderr.toLowerCase()
  return text.includes('unknown command "ate"') || text.includes('kubectl-ate') && text.includes('not found')
}

async function runOrThrow(
  run: CliRunner,
  bin: string,
  args: string[]
): Promise<{ stdout: string; stderr: string; code: number }> {
  try {
    return await run(bin, args, CLI_TIMEOUT_MS)
  } catch (err) {
    const info = cliError(err)
    if (info.code === 'ENOENT') {
      throw new Error(`${missingBinaryMessage(bin, args)}: ${info.message}`)
    }
    throw new Error(info.message)
  }
}

function fail(label: string, stderr: string, stdout: string): never {
  const detail = (stderr || stdout).trim()
  throw new Error(detail ? `${label}: ${detail}` : label)
}

function classifyFailure(stderr: string, stdout: string, fallback: string): string {
  const text = `${stderr}\n${stdout}`.toLowerCase()
  if (
    text.includes('connection to the server') ||
    text.includes('unable to connect') ||
    text.includes('connection refused') ||
    text.includes('i/o timeout') ||
    text.includes('no such host') ||
    text.includes('network is unreachable')
  ) {
    return 'cluster unreachable'
  }
  if (text.includes('forbidden') || text.includes('permission denied') || text.includes('unauthorized')) {
    return 'permission denied'
  }
  if (text.includes('namespaces "ate-system" not found') || text.includes('deployments.apps "ate-api-server" not found')) {
    return 'ate-system / Substrate not installed'
  }
  return fallback
}

function failClassified(fallback: string, stderr: string, stdout: string): never {
  fail(classifyFailure(stderr, stdout, fallback), stderr, stdout)
}

function parseJson(stdout: string, label: string): unknown {
  try {
    return JSON.parse(stdout)
  } catch {
    throw new Error(`${label}: invalid JSON`)
  }
}

export async function collectSnapshot(run: CliRunner): Promise<StatsSnapshot> {
  const contextResult = await runOrThrow(run, 'kubectl', ['config', 'current-context'])
  if (contextResult.code !== 0) fail('kubeconfig current-context', contextResult.stderr, contextResult.stdout)
  const context = contextResult.stdout.trim()
  if (!context) throw new Error('kubeconfig current-context is empty')

  const clusterResult = await runOrThrow(run, 'kubectl', [
    'config',
    'view',
    '--minify',
    '-o',
    'jsonpath={.clusters[0].name}'
  ])
  if (clusterResult.code !== 0) failClassified('cluster unreachable', clusterResult.stderr, clusterResult.stdout)
  const cluster = clusterResult.stdout.trim()

  const apiResult = await runOrThrow(run, 'kubectl', ['-n', 'ate-system', 'get', 'deploy', 'ate-api-server', '-o', 'json'])
  if (apiResult.code !== 0) failClassified('ate-system / Substrate not installed', apiResult.stderr, apiResult.stdout)

  const runPartial = async (bin: string, args: string[]) => {
    try {
      return await runOrThrow(run, bin, args)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (/kubectl(?: ate)? is missing/.test(message)) throw err
      return { stdout: '', stderr: message, code: 1 }
    }
  }

  const [planeResult, poolsResult, actorsResult, workersResult, templatesResult, topWorkersResult, nodesResult, topNodesResult] =
    await Promise.all([
      runOrThrow(run, 'kubectl', ['-n', 'ate-system', 'get', 'deploy,ds,sts', '-o', 'json']),
      runOrThrow(run, 'kubectl', ['get', 'workerpools.ate.dev', '-A', '-o', 'json']),
      runOrThrow(run, 'kubectl', ['ate', 'get', 'actors', '-A', '-o', 'json']),
      runOrThrow(run, 'kubectl', ['ate', 'get', 'workers', '-o', 'json']),
      runOrThrow(run, 'kubectl', ['ate', 'get', 'actor-templates', '-A', '-o', 'json']),
      runPartial('kubectl', ['ate', 'top', 'workers', '-o', 'json']),
      runOrThrow(run, 'kubectl', ['get', 'nodes', '-o', 'json']),
      runPartial('kubectl', ['top', 'nodes', '--no-headers'])
    ])

  for (const [label, result, ate] of [
    ['control plane', planeResult, false],
    ['workerpools', poolsResult, false],
    ['kubectl ate get actors', actorsResult, true],
    ['kubectl ate get workers', workersResult, true],
    ['kubectl ate get actor-templates', templatesResult, true],
    ['nodes', nodesResult, false]
  ] as const) {
    if (result.code !== 0) {
      if (ate && looksLikeAteMissing(result.stderr)) {
        throw new Error(`kubectl ate is missing: ${result.stderr.trim()}`)
      }
      failClassified(label, result.stderr, result.stdout)
    }
  }

  const errors: SnapshotError[] = []
  const actors = parseActors(parseJson(actorsResult.stdout, 'actors'))
  const templates = parseTemplates(parseJson(templatesResult.stdout, 'templates'))
  const workerRows = parseWorkers(parseJson(workersResult.stdout, 'workers'))

  let topRows = parseWorkerTop({ workers: [] })
  if (topWorkersResult.code !== 0) {
    if (looksLikeAteMissing(topWorkersResult.stderr)) {
      throw new Error(`kubectl ate is missing: ${topWorkersResult.stderr.trim()}`)
    }
    errors.push({ section: 'workerUsage', message: (topWorkersResult.stderr || topWorkersResult.stdout).trim() })
  } else {
    topRows = parseWorkerTop(parseJson(topWorkersResult.stdout, 'top workers'))
  }
  const topByPod = new Map(topRows.map((row) => [`${row.namespace}/${row.pod}`, row]))
  const workers = workerRows.map((worker) => {
    const top = topByPod.get(`${worker.namespace}/${worker.pod}`)
    return {
      ...worker,
      liveCpu: top ? top.cpu : null,
      liveMemory: top ? top.memory : null
    }
  })
  if (
    workers.length > 0 &&
    topWorkersResult.code === 0 &&
    workers.every((worker) => !worker.liveCpu || worker.liveCpu === 'metrics unavailable')
  ) {
    errors.push({ section: 'workerUsage', message: 'metrics unavailable' })
  }

  const nodeBases = parseNodes(parseJson(nodesResult.stdout, 'nodes'))
  let nodeUsage = new Map<string, { cpuUsed: number; memoryUsed: number }>()
  if (topNodesResult.code !== 0) {
    errors.push({ section: 'nodeUsage', message: (topNodesResult.stderr || topNodesResult.stdout).trim() || 'metrics not available' })
  } else {
    nodeUsage = parseNodeTop(topNodesResult.stdout)
  }

  const workerNodes = new Set(workerRows.map((worker) => worker.nodeName).filter(Boolean))
  const selectedNodes =
    workerRows.length === 0 ? nodeBases : nodeBases.filter((node) => workerNodes.has(node.name))
  const nodes = selectedNodes.map((node) => {
    const used = nodeUsage.get(node.name)
    return {
      ...node,
      cpuUsed: topNodesResult.code !== 0 ? null : (used?.cpuUsed ?? null),
      memoryUsed: topNodesResult.code !== 0 ? null : (used?.memoryUsed ?? null),
      hostsWorkers: workerRows.length === 0 ? false : workerNodes.has(node.name)
    }
  })

  return {
    context,
    cluster,
    substrateVersion: versionFromImage(parseApiServerImage(parseJson(apiResult.stdout, 'ate-api-server'))),
    collectedAt: new Date().toISOString(),
    controlPlane: parseControlPlane(parseJson(planeResult.stdout, 'control plane')),
    workerPools: parseWorkerPools(parseJson(poolsResult.stdout, 'workerpools')),
    actors,
    workers,
    templates,
    nodes,
    alerts: alertsFrom(actors, templates),
    errors
  }
}
