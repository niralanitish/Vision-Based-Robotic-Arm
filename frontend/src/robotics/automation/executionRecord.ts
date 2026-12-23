import type { AutomationTask } from './tasks.ts'

export type ExecutionSource = 'Task Library' | 'Teach & Repeat' | 'AI Control'
export type HistoryStatus = 'running' | 'completed' | 'stopped' | 'cancelled' | 'failed'
export interface ExecutionRecord {
  id: string
  taskId: string | null
  taskName: string
  snapshot: AutomationTask
  mode: 'simulation'
  source: ExecutionSource
  startedAt: string
  endedAt: string | null
  requestedCycles: number | null
  completedCycles: number
  completedSteps: number
  durationMs: number
  status: HistoryStatus
  cancellationReason: string | null
  error: string | null
}
