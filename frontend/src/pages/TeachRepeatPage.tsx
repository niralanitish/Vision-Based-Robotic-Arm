import { useState, useSyncExternalStore } from 'react'
import { ManualJointControls } from '../components/manual/ManualJointControls'
import { CustomPosePanel, ManualQuickControls, RobotStatus } from '../components/manual/ManualPanels'
import { useJog } from '../components/manual/useJog'
import { Badge, Panel } from '../components/Panel'
import { SimulationViewport } from '../components/simulator/SimulationPreview'
import { EndEffectorInfo } from '../components/simulator/WorkspaceAnalysis'
import { ExecutionPanels } from '../components/teach/ExecutionPanels'
import { TaskEditor } from '../components/teach/TaskEditor'
import { TaskSettings } from '../components/teach/TaskSettings'
import { useAutomationContext } from '../robotics/automation/AutomationProvider'
import { estimateDuration, stepTarget, totalCycles, validateTask } from '../robotics/automation/tasks'
import { forwardKinematics } from '../robotics/kinematics'
import { useRobot, useRobotController } from '../robotics/RobotProvider'
import { useSimulationStop } from '../robotics/conveyor/ConveyorProvider'

function TeachingStatus() {
  const { state } = useRobot()
  return <p className="simulation-note">{state.running ? 'Arm moving. Capture records its current simulated pose.' : 'Arm holding its current pose.'}</p>
}

export function TeachRepeatPage({ theme, backend }: { theme: 'dark' | 'light'; backend: string }) {
  const { draft, setDraft, executor, revision } = useAutomationContext()
  const status = useSyncExternalStore(executor.subscribe, () => executor.getSnapshot().status)
  const recordMode = useSyncExternalStore(executor.subscribe, () => executor.getSnapshot().recording)
  const robot = useRobotController()
  const jog = useJog()
  const stopAll = useSimulationStop()
  const [selected, setSelected] = useState<string | null>(null)
  const [preview, setPreview] = useState(false)
  const [validation, setValidation] = useState('')
  const step = draft.steps.find(({ id }) => id === selected)
  const active = status === 'Running' || status === 'Paused'
  const recording = recordMode !== 'off'
  const lastTask = executor.getSnapshot().task
  const current = robot.getSnapshot().current
  const target = step ? stepTarget(step, current, robot.config) : undefined
  const tcp = target ? forwardKinematics(target, robot.config).tcp : undefined

  function play(oneStep = false) {
    if (oneStep && !step) return
    const task = oneStep && step ? { ...draft, steps: [step], repeat: { mode: 'single' as const } } : draft
    try {
      setValidation('')
      executor.play(validateTask(task, robot.config), { source: 'Teach & Repeat', taskId: revision === null ? undefined : task.id })
    } catch (error) { setValidation((error as Error).message) }
  }

  function stop() {
    stopAll('Teach & Repeat')
    jog.release(null, 'Simulation stopped')
  }

  function canReplace() {
    const { status, recording } = executor.getSnapshot()
    return status !== 'Running' && status !== 'Paused' && recording === 'off'
  }

  let estimate: string | undefined
  try {
    const valid = validateTask(draft, robot.config)
    estimate = (estimateDuration(valid, current, robot.config) / 1000).toFixed(1) + ' s' +
      (totalCycles(valid.repeat) === null ? ' for the first cycle' : '')
  } catch { /* Empty or invalid drafts have no duration estimate. */ }

  return <div className="teach-workspace">
    <ManualQuickControls stop={stop} />
    <Panel title="Playback and recording" icon="teach" extra={<Badge>{recordMode === 'paused' ? 'Recording paused' : status === 'Idle' && draft.steps.length ? 'Ready' : status}</Badge>}>
      <div className="teach-form">
        <div className="simulation-actions">
          <button type="button" disabled={active || recording || !draft.steps.length} onClick={() => play()}>Play Task</button>
          <button type="button" disabled={status !== 'Running'} onClick={() => executor.pause()}>Pause</button>
          <button type="button" disabled={status !== 'Paused'} onClick={() => executor.resume()}>Resume</button>
          <button type="button" disabled={!active} onClick={() => executor.stop()}>Stop Playback</button>
          <button type="button" disabled={recording || !lastTask} onClick={() => {
            if (lastTask) executor.restart()
          }}>Restart</button>
          <button type="button" disabled={active || recording || !step} onClick={() => play(true)}>Run Selected Step</button>
        </div>
        <div className="simulation-actions">
          <button type="button" disabled={active || recording} onClick={() => executor.recording('recording')}>Start Recording</button>
          <button type="button" disabled={recordMode !== 'recording'} onClick={() => executor.recording('paused')}>Pause Recording</button>
          <button type="button" disabled={recordMode !== 'paused'} onClick={() => executor.recording('recording')}>Resume Recording</button>
          <button type="button" disabled={!recording} onClick={() => executor.recording('off')}>Stop Recording</button>
        </div>
        <TeachingStatus />
        {estimate && <p className="simulation-note">Estimated duration {estimate}. Actual playback time is shown in Execution status.</p>}
        {validation && <p role="alert" className="simulation-error">{validation}</p>}
      </div>
    </Panel>
    <div className="simulator-layout">
      <div className="simulator-column">
        <Panel title="Teaching viewport" icon="cube" extra={<Badge tone="accent">Simulation only</Badge>}>
          <SimulationViewport theme={theme} manual previewTcp={preview && !active ? tcp : undefined} />
          <div className="teach-form">
            <div className="simulation-actions"><button type="button" disabled={!step || active} onClick={() => setPreview(!preview)}>
              {preview ? 'Hide Step Preview' : 'Preview Step'}</button></div>
            {preview && !active && target && tcp && <>
              <p>Target pose (base, shoulder, elbow, wrist, gripper) · {Object.values(target).map((value) => value.toFixed(1)).join(' / ')}°</p>
              <p>Estimated TCP (X, Y, Z) · {tcp.map((value) => value.toFixed(1)).join(', ')} mm</p>
            </>}
          </div>
        </Panel>
        <EndEffectorInfo />
        <RobotStatus backend={backend} mode="Teach & Repeat Simulation" />
      </div>
      <div className="simulator-column">
        <ManualJointControls jog={jog} />
        <CustomPosePanel />
      </div>
    </div>
    <TaskSettings task={draft} update={setDraft} locked={active || recording} canReplace={canReplace}
      replace={(next) => { setDraft(next); setSelected(null); setPreview(false); setValidation('') }} />
    <TaskEditor key={draft.id} task={draft} update={(steps) => setDraft({ ...draft, steps })} selected={selected}
      select={(id) => { setSelected(id); setPreview(false) }} locked={active || recording} />
    <ExecutionPanels />
  </div>
}
