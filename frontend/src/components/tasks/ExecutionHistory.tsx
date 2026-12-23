import { useEffect, useState } from 'react'
import { executionApi, type Page } from '../../api/taskDatabase'
import { useTaskData } from '../../robotics/automation/TaskDataProvider'
import type { ExecutionRecord } from '../../robotics/automation/executionRecord'
import { Badge, Panel } from '../Panel'

const limit = 12
const statuses = ['running', 'completed', 'stopped', 'cancelled', 'failed']

export function ExecutionHistory() {
  const { online, generation, pending, warning, retry } = useTaskData()
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [sort, setSort] = useState('recent')
  const [offset, setOffset] = useState(0)
  const [results, setResults] = useState<Page<ExecutionRecord>>()
  const [selected, setSelected] = useState<ExecutionRecord>()
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    if (!online) return
    setError('')
    setResults(undefined)
    executionApi.list(search, status, sort, offset, limit).then((page) => {
      if (active) setResults(page)
    }, (error: Error) => { if (active) setError(error.message) })
    return () => { active = false }
  }, [online, generation, search, status, sort, offset])

  return <Panel title="Execution history" icon="clock" extra={<Badge tone="accent">Simulation records</Badge>}>
    <div className="teach-form">
      {!!pending && <div className="simulation-actions"><span>{pending} unsaved execution record(s).</span>
        <button type="button" disabled={!online} onClick={retry}>Retry History Sync</button></div>}
      {warning && <p role="status" className="simulation-note">{warning}</p>}
      {!online ? <p>Backend unavailable. Saved database history will return after reconnection.</p> : <>
        <div className="teach-fields">
          <label>Search history<input value={search} maxLength={120} onChange={(event) => { setSearch(event.target.value); setOffset(0) }} /></label>
          <label>Execution status<select value={status} onChange={(event) => { setStatus(event.target.value); setOffset(0) }}>
            <option value="">All statuses</option>{statuses.map((value) => <option key={value}>{value}</option>)}
          </select></label>
          <label>Date order<select value={sort} onChange={(event) => { setSort(event.target.value); setOffset(0) }}>
            <option value="recent">Newest first</option><option value="oldest">Oldest first</option>
          </select></label>
        </div>
        {error ? <p role="alert">{error}</p> : !results ? <p role="status">Loading execution history…</p> :
          results.items.length ? <ul className="teach-sequence">
            {results.items.map((item) => <li key={item.id}>
              <button className="step-select" type="button" onClick={() => setSelected(item)}>{item.taskName}</button>
              <Badge>{item.status === 'running' ? 'Started · completion unreported' : item.status}</Badge>
              <p>{new Date(item.startedAt).toLocaleString()} · {item.mode} · {item.source}</p>
              <p>{item.completedCycles} / {item.requestedCycles ?? 'continuous'} cycles · {item.completedSteps} steps · {(item.durationMs / 1000).toFixed(1)} s</p>
              {(item.cancellationReason || item.error) && <p>{item.cancellationReason || item.error}</p>}
            </li>)}
          </ul> : <p>No matching simulation executions.</p>}
        <div className="simulation-actions">
          <button type="button" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - limit))}>Previous history page</button>
          <button type="button" disabled={!results || offset + limit >= results.total} onClick={() => setOffset(offset + limit)}>Next history page</button>
        </div>
        {selected && <section aria-label="Execution details" className="task-detail">
          <h3>{selected.taskName}</h3>
          <p>{selected.snapshot.description}</p>
          <p>Immutable execution snapshot · {selected.taskId ? 'Linked task ' + selected.taskId : 'No current database task link'}</p>
          <ol>{selected.snapshot.steps.map((step) => <li key={step.id}>{step.name} · {step.type} · {step.speed}°/s · {step.delayMs} ms</li>)}</ol>
          <div className="simulation-actions"><button type="button" onClick={() => setSelected(undefined)}>Close details</button></div>
        </section>}
      </>}
    </div>
  </Panel>
}
