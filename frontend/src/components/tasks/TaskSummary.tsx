import { useEffect, useState } from 'react'
import { executionApi, type SimulationSummary } from '../../api/taskDatabase'
import { useTaskData } from '../../robotics/automation/TaskDataProvider'
import { Badge, Panel } from '../Panel'

export function TaskSummary() {
  const { online, generation } = useTaskData()
  const [summary, setSummary] = useState<SimulationSummary>()
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    setError('')
    if (!online) return
    executionApi.summary().then((next) => { if (active) setSummary(next) },
      (failure: Error) => { if (active) setError(failure.message) })
    return () => { active = false }
  }, [online, generation])

  return <Panel title="Saved tasks and simulation history" icon="tasks" extra={<Badge tone="accent">SQLite</Badge>}>
    {!online ? <p className="manual-feedback">Backend unavailable. Database totals are unavailable.</p>
      : error ? <p className="manual-feedback" role="status">{error}</p>
        : summary ? <dl className="reading-list">
          <div><dt>Saved database tasks</dt><dd>{summary.savedTasks}</dd></div>
          <div><dt>Completed simulation executions</dt><dd>{summary.completedExecutions}</dd></div>
          <div><dt>Completed simulation cycles</dt><dd>{summary.completedCycles}</dd></div>
          <div><dt>Most recent execution status</dt><dd>{summary.latestStatus === 'running' ? 'Started · completion unreported' : summary.latestStatus ?? '—'}</dd></div>
        </dl> : <p className="manual-feedback" role="status">Loading database totals…</p>}
  </Panel>
}

export function PendingHistoryNotice() {
  const { pending } = useTaskData()
  return pending ? <p className="automation-banner" role="status">
    {pending} execution record(s) pending database sync. <a href="#task-library">Open Task Library to retry.</a>
  </p> : null
}
