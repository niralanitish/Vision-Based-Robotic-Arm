import { useEffect, useRef, useState } from 'react'
import { databaseTasks, type Page, type TaskRecord } from '../api/taskDatabase'
import { Badge, Panel } from '../components/Panel'
import { ExecutionHistory } from '../components/tasks/ExecutionHistory'
import { StorageControls, TaskMigration } from '../components/tasks/StorageControls'
import { ExecutionPanels } from '../components/teach/ExecutionPanels'
import { useAutomationContext, useExecution } from '../robotics/automation/AutomationProvider'
import { useTaskData } from '../robotics/automation/TaskDataProvider'
import { downloadTask, localTaskRepository, parseTask } from '../robotics/automation/repository'
import { estimateDuration, newTask, taskLimits, totalCycles, validateTask, type AutomationTask } from '../robotics/automation/tasks'
import { forwardKinematics } from '../robotics/kinematics'
import { useRobotController } from '../robotics/RobotProvider'
import { useSimulationStop } from '../robotics/conveyor/ConveyorProvider'

const local = localTaskRepository(() => localStorage)
const limit = 12
const duration = (ms: number) => (ms / 1000).toFixed(1) + ' s'
const repeatLabel = (task: AutomationTask) => task.repeat.mode === 'continuous' ? 'Continuous loop'
  : task.repeat.mode === 'fixed' ? task.repeat.count + ' cycles' : 'Single cycle'

function browserPage(search: string, sort: string, offset: number): Page<TaskRecord> {
  const { tasks, warning } = local.list()
  if (warning) throw new Error(warning)
  const matches = tasks.filter((task) => [task.name, task.description, task.category ?? ''].join(' ').toLowerCase().includes(search.toLowerCase()))
  matches.sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name) : sort === 'oldest'
    ? a.createdAt.localeCompare(b.createdAt) : b.updatedAt.localeCompare(a.updatedAt))
  return { total: matches.length, items: matches.slice(offset, offset + limit).map((task) => ({ task, revision: 0 })) }
}

