import type { OrcaWorkerApi } from 'orca/worker'
import { runCli } from './run.ts'
import { collectSnapshot } from './snapshot.ts'

export default function activate(orca: OrcaWorkerApi): void {
  orca.panels.handle('stats.snapshot', () => collectSnapshot(runCli))
}
