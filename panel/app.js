const REQUEST_TIMEOUT_MS = 120000

const alertsEl = document.getElementById('alerts')
const contextEl = document.getElementById('context')
const metaEl = document.getElementById('meta')
const fatalEl = document.getElementById('fatal')
const summaryEl = document.getElementById('summary')
const chartsEl = document.getElementById('charts')
const tablesEl = document.getElementById('tables')
const refreshBtn = document.getElementById('refresh')
const tabsEl = document.getElementById('tabs')

let currentTab = 'actors'
let lastSnapshot = null

function text(value) {
  return value == null || value === '' ? '—' : String(value)
}

function shortState(state) {
  return String(state || '').replace(/^ACTOR_STATE_/, '').replace(/^WORKER_STATE_/, '')
}

function formatCpu(millicores) {
  if (millicores == null) return '—'
  return `${millicores}m`
}

function formatMem(bytes) {
  if (bytes == null) return '—'
  const mi = bytes / (1024 * 1024)
  if (mi >= 1024) return `${(mi / 1024).toFixed(1)}Gi`
  return `${Math.round(mi)}Mi`
}

function parseCpuString(value) {
  if (!value || value === 'metrics unavailable') return null
  if (value.endsWith('m')) return Number(value.slice(0, -1))
  const n = Number(value)
  return Number.isFinite(n) ? n * 1000 : null
}

function parseMemString(value) {
  if (!value || value === 'metrics unavailable') return null
  const match = String(value).match(/^([0-9.]+)([KMGTPE]i?)?$/)
  if (!match) return null
  const n = Number(match[1])
  const unit = match[2] || ''
  const mul = { Ki: 1024, Mi: 1024 ** 2, Gi: 1024 ** 3, Ti: 1024 ** 4 }[unit] || 1
  return n * mul
}

function pct(used, total) {
  if (!total) return 0
  return Math.max(0, Math.min(100, (used / total) * 100))
}

function bar(label, used, total, usedText, totalText) {
  return `<div class="bar-row">
    <div class="bar-label"><span>${label}</span><span>${usedText} / ${totalText}</span></div>
    <div class="bar"><span style="width:${pct(used, total)}%"></span></div>
  </div>`
}

function errorFor(snap, section) {
  return (snap.errors || []).find((err) => err.section === section)
}

