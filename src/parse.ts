import type {
  ActorRow,
  Alert,
  CapacitySum,
  ControlPlaneRow,
  NodeRow,
  TemplateRow,
  WorkerPoolRow,
  WorkerRow,
  WorkerTopRow
} from './snapshot.ts'

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  return null
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function asNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value !== '') {
    const n = Number(value)
    return Number.isFinite(n) ? n : 0
  }
  return 0
}

function listField(json: unknown, key: string): unknown[] {
  const rec = asRecord(json)
  if (!rec) return []
  const list = rec[key]
  return Array.isArray(list) ? list : []
}

export function parseActors(json: unknown): ActorRow[] {
  return listField(json, 'actors').map((item) => {
    const rec = asRecord(item) ?? {}
    const metadata = asRecord(rec.metadata) ?? {}
    const actorTemplate = asRecord(rec.actorTemplate) ?? {}
    const status = asRecord(rec.status) ?? {}
    const crash = asRecord(status.crash) ?? {}
    const assignment = asRecord(status.workerAssignment) ?? {}
    return {
      atespace: asString(metadata.atespace),
      name: asString(metadata.name),
      template: asString(actorTemplate.atespace) && asString(actorTemplate.name)
        ? `${asString(actorTemplate.atespace)}/${asString(actorTemplate.name)}`
        : asString(actorTemplate.name),
      state: asString(status.state),
      workerPod: asString(assignment.workerPod),
      crashMessage: asString(crash.message)
    }
  })
}

export function parseTemplates(json: unknown): TemplateRow[] {
  return listField(json, 'actorTemplates').map((item) => {
    const rec = asRecord(item) ?? {}
    const metadata = asRecord(rec.metadata) ?? {}
    const status = asRecord(rec.status) ?? {}
    const golden = asRecord(status.goldenSnapshotStatus) ?? {}
    const goldenTag = asRecord(golden.goldenTag) ?? {}
    return {
      atespace: asString(metadata.atespace),
      name: asString(metadata.name),
      goldenTag: asString(goldenTag.name),
      goldenError: asString(golden.errorMessage)
    }
  })
}

export function alertsFrom(
  actors: ActorRow[],
  templates: TemplateRow[]
): { crashedActors: Alert[]; failedTemplates: Alert[] } {
  const crashedActors = actors
    .filter((actor) => actor.state === 'ACTOR_STATE_CRASHED')
    .map((actor) => ({
      id: `${actor.atespace}/${actor.name}`,
      message: actor.crashMessage
    }))
  const failedTemplates = templates
    .filter((template) => template.goldenError !== '')
    .map((template) => ({
      id: `${template.atespace}/${template.name}`,
      message: template.goldenError
    }))
  return { crashedActors, failedTemplates }
}

export function parseWorkers(json: unknown): WorkerRow[] {
  return listField(json, 'workers').map((item) => {
    const rec = asRecord(item) ?? {}
    const metadata = asRecord(rec.metadata) ?? {}
    const status = asRecord(rec.status) ?? {}
    const capacity = asRecord(status.capacity) ?? {}
    const allocated = asRecord(status.allocated) ?? {}
    const classes = Array.isArray(status.sandboxClasses) ? status.sandboxClasses : []
    const firstClass = asRecord(classes[0]) ?? {}
    return {
      name: asString(metadata.name),
      pool: asString(rec.workerPool),
      namespace: asString(rec.workerNamespace),
      pod: asString(rec.workerPod),
      nodeName: asString(rec.nodeName),
      state: asString(status.state),
      sandboxClass: asString(firstClass.sandboxClass),
      cpuAllocated: asNumber(allocated.cpuMillicores),
      cpuCapacity: asNumber(capacity.cpuMillicores),
      memoryAllocated: asNumber(allocated.memoryBytes),
      memoryCapacity: asNumber(capacity.memoryBytes),
      actorsAllocated: asNumber(allocated.actors),
      actorsCapacity: asNumber(capacity.actors)
    }
  })
}

export function parseWorkerTop(json: unknown): WorkerTopRow[] {
  return listField(json, 'workers').map((item) => {
    const rec = asRecord(item) ?? {}
    return {
      namespace: asString(rec.namespace),
      pod: asString(rec.pod),
      cpu: asString(rec.cpu),
      memory: asString(rec.memory)
    }
  })
}

export function sumCapacity(workers: WorkerRow[]): CapacitySum {
  const sum = workers.reduce(
    (acc, worker) => {
      acc.cpuAllocated += worker.cpuAllocated
      acc.cpuCapacity += worker.cpuCapacity
      acc.memoryAllocated += worker.memoryAllocated
      acc.memoryCapacity += worker.memoryCapacity
      acc.actorsAllocated += worker.actorsAllocated
      acc.actorsCapacity += worker.actorsCapacity
      return acc
    },
    {
      cpuAllocated: 0,
      cpuCapacity: 0,
      memoryAllocated: 0,
      memoryCapacity: 0,
      actorsAllocated: 0,
      actorsCapacity: 0
    }
  )
  return {
    ...sum,
    cpuFree: sum.cpuCapacity - sum.cpuAllocated,
    memoryFree: sum.memoryCapacity - sum.memoryAllocated,
    actorsFree: sum.actorsCapacity - sum.actorsAllocated
  }
}

export function versionFromImage(image: string): string {
  const at = image.indexOf('@')
  const withoutDigest = at === -1 ? image : image.slice(0, at)
  const colon = withoutDigest.lastIndexOf(':')
  return colon === -1 ? '' : withoutDigest.slice(colon + 1)
}

