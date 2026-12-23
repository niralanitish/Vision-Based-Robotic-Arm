import { useEffect, useState } from 'react'
import { databaseTasks, TaskApiError } from '../../api/taskDatabase'
import { useTaskData } from '../../robotics/automation/TaskDataProvider'
import { inspectBrowserTasks } from '../../robotics/automation/repository'
import { Badge, Panel } from '../Panel'

export function StorageControls() {
  const { mode, online, setMode } = useTaskData()
  return <div className="task-storage">
    <Badge tone={mode === 'database' && !online ? 'warning' : 'accent'}>
      {mode === 'browser' ? 'Local browser storage' : online ? 'Database storage' : 'Backend unavailable · Database selected'}
    </Badge>
    <label>Task repository <select value={mode} onChange={(event) => setMode(event.target.value === 'browser' ? 'browser' : 'database')}>
      <option value="database">SQLite database</option><option value="browser">Local browser storage</option>
    </select></label>
  </div>
}

export function TaskMigration() {
  const { online, generation, refresh } = useTaskData()
  const [backup, setBackup] = useState(() => inspectBrowserTasks(() => localStorage))
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ created: number; skipped: number; failed: number; conflicts: string[] }>()
  useEffect(() => setBackup(inspectBrowserTasks(() => localStorage)), [generation])

  async function migrate() {
    if (busy || !online || !window.confirm('Copy browser tasks to SQLite and keep the original backups?')) return
    setBusy(true)
    const counts = { created: 0, skipped: 0, failed: backup.failed, conflicts: [] as string[] }
    try {
      for (const task of backup.tasks) {
        try {
          const response = await databaseTasks.import(task)
          counts[response.status]++
        } catch (error) {
          counts.failed++
          if (error instanceof TaskApiError && error.status === 409) counts.conflicts.push(task.name)
        }
      }
      setResult(counts)
      refresh()
    } finally { setBusy(false) }
  }

  return <Panel title="Browser task migration" icon="tasks">
    <div className="teach-form">
      <p>{backup.total} browser task{backup.total === 1 ? '' : 's'} available at this origin. Migration keeps the original browser data.</p>
      {backup.warning && <p role="alert">{backup.warning}</p>}
      {backup.failed > 0 && <p>{backup.failed} saved entries could not be validated.</p>}
      <div className="simulation-actions"><button type="button" disabled={!backup.total || !online || busy}
        onClick={() => void migrate()}>{busy ? 'Migrating…' : 'Migrate Browser Tasks'}</button></div>
      {result && <p role="status">Imported {result.created} · Skipped {result.skipped} · Failed {result.failed}
        {result.conflicts.length > 0 && ' · Existing database copies preserved for ' + result.conflicts.join(', ')}</p>}
    </div>
  </Panel>
}