export function TaskLibraryPage() {
  const robot = useRobotController()
  const stopAll = useSimulationStop()
  const { draft, setDraft, setRevision } = useAutomationContext()
  const { executor, execution } = useExecution()
  const { mode, online, generation, refresh } = useTaskData()
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState('recent')
  const [offset, setOffset] = useState(0)
  const [page, setPage] = useState<Page<TaskRecord>>()
  const [selectedId, setSelectedId] = useState('')
  const [message, setMessage] = useState('')
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const unavailable = mode === 'database' && !online
  const selected = page?.items.find((entry) => entry.task.id === selectedId)
  const active = execution.status === 'Running' || execution.status === 'Paused'

  useEffect(() => {
    setOffset(0)
    setSelectedId('')
  }, [mode])

  useEffect(() => {
    let mounted = true
    setLoadError('')
    setPage(undefined)
    if (unavailable) return
    const query = mode === 'database'
      ? databaseTasks.list(search, sort, offset, limit)
      : Promise.resolve().then(() => browserPage(search, sort, offset))
    query.then((result) => {
      if (!mounted) return
      if (offset && !result.items.length) setOffset(Math.max(0, offset - limit))
      else setPage(result)
    }, (error: Error) => { if (mounted) setLoadError(error.message) })
    return () => { mounted = false }
  }, [generation, mode, offset, search, sort, unavailable])

  async function action(run: () => Promise<string>) {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    try { setMessage(await run()); refresh() }
    catch (error) { setMessage((error as Error).message) }
    finally { inFlight.current = false; setBusy(false) }
  }

  function open(task: AutomationTask, revision: number | null) {
    if (active || execution.recording !== 'off') return
    if (draft.steps.length && !window.confirm('Replace the current Teach & Repeat draft?')) return
    setDraft(task)
    setRevision(revision, task.id)
    window.location.hash = 'teach-repeat'
  }

  function run(record: TaskRecord) {
    const robotState = robot.getSnapshot()
    if (active || execution.recording !== 'off' || robotState.running) {
      setMessage('Stop the active movement or recording before starting a library task.')
      return
    }
    try {
      const task = validateTask(record.task, robot.config)
      if (!window.confirm('Run ' + task.name + ' in simulation? ' + repeatLabel(task) + '.')) return
      const started = executor.play(task, { source: 'Task Library', taskId: mode === 'database' ? task.id : undefined })
      setMessage(started ? 'Simulation started.' : 'Another operation already owns the executor.')
    } catch (error) { setMessage((error as Error).message) }
  }

  async function saveMetadata(record: TaskRecord) {
    const name = window.prompt('Task name', record.task.name)
    if (name === null) return ''
    const category = window.prompt('Task category', record.task.category ?? '')
    if (category === null) return ''
    const task = validateTask({ ...record.task, name, category, updatedAt: new Date().toISOString() })
    if (mode === 'database') await databaseTasks.update(task, record.revision)
    else local.save(task)
    return 'Task metadata updated.'
  }

  return <div className="teach-workspace">
    <Panel title="Saved tasks" icon="tasks">
      <div className="teach-form">
        <StorageControls />
        <div className="simulation-actions">
          <button type="button" disabled={active || execution.recording !== 'off'} onClick={() => open(newTask(robot.config), null)}>Create Task</button>
          <button type="button" onClick={refresh}>Refresh Tasks</button>
        </div>
        <div className="teach-fields">
          <label>Search tasks<input maxLength={120} value={search} onChange={(event) => { setSearch(event.target.value); setOffset(0) }} /></label>
          <label>Sort tasks<select value={sort} onChange={(event) => { setSort(event.target.value); setOffset(0) }}>
            <option value="recent">Recently modified</option><option value="name">Name</option><option value="oldest">Oldest created</option>
          </select></label>
          <label>Import task JSON<input type="file" accept=".json,application/json" disabled={unavailable || busy} onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (!file) return
            void action(async () => {
              if (file.size > taskLimits.fileBytes) throw new Error('Task JSON exceeds 256 KB.')
              const task = parseTask(await file.text())
              if (mode === 'database') {
                const result = await databaseTasks.import(task)
                return result.status === 'created' ? 'Task imported into SQLite.' : 'Identical task already in SQLite.'
              }
              if (local.list().tasks.some(({ id }) => id === task.id)) throw new Error('A browser task already uses that ID.')
              local.save(task)
              return 'Task imported into local browser storage.'
            })
          }} /></label>
        </div>
        {unavailable ? <p>Database tasks are unavailable. Select local browser storage to work offline.</p> :
          loadError ? <p role="alert">{loadError}</p> : !page ? <p role="status">Loading saved tasks…</p> :
            !page.items.length ? <p>No matching tasks in this repository.</p> : <ul className="teach-sequence library-list">
              {page.items.map((record) => {
                const { task } = record
                return <li key={task.id} className={selectedId === task.id ? 'selected' : ''}>
                  <button type="button" className="step-select" aria-pressed={selectedId === task.id}
                    onClick={() => setSelectedId(task.id)}>{task.name}</button>
                  <Badge tone="accent">{task.category || 'Uncategorized'}</Badge>
                  <p>{task.description || 'No description'}</p>
                  <p>{task.steps.length} steps · {repeatLabel(task)} · Est. {duration(estimateDuration(task, robot.config.home))}
                    {totalCycles(task.repeat) === null && ' for first cycle'} · Last execution {record.lastExecutionStatus ?? '—'}</p>
                  <p>Created {new Date(task.createdAt).toLocaleDateString()} · Modified {new Date(task.updatedAt).toLocaleDateString()}</p>
                  <div className="simulation-actions">
                    <button type="button" disabled={active || execution.recording !== 'off'} onClick={() => open(task, mode === 'database' ? record.revision : null)}>Open in Teach &amp; Repeat</button>
                    <button type="button" disabled={busy} onClick={() => void action(() => saveMetadata(record))}>Rename / Categorize</button>
                    <button type="button" disabled={busy} onClick={() => void action(async () => {
                      if (mode === 'database') await databaseTasks.duplicate(task.id)
                      else {
                        const fresh = newTask()
                        local.save({ ...task, ...fresh, name: task.name.slice(0, 73) + ' (copy)', description: task.description,
                          category: task.category, repeat: task.repeat, defaultSpeed: task.defaultSpeed,
                          steps: task.steps.map((step) => ({ ...step, id: crypto.randomUUID() })) })
                      }
                      return 'Task duplicated.'
                    })}>Duplicate</button>
                    <button type="button" disabled={busy} onClick={() => {
                      if (!window.confirm('Delete the saved task? Execution history will be retained.')) return
                      void action(async () => {
                        if (mode === 'database') await databaseTasks.delete(task.id, record.revision)
                        else local.delete(task.id)
                        return 'Saved task deleted.'
                      })
                    }}>Delete</button>
                    <button type="button" disabled={busy} onClick={() => void action(async () => {
                      downloadTask(mode === 'database' ? await databaseTasks.export(task.id) : task)
                      return 'JSON exported.'
                    })}>Export JSON</button>
                    <button type="button" disabled={active || execution.recording !== 'off'} onClick={() => run(record)}>Run Task</button>
                  </div>
                </li>
              })}
            </ul>}
        <div className="simulation-actions">
          <button type="button" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - limit))}>Previous task page</button>
          <button type="button" disabled={!page || offset + limit >= page.total} onClick={() => setOffset(offset + limit)}>Next task page</button>
        </div>
        {message && <p role="status">{message}</p>}
      </div>
    </Panel>
    {selected && <TaskDetails record={selected} />}
    <TaskMigration />
    {(execution.task || active) && <>
      <div className="simulation-actions">
        <button type="button" disabled={execution.status !== 'Running'} onClick={() => executor.pause()}>Pause</button>
        <button type="button" disabled={execution.status !== 'Paused'} onClick={() => executor.resume()}>Resume</button>
        <button type="button" disabled={!active} onClick={() => stopAll('Teach & Repeat')}>Simulation Stop</button>
      </div>
      <ExecutionPanels />
    </>}
    <ExecutionHistory />
  </div>
}