function renderAlerts(snap) {
  const crashed = snap.alerts?.crashedActors || []
  const failed = snap.alerts?.failedTemplates || []
  const items = [
    ...crashed.map((alert) => `Crashed actor ${alert.id}: ${alert.message || 'no crash message'}`),
    ...failed.map((alert) => `Failed golden template ${alert.id}: ${alert.message || 'no error message'}`)
  ]
  alertsEl.innerHTML = items.map((item) => `<div class="alert">${escapeHtml(item)}</div>`).join('')
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function actorCounts(actors) {
  const counts = { running: 0, suspended: 0, crashed: 0, other: 0 }
  for (const actor of actors) {
    if (actor.state === 'ACTOR_STATE_RUNNING') counts.running += 1
    else if (actor.state === 'ACTOR_STATE_SUSPENDED') counts.suspended += 1
    else if (actor.state === 'ACTOR_STATE_CRASHED') counts.crashed += 1
    else counts.other += 1
  }
  return counts
}

function renderSummary(snap) {
  const planeReady = (snap.controlPlane || []).reduce((n, row) => n + row.ready, 0)
  const planeDesired = (snap.controlPlane || []).reduce((n, row) => n + row.desired, 0)
  const poolsReady = (snap.workerPools || []).reduce((n, row) => n + row.ready, 0)
  const poolsDesired = (snap.workerPools || []).reduce((n, row) => n + row.desired, 0)
  const counts = actorCounts(snap.actors || [])
  const classes = [...new Set([
    ...(snap.workers || []).map((worker) => worker.sandboxClass).filter(Boolean),
    ...(snap.workerPools || []).map((pool) => pool.sandboxClass).filter(Boolean)
  ])]
  const configs = [...new Set((snap.workerPools || []).map((pool) => pool.sandboxConfig).filter(Boolean))]
  summaryEl.innerHTML = `
    <div class="card"><h2>Control plane</h2>${planeReady}/${planeDesired} ready</div>
    <div class="card"><h2>WorkerPools</h2>${poolsReady}/${poolsDesired} ready</div>
    <div class="card"><h2>Actors</h2>${counts.running} running · ${counts.suspended} suspended · ${counts.crashed} crashed · ${counts.other} other</div>
    <div class="card"><h2>Workers</h2>${(snap.workers || []).length} registered</div>
    <div class="card"><h2>Sandbox</h2>${classes.length ? escapeHtml(classes.join(', ')) : 'none yet'}${configs.length ? ` · ${escapeHtml(configs.join(', '))}` : ''}</div>
  `
}

function sumWorkers(workers) {
  return (workers || []).reduce(
    (acc, worker) => {
      acc.cpuAllocated += worker.cpuAllocated || 0
      acc.cpuCapacity += worker.cpuCapacity || 0
      acc.memoryAllocated += worker.memoryAllocated || 0
      acc.memoryCapacity += worker.memoryCapacity || 0
      acc.actorsAllocated += worker.actorsAllocated || 0
      acc.actorsCapacity += worker.actorsCapacity || 0
      const liveCpu = parseCpuString(worker.liveCpu)
      const liveMem = parseMemString(worker.liveMemory)
      if (liveCpu != null) acc.liveCpu += liveCpu
      if (liveMem != null) acc.liveMem += liveMem
      if (liveCpu != null || liveMem != null) acc.liveKnown += 1
      return acc
    },
    {
      cpuAllocated: 0,
      cpuCapacity: 0,
      memoryAllocated: 0,
      memoryCapacity: 0,
      actorsAllocated: 0,
      actorsCapacity: 0,
      liveCpu: 0,
      liveMem: 0,
      liveKnown: 0
    }
  )
}

function renderCharts(snap) {
  const sums = sumWorkers(snap.workers)
  const workerUsageError = errorFor(snap, 'workerUsage')
  const nodeUsageError = errorFor(snap, 'nodeUsage')
  const nodeCpuAlloc = (snap.nodes || []).reduce((n, node) => n + (node.cpuAllocatable || 0), 0)
  const nodeMemAlloc = (snap.nodes || []).reduce((n, node) => n + (node.memoryAllocatable || 0), 0)
  const nodeCpuUsed = (snap.nodes || []).reduce((n, node) => n + (node.cpuUsed || 0), 0)
  const nodeMemUsed = (snap.nodes || []).reduce((n, node) => n + (node.memoryUsed || 0), 0)
  const nodeLabel = (snap.workers || []).length === 0 ? 'Cluster nodes' : 'Worker nodes'

  chartsEl.innerHTML = `
    <div class="chart card">
      <h2>Worker reserved capacity</h2>
      ${bar('CPU', sums.cpuAllocated, sums.cpuCapacity, formatCpu(sums.cpuAllocated), formatCpu(sums.cpuCapacity))}
      ${bar('Memory', sums.memoryAllocated, sums.memoryCapacity, formatMem(sums.memoryAllocated), formatMem(sums.memoryCapacity))}
      ${bar('Actor slots', sums.actorsAllocated, sums.actorsCapacity, String(sums.actorsAllocated), String(sums.actorsCapacity))}
      <div class="muted">Free CPU ${formatCpu(sums.cpuCapacity - sums.cpuAllocated)} · free memory ${formatMem(sums.memoryCapacity - sums.memoryAllocated)} · free slots ${sums.actorsCapacity - sums.actorsAllocated}</div>
    </div>
    <div class="chart card">
      <h2>Worker live usage</h2>
      ${
        workerUsageError
          ? `<div class="failed">Failed: ${escapeHtml(workerUsageError.message)}</div>`
          : sums.liveKnown === 0
            ? '<div class="muted">none yet</div>'
            : `${bar('CPU', sums.liveCpu, sums.cpuCapacity, formatCpu(sums.liveCpu), formatCpu(sums.cpuCapacity))}
               ${bar('Memory', sums.liveMem, sums.memoryCapacity, formatMem(sums.liveMem), formatMem(sums.memoryCapacity))}`
      }
    </div>
    <div class="chart card">
      <h2>${nodeLabel} CPU / memory</h2>
      ${
        nodeUsageError
          ? `<div class="failed">Failed: ${escapeHtml(nodeUsageError.message)}</div>
             ${bar('CPU allocatable', nodeCpuAlloc, nodeCpuAlloc, formatCpu(nodeCpuAlloc), formatCpu(nodeCpuAlloc))}
             ${bar('Memory allocatable', nodeMemAlloc, nodeMemAlloc, formatMem(nodeMemAlloc), formatMem(nodeMemAlloc))}`
          : `${bar('CPU', nodeCpuUsed, nodeCpuAlloc, formatCpu(nodeCpuUsed), formatCpu(nodeCpuAlloc))}
             ${bar('Memory', nodeMemUsed, nodeMemAlloc, formatMem(nodeMemUsed), formatMem(nodeMemAlloc))}`
      }
    </div>
  `
}

function table(headers, rows) {
  if (!rows.length) return '<div class="empty">none yet</div>'
  return `<table><thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows
    .map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(text(cell))}</td>`).join('')}</tr>`)
    .join('')}</tbody></table>`
}

