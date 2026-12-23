import { useEffect, useRef, useState } from 'react'
import { Panel } from '../Panel'
import { StorageControls } from '../tasks/StorageControls'
import { databaseTasks, type TaskRecord } from '../../api/taskDatabase'
import { useRobotController } from '../../robotics/RobotProvider'
import { useTaskData } from '../../robotics/automation/TaskDataProvider'
import { useAutomationContext } from '../../robotics/automation/AutomationProvider'
import { downloadTask, localTaskRepository, parseTask } from '../../robotics/automation/repository'
import { newTask, sampleTask, taskLimits, validateTask, type AutomationTask, type Repeat } from '../../robotics/automation/tasks'

const repository = localTaskRepository(() => localStorage)

export function TaskSettings({ task, update, replace, locked, canReplace }: {
  task: AutomationTask; update: (task: AutomationTask) => void; replace: (task: AutomationTask) => void
  locked: boolean; canReplace: () => boolean
}) {
  const robot = useRobotController()
  const { revision, setRevision, setDraft } = useAutomationContext()
  const { mode, online, generation, refresh } = useTaskData()
  const [library, setLibrary] = useState<TaskRecord[]>([])
  const [warning, setWarning] = useState('')
  const [savedId, setSavedId] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const selected = library.find((item) => item.task.id === savedId)
  const unavailable = mode === 'database' && !online

  useEffect(() => { setSavedId('') }, [mode])
  useEffect(() => {
    let active = true
    setWarning('')
    setLibrary([])
    if (mode === 'browser') {
      const result = repository.list()
      setWarning(result.warning ?? '')
      setLibrary(result.tasks.map((task) => ({ task, revision: 0 })))
    } else if (online) {
      databaseTasks.list('', 'recent', 0, 50).then((result) => {
        if (!active) return
        setLibrary(result.items)
        if (result.total > 50) setWarning('Showing the 50 most recently updated tasks. Open Task Library to browse all saved tasks.')
      }, (error: Error) => { if (active) setWarning(error.message) })
    }
    return () => { active = false }
  }, [mode, online, generation])

  async function run(action: () => void | Promise<void>) {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    try { await action() } catch (error) { setMessage((error as Error).message) }
    finally { inFlight.current = false; setBusy(false) }
  }

  function changeTask(next: AutomationTask, version: number | null = null) {
    if (!canReplace() || (task.steps.length && !window.confirm('Replace this populated draft? Unsaved changes will be lost.'))) return
    replace(next)
    setRevision(version, next.id)
    setMessage('')
  }

  async function save() {
    const next = validateTask({ ...task, updatedAt: new Date().toISOString() }, robot.config)
    if (mode === 'database') {
      if (revision !== null && !window.confirm('Update the saved database task?')) return
      const saved = revision === null ? await databaseTasks.create(next) : await databaseTasks.update(next, revision)
      setDraft((current) => current === task ? saved.task : current)
      setRevision(saved.revision, saved.task.id)
      setMessage('Task saved to SQLite.')
    } else {
      if (repository.list().tasks.some(({ id }) => id === next.id) && !window.confirm('Overwrite the browser-local copy?')) return
      repository.save(next)
      setDraft((current) => current === task ? next : current)
      setMessage('Task saved to local browser storage.')
    }
    setSavedId(next.id)
    refresh()
  }

  return <Panel title="Task settings and saved tasks" icon="settings">
    <fieldset className="teach-form" disabled={locked || busy}>
      <StorageControls />
      <div className="teach-fields">
        <label>Task name<input value={task.name} maxLength={taskLimits.name} onChange={(e) => update({ ...task, name: e.target.value })} /></label>
        <label>Description<input value={task.description} maxLength={taskLimits.description} onChange={(e) => update({ ...task, description: e.target.value })} /></label>
        <label>Category<input value={task.category ?? ''} maxLength={80} onChange={(e) => update({ ...task, category: e.target.value })} /></label>
        <label>Default speed (°/s)<input type="number" min={robot.config.speed.min} max={robot.config.speed.max}
          value={Number.isNaN(task.defaultSpeed) ? '' : task.defaultSpeed} onChange={(e) => update({ ...task, defaultSpeed: e.target.valueAsNumber })} /></label>
        <label>Repeat mode<select value={task.repeat.mode} onChange={(e) => {
          const mode = e.target.value as Repeat['mode']
          update({ ...task, repeat: mode === 'fixed' ? { mode, count: 2 } : { mode } })
        }}><option value="single">Single execution</option><option value="fixed">Fixed repeat count</option>
          <option value="continuous">Continuous loop</option></select></label>
        {task.repeat.mode === 'fixed' && <label>Repeat count<input type="number" min={1} max={taskLimits.repeat}
          value={Number.isNaN(task.repeat.count) ? '' : task.repeat.count}
          onChange={(e) => update({ ...task, repeat: { mode: 'fixed', count: e.target.valueAsNumber } })} /></label>}
      </div>
      <div className="simulation-actions">
        <button type="button" onClick={() => changeTask(newTask(robot.config))}>Create New Task</button>
        <button type="button" onClick={() => changeTask(sampleTask(robot.config))}>Load Demonstration</button>
        <button type="button" disabled={unavailable} onClick={() => void run(save)}>{mode === 'browser' ? 'Save Local Task' : 'Save Task'}</button>
        <button type="button" onClick={() => void run(() => downloadTask(validateTask(task, robot.config)))}>Export JSON</button>
        <a href="#task-library">Task Library</a>
      </div>
      {unavailable && <p>Database unavailable. Choose local browser storage for offline saves.</p>}
      <label>Import JSON<input type="file" accept=".json,application/json" onChange={(e) => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (!file) return
        void run(async () => {
          if (file.size > taskLimits.fileBytes) throw new Error('Task JSON exceeds 256 KB.')
          changeTask(parseTask(await file.text()))
        })
      }} /></label>
      <div className="teach-fields">
        <label>Saved task<select value={savedId} onChange={(e) => setSavedId(e.target.value)}>
          <option value="">Select a saved task</option>
          {library.map(({ task: item }) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <div className="simulation-actions">
          <button type="button" disabled={!selected || unavailable} onClick={() => {
            if (selected) changeTask(selected.task, mode === 'database' ? selected.revision : null)
          }}>Load Task</button>
          <button type="button" disabled={!selected || unavailable} onClick={() => void run(async () => {
            if (!selected) return
            const name = window.prompt('Rename saved task', selected.task.name)
            if (name === null) return
            const renamed = validateTask({ ...selected.task, name, updatedAt: new Date().toISOString() })
            if (mode === 'database') {
              const saved = await databaseTasks.update(renamed, selected.revision)
              if (task.id === renamed.id && revision === selected.revision) setRevision(saved.revision)
            } else repository.save(renamed)
            setDraft((current) => current.id === renamed.id ? { ...current, name: renamed.name } : current)
            refresh()
            setMessage('Saved task renamed.')
          })}>Rename Task</button>
          <button type="button" disabled={!selected || unavailable} onClick={() => void run(async () => {
            if (!selected || !window.confirm('Delete the saved copy of this task?')) return
            if (mode === 'database') {
              await databaseTasks.delete(selected.task.id, selected.revision)
              if (task.id === selected.task.id) setRevision(null)
            } else repository.delete(selected.task.id)
            setSavedId('')
            refresh()
            setMessage('Saved task deleted.')
          })}>Delete Task</button>
        </div>
      </div>
      {warning && <p role="alert" className="simulation-error">{warning}</p>}
      {message && <p role="status" className="simulation-note">{message}</p>}
    </fieldset>
  </Panel>
}