function TaskDetails({ record }: { record: TaskRecord }) {
  const robot = useRobotController()
  const [stepId, setStepId] = useState('')
  const { task } = record
  const selected = task.steps.find((step) => step.id === stepId)
  const tcp = selected?.type === 'Move to pose' ? forwardKinematics(selected.pose).tcp : undefined
  return <Panel title="Task detail" icon="tasks" extra={<Badge tone="positive">Validated task</Badge>}>
    <div className="teach-form">
      <h3>{task.name}</h3>
      <p>{task.description} · {task.category || 'Uncategorized'} · {repeatLabel(task)} · Default {task.defaultSpeed}°/s</p>
      <p>Estimated from home · {duration(estimateDuration(task, robot.config.home))}
        {totalCycles(task.repeat) === null && ' for first cycle'}</p>
      <ol className="teach-sequence">
        {task.steps.map((step, index) => <li key={step.id}>
          <button type="button" className="step-select" aria-pressed={selected?.id === step.id}
            onClick={() => setStepId(step.id)}>{index + 1}. {step.name}</button>
          <p>{step.type} · {step.speed}°/s · {step.delayMs} ms</p>
          {step.type === 'Move to pose' && <p>Base / shoulder / elbow / wrist / gripper · {Object.values(step.pose).join(' / ')}°</p>}
          {step.description && <p>{step.description}</p>}
        </li>)}
      </ol>
      {tcp && <p>Selected pose TCP (X, Y, Z) · {tcp.map((value) => value.toFixed(1)).join(', ')} mm</p>}
    </div>
  </Panel>
}