export function parseApiServerImage(json: unknown): string {
  const rec = asRecord(json) ?? {}
  const spec = asRecord(rec.spec) ?? {}
  const template = asRecord(spec.template) ?? {}
  const podSpec = asRecord(template.spec) ?? {}
  const containers = Array.isArray(podSpec.containers) ? podSpec.containers : []
  for (const container of containers) {
    const c = asRecord(container) ?? {}
    const image = asString(c.image)
    if (image) return image
  }
  return ''
}

export function parseControlPlane(json: unknown): ControlPlaneRow[] {
  const rec = asRecord(json) ?? {}
  const items = Array.isArray(rec.items) ? rec.items : []
  return items.map((item) => {
    const obj = asRecord(item) ?? {}
    const metadata = asRecord(obj.metadata) ?? {}
    const spec = asRecord(obj.spec) ?? {}
    const status = asRecord(obj.status) ?? {}
    const kind = asString(obj.kind)
    let ready = 0
    let desired = 0
    if (kind === 'DaemonSet') {
      ready = asNumber(status.numberReady)
      desired = asNumber(status.desiredNumberScheduled)
    } else {
      ready = asNumber(status.readyReplicas)
      desired = asNumber(spec.replicas ?? status.replicas)
    }
    return { name: asString(metadata.name), ready, desired }
  })
}

export function parseWorkerPools(json: unknown): WorkerPoolRow[] {
  const rec = asRecord(json) ?? {}
  const items = Array.isArray(rec.items) ? rec.items : []
  return items.map((item) => {
    const obj = asRecord(item) ?? {}
    const metadata = asRecord(obj.metadata) ?? {}
    const spec = asRecord(obj.spec) ?? {}
    const status = asRecord(obj.status) ?? {}
    const specClasses = Array.isArray(spec.sandboxClasses) ? spec.sandboxClasses : []
    const statusClasses = Array.isArray(status.sandboxClasses) ? status.sandboxClasses : []
    const specClass = asRecord(specClasses[0]) ?? {}
    const statusClass = asRecord(statusClasses[0]) ?? {}
    const specConfig = asRecord(specClass.configRef) ?? {}
    const statusConfig = asRecord(statusClass.configRef) ?? {}
    return {
      namespace: asString(metadata.namespace),
      name: asString(metadata.name),
      desired: asNumber(spec.replicas),
      ready: asNumber(status.readyReplicas),
      sandboxClass: asString(specClass.name) || asString(statusClass.name),
      sandboxConfig: asString(statusConfig.name) || asString(specConfig.name)
    }
  })
}

export function parseCpuMillicores(quantity: string): number {
  if (!quantity) return 0
  if (quantity.endsWith('n')) return Number(quantity.slice(0, -1)) / 1_000_000
  if (quantity.endsWith('u')) return Number(quantity.slice(0, -1)) / 1_000
  if (quantity.endsWith('m')) return Number(quantity.slice(0, -1))
  const n = Number(quantity)
  return Number.isFinite(n) ? n * 1000 : 0
}

export function parseMemoryBytes(quantity: string): number {
  if (!quantity) return 0
  const match = quantity.match(/^([0-9.]+)([KMGTPE]i?)?$/)
  if (!match) return 0
  const value = Number(match[1])
  const unit = match[2] ?? ''
  const binary: Record<string, number> = {
    Ki: 1024,
    Mi: 1024 ** 2,
    Gi: 1024 ** 3,
    Ti: 1024 ** 4,
    Pi: 1024 ** 5,
    Ei: 1024 ** 6
  }
  const decimal: Record<string, number> = {
    K: 1000,
    M: 1000 ** 2,
    G: 1000 ** 3,
    T: 1000 ** 4,
    P: 1000 ** 5,
    E: 1000 ** 6
  }
  if (!unit) return value
  const mul = binary[unit] ?? decimal[unit] ?? 1
  return value * mul
}

export function parseNodes(json: unknown): Omit<NodeRow, 'cpuUsed' | 'memoryUsed' | 'hostsWorkers'>[] {
  const rec = asRecord(json) ?? {}
  const items = Array.isArray(rec.items) ? rec.items : []
  return items.map((item) => {
    const obj = asRecord(item) ?? {}
    const metadata = asRecord(obj.metadata) ?? {}
    const status = asRecord(obj.status) ?? {}
    const allocatable = asRecord(status.allocatable) ?? {}
    const conditions = Array.isArray(status.conditions) ? status.conditions : []
    const ready = conditions.some((condition) => {
      const c = asRecord(condition) ?? {}
      return c.type === 'Ready' && c.status === 'True'
    })
    return {
      name: asString(metadata.name),
      ready,
      cpuAllocatable: parseCpuMillicores(asString(allocatable.cpu)),
      memoryAllocatable: parseMemoryBytes(asString(allocatable.memory))
    }
  })
}

export function parseNodeTop(stdout: string): Map<string, { cpuUsed: number; memoryUsed: number }> {
  const usage = new Map<string, { cpuUsed: number; memoryUsed: number }>()
  for (const line of stdout.split('\n')) {
    const cols = line.trim().split(/\s+/)
    if (cols.length < 4) continue
    usage.set(cols[0], {
      cpuUsed: parseCpuMillicores(cols[1]),
      memoryUsed: parseMemoryBytes(cols[3])
    })
  }
  return usage
}