function renderTables(snap) {
  if (currentTab === 'actors') {
    tablesEl.innerHTML = table(
      ['Actor', 'Template', 'State', 'Worker pod'],
      (snap.actors || []).map((actor) => [
        `${actor.atespace}/${actor.name}`,
        actor.template,
        shortState(actor.state),
        actor.workerPod
      ])
    )
    return
  }
  if (currentTab === 'workers') {
    tablesEl.innerHTML = table(
      ['Worker', 'Pool', 'Class', 'State', 'Node', 'Slots', 'CPU alloc/cap', 'Mem alloc/cap', 'Live CPU', 'Live mem'],
      (snap.workers || []).map((worker) => [
        worker.name,
        worker.pool,
        worker.sandboxClass,
        shortState(worker.state),
        worker.nodeName,
        `${worker.actorsAllocated} / ${worker.actorsCapacity}`,
        `${formatCpu(worker.cpuAllocated)} / ${formatCpu(worker.cpuCapacity)}`,
        `${formatMem(worker.memoryAllocated)} / ${formatMem(worker.memoryCapacity)}`,
        worker.liveCpu,
        worker.liveMemory
      ])
    )
    return
  }
  if (currentTab === 'templates') {
    tablesEl.innerHTML = table(
      ['Template', 'Golden tag', 'Golden error'],
      (snap.templates || []).map((template) => [
        `${template.atespace}/${template.name}`,
        template.goldenTag,
        template.goldenError
      ])
    )
    return
  }
  const nodeKind = (snap.workers || []).length === 0 ? 'cluster node' : 'worker node'
  tablesEl.innerHTML = table(
    ['Node', 'Kind', 'Ready', 'CPU used/alloc', 'Memory used/alloc'],
    (snap.nodes || []).map((node) => [
      node.name,
      node.hostsWorkers ? 'worker node' : nodeKind,
      node.ready ? 'Ready' : 'NotReady',
      `${formatCpu(node.cpuUsed)} / ${formatCpu(node.cpuAllocatable)}`,
      `${formatMem(node.memoryUsed)} / ${formatMem(node.memoryAllocatable)}`
    ])
  )
}

function showFatal(message) {
  fatalEl.textContent = message
  fatalEl.classList.remove('hidden')
  contextEl.textContent = 'Refresh failed'
  metaEl.textContent = ''
  summaryEl.innerHTML = ''
  chartsEl.innerHTML = ''
  tablesEl.innerHTML = ''
  alertsEl.innerHTML = ''
}

function render(snap) {
  lastSnapshot = snap
  fatalEl.classList.add('hidden')
  fatalEl.textContent = ''
  contextEl.textContent = snap.context || 'unknown context'
  metaEl.textContent = `${snap.substrateVersion || 'unknown version'} · ${snap.cluster || ''} · ${snap.collectedAt || ''}`
  renderAlerts(snap)
  renderSummary(snap)
  renderCharts(snap)
  renderTables(snap)
}

async function refresh() {
  refreshBtn.disabled = true
  try {
    const snap = await orca.plugin.request('stats.snapshot', undefined, { timeoutMs: REQUEST_TIMEOUT_MS })
    render(snap)
  } catch (err) {
    showFatal(err && err.message ? err.message : String(err))
  } finally {
    refreshBtn.disabled = false
  }
}

refreshBtn.addEventListener('click', () => {
  void refresh()
})

tabsEl.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-tab]')
  if (!button) return
  currentTab = button.getAttribute('data-tab')
  for (const tab of tabsEl.querySelectorAll('button')) tab.classList.toggle('active', tab === button)
  if (lastSnapshot) renderTables(lastSnapshot)
})

void refresh()
