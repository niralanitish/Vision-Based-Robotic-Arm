import { taskLimits, validateTask, type AutomationTask } from './tasks.ts'

const key = 'robot-arm.tasks.v1'
const storageLimit = 1_000_000
export function inspectBrowserTasks(getStorage: () => Pick<Storage, 'getItem'>) {
  try {
    const raw = getStorage().getItem(key)
    if (!raw) return { tasks: [], total: 0, failed: 0 }
    if (raw.length > storageLimit) throw new Error()
    const payload = JSON.parse(raw)
    if (payload?.schemaVersion !== 1 || !Array.isArray(payload.tasks) || payload.tasks.length > taskLimits.saved) throw new Error()
    const tasks: AutomationTask[] = []
    let failed = 0
    for (const input of payload.tasks) {
      try { tasks.push(validateTask(input)) } catch { failed++ }
    }
    return { tasks, total: payload.tasks.length as number, failed }
  } catch {
    return { tasks: [], total: 0, failed: 0, warning: 'Browser tasks could not be read. Original data was left intact.' }
  }
}
export interface TaskRepository {
  list(): { tasks: AutomationTask[]; warning?: string }
  save(task: AutomationTask): void
  delete(id: string): void
}

export function parseTask(text: string) {
  if (new TextEncoder().encode(text).length > taskLimits.fileBytes) throw new Error('Task JSON exceeds 256 KB.')
  return validateTask(JSON.parse(text))
}

export function downloadTask(task: AutomationTask) {
  const href = URL.createObjectURL(new Blob([JSON.stringify(task, null, 2)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = href
  link.download = task.name.replace(/[^a-zA-Z0-9 _-]/g, '_') + '.json'
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(href), 1000)
}

export function localTaskRepository(getStorage: () => Pick<Storage, 'getItem' | 'setItem'>): TaskRepository {
  function list() {
    try {
      const raw = getStorage().getItem(key)
      if (!raw) return { tasks: [] }
      if (raw.length > storageLimit) throw new Error()
      const payload = JSON.parse(raw)
      if (payload?.schemaVersion !== 1 || !Array.isArray(payload.tasks) || payload.tasks.length > taskLimits.saved) throw new Error()
      const tasks = (payload.tasks as unknown[]).map((item) => validateTask(item))
      if (new Set(tasks.map((task: AutomationTask) => task.id)).size !== tasks.length) throw new Error()
      return { tasks }
    } catch {
      return { tasks: [], warning: 'Saved tasks could not be read. Existing browser data was left intact.' }
    }
  }

  function change(edit: (tasks: AutomationTask[]) => AutomationTask[]) {
    const { tasks, warning } = list()
    if (warning) throw new Error(warning)
    const next = edit(tasks)
    const raw = JSON.stringify({ schemaVersion: 1, tasks: next })
    if (next.length > taskLimits.saved || raw.length > storageLimit) throw new Error('Browser task storage limit reached.')
    getStorage().setItem(key, raw)
  }

  return {
    list,
    save(task) {
      const validated = validateTask(task)
      change((tasks) => [validated, ...tasks.filter(({ id }) => id !== task.id)])
    },
    delete(id) { change((tasks) => tasks.filter((task) => task.id !== id)) },
  }
}
