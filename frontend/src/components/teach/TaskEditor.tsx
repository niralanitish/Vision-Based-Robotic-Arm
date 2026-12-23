import { useState } from 'react'
import { Panel } from '../Panel'
import { jointIds } from '../../robotics/types'
import { useRobotController } from '../../robotics/RobotProvider'
import { newStep, stepTypes, taskLimits, validateStep, type AutomationTask, type StepType, type TaskStep } from '../../robotics/automation/tasks'

const poseText = (pose: TaskStep['pose']) => jointIds.map((joint) => pose[joint].toFixed(1)).join(' / ')

function StepForm({ initial, save, cancel }: { initial: TaskStep; save: (step: TaskStep) => void; cancel: () => void }) {
  const { config } = useRobotController()
  const [step, setStep] = useState(initial)
  const [error, setError] = useState('')
  return <form className="teach-form" noValidate onSubmit={(event) => {
    event.preventDefault()
    try { save(validateStep(step, config)) }
    catch (error) { setError((error as Error).message) }
  }}>
    <div className="teach-fields">
      <label>Step name<input value={step.name} maxLength={taskLimits.name} onChange={(e) => setStep({ ...step, name: e.target.value })} /></label>
      <label>Step type<select value={step.type} onChange={(e) => setStep({ ...step, type: e.target.value as StepType })}>
        {stepTypes.map((type) => <option key={type}>{type}</option>)}
      </select></label>
      <label>Step speed (°/s)<input type="number" min={config.speed.min} max={config.speed.max} value={Number.isNaN(step.speed) ? '' : step.speed}
        onChange={(e) => setStep({ ...step, speed: e.target.valueAsNumber })} /></label>
      <label>{step.type === 'Wait' ? 'Wait (ms)' : 'Post-move delay (ms)'}<input type="number" min={0} max={taskLimits.delayMs} value={Number.isNaN(step.delayMs) ? '' : step.delayMs}
        onChange={(e) => setStep({ ...step, delayMs: e.target.valueAsNumber })} /></label>
    </div>
    <label>Step description<input maxLength={taskLimits.description} value={step.description ?? ''}
      onChange={(e) => setStep({ ...step, description: e.target.value })} /></label>
    {step.type === 'Move to pose' && <div className="teach-fields">
      {jointIds.map((joint) => <label key={joint}>{config.joints[joint].label} (°)
        <input type="number" step="any" min={config.joints[joint].limits[0]} max={config.joints[joint].limits[1]}
          value={Number.isNaN(step.pose[joint]) ? '' : step.pose[joint]}
          onChange={(e) => setStep({ ...step, pose: { ...step.pose, [joint]: e.target.valueAsNumber } })} />
      </label>)}
    </div>}
    <div className="simulation-actions"><button type="submit">Save step</button><button type="button" onClick={cancel}>Cancel edit</button></div>
    {error && <p role="alert" className="simulation-error">{error}</p>}
  </form>
}

export function TaskEditor({ task, update, selected, select, locked }: {
  task: AutomationTask; update: (steps: TaskStep[]) => void; selected: string | null;
  select: (id: string) => void; locked: boolean
}) {
  const robot = useRobotController()
  const [editing, setEditing] = useState<TaskStep | null>(null)
  const [captureError, setCaptureError] = useState('')
  const maxed = task.steps.length >= taskLimits.steps

  function change(index: number, offset: number) {
    const steps = [...task.steps]
    const [step] = steps.splice(index, 1)
    steps.splice(index + offset, 0, step)
    update(steps)
  }

  return <Panel title="Movement sequence" icon="tasks">
    <fieldset disabled={locked} className="teach-form">
      <div className="simulation-actions">
        <button type="button" disabled={maxed} onClick={() => setEditing(newStep(robot.getSnapshot().current, task.defaultSpeed))}>Add Step</button>
        <button type="button" disabled={maxed} onClick={() => {
          try {
            const step = validateStep(newStep(robot.getSnapshot().current, task.defaultSpeed, 'Move to pose', 'Captured pose'), robot.config)
            update([...task.steps, step])
            select(step.id)
            setCaptureError('')
          } catch (error) { setCaptureError((error as Error).message) }
        }}>Capture Current Pose</button>
        <button type="button" disabled={!task.steps.length} onClick={() => {
          if (window.confirm('Clear all steps from this draft?')) { update([]); setEditing(null) }
        }}>Clear Sequence</button>
      </div>
      {captureError && <p role="alert" className="simulation-error">{captureError}</p>}
      {maxed && <p className="simulation-note">The sequence has reached its 100-step limit.</p>}
      {editing && <StepForm key={editing.id} initial={editing} cancel={() => setEditing(null)} save={(step) => {
        const exists = task.steps.some(({ id }) => id === step.id)
        if (!exists && maxed) throw new Error('The sequence has reached its step limit.')
        update(exists ? task.steps.map((item) => item.id === step.id ? step : item) : [...task.steps, step])
        select(step.id)
        setEditing(null)
      }} />}
      {task.steps.length === 0 && <p className="simulation-note">Capture the current pose, record manual moves, or add a step.</p>}
      <ol className="teach-sequence">
        {task.steps.map((step, index) => {
          let validation = 'Valid'
          try { validateStep(step, robot.config) } catch { validation = 'Invalid' }
          return <li className={selected === step.id ? 'selected' : ''} key={step.id}>
            <button type="button" className="step-select" aria-pressed={selected === step.id} onClick={() => select(step.id)}>{index + 1}. {step.name}</button>
            <p>{step.type} · {step.speed}°/s · {step.delayMs} ms · {validation}</p>
            {step.type === 'Move to pose' && <p>Base / shoulder / elbow / wrist / gripper · {poseText(step.pose)}°</p>}
            <div className="simulation-actions">
              <button type="button" onClick={() => setEditing(step)}>Edit</button>
              <button type="button" disabled={maxed} onClick={() => {
                const copy = { ...step, id: newStep(step.pose, step.speed).id }
                update([...task.steps.slice(0, index + 1), copy, ...task.steps.slice(index + 1)])
                select(copy.id)
              }}>Duplicate</button>
              <button type="button" onClick={() => {
                if (window.confirm('Delete this step from the draft?')) {
                  update(task.steps.filter(({ id }) => id !== step.id))
                  if (editing?.id === step.id) setEditing(null)
                }
              }}>Delete</button>
              <button type="button" disabled={index === 0} onClick={() => change(index, -1)}>Move Up</button>
              <button type="button" disabled={index === task.steps.length - 1} onClick={() => change(index, 1)}>Move Down</button>
            </div>
          </li>
        })}
      </ol>
    </fieldset>
  </Panel>
}
