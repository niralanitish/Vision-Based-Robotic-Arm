import { apiUrl } from './health'
import type { AutomationTask } from '../robotics/automation/tasks'
import type { ExecutionRecord, HistoryStatus } from '../robotics/automation/executionRecord'

export interface TaskRecord { task: AutomationTask; revision: number; lastExecutionStatus?: HistoryStatus }
export interface Page<T> { items: T[]; total: number }
export interface SimulationSummary { savedTasks: number; completedExecutions: number; completedCycles: number; latestStatus: HistoryStatus | null }

export class TaskApiError extends Error {
  readonly status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

async function request<T>(path: string, method = 'GET', body?: unknown, revision?: number): Promise<T> {
  let response: Response
  try {
    response = await fetch(apiUrl + '/api' + path, {
      method, signal: AbortSignal.timeout(5000), cache: 'no-store',
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(revision === undefined ? {} : { 'If-Match': String(revision) }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new TaskApiError(0, 'Backend unavailable. Database changes were not confirmed.')
  }
  if (!response.ok) {
    const json = await response.json().catch(() => ({}))
    const detail = json.detail
    const message = typeof detail === 'string' ? detail : Array.isArray(detail)
      ? detail.map((entry) => String(entry.msg)).join(' ') : 'Request failed (' + response.status + ').'
    throw new TaskApiError(response.status, message)
  }
  return response.status === 204 ? undefined as T : await response.json() as T
}

const key = (id: string) => encodeURIComponent(id)
const query = (values: Record<string, string | number>) => '?' +
  new URLSearchParams(Object.entries(values).filter(([, value]) => value !== '').map(([name, value]) => [name, String(value)])).toString()

export const databaseTasks = {
  list: (search = '', sort = 'recent', offset = 0, limit = 20) => request<Page<TaskRecord>>('/tasks' + query({ search, sort, offset, limit })),
  get: (id: string) => request<TaskRecord>('/tasks/' + key(id)),
  create: (task: AutomationTask) => request<TaskRecord>('/tasks', 'POST', task),
  update: (task: AutomationTask, revision: number) => request<TaskRecord>('/tasks/' + key(task.id), 'PUT', task, revision),
  delete: (id: string, revision: number) => request<void>('/tasks/' + key(id), 'DELETE', undefined, revision),
  duplicate: (id: string) => request<TaskRecord>('/tasks/' + key(id) + '/duplicate', 'POST'),
  import: (task: AutomationTask) => request<{ status: 'created' | 'skipped'; record: TaskRecord }>('/tasks/import', 'POST', task),
  export: (id: string) => request<AutomationTask>('/tasks/' + key(id) + '/export'),
}

export const executionApi = {
  list: (search = '', status = '', sort = 'recent', offset = 0, limit = 20) =>
    request<Page<ExecutionRecord>>('/executions' + query({ search, status, sort, offset, limit })),
  get: (id: string) => request<ExecutionRecord>('/executions/' + key(id)),
  put: (record: ExecutionRecord) => request<ExecutionRecord>('/executions/' + key(record.id), 'PUT', record),
  summary: () => request<SimulationSummary>('/simulation-summary'),
}
