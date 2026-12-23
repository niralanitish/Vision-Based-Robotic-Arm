import { useState } from 'react'
import { useRobot } from '../../robotics/RobotProvider'
import { jointIds, type JointId, type JointPositions } from '../../robotics/types'
import { Badge, Panel } from '../Panel'

function poseInputs(pose: JointPositions) {
  return Object.fromEntries(jointIds.map((id) => [id, String(Number(pose[id].toFixed(3)))])) as Record<JointId, string>
}

export function CustomPosePanel() {
  const { controller } = useRobot()
  const [inputs, setInputs] = useState(() => poseInputs(controller.config.home))
  const [message, setMessage] = useState('')
  return <Panel title="Custom pose" icon="tasks">
    <form className="manual-panel" noValidate onSubmit={(event) => {
      event.preventDefault()
      const targets = Object.fromEntries(jointIds.map((id) => [id, inputs[id].trim() ? Number(inputs[id]) : NaN]))
      const result = controller.command({ targets, context: { source: 'Manual', kind: 'Custom pose' } })
      setMessage(result.ok ? 'Pose accepted.' : result.reason)
    }}>
      <div className="pose-fields">
        {jointIds.map((id) => {
          const { label, limits: [min, max] } = controller.config.joints[id]
          return <label key={id}>{label} (°)
            <input type="number" aria-label={label + ' pose angle'} min={min} max={max} step="any" value={inputs[id]}
              onChange={(event) => { setInputs({ ...inputs, [id]: event.target.value }); setMessage('') }} />
          </label>
        })}
      </div>
      <div className="simulation-actions">
        <button type="submit">Apply Pose</button>
        <button type="button" onClick={() => { setInputs(poseInputs(controller.config.home)); setMessage('') }}>Reset Inputs</button>
        <button type="button" onClick={() => { setInputs(poseInputs(controller.getSnapshot().current)); setMessage('') }}>Copy Current Pose</button>
      </div>
      {message && <p className="simulation-note" role="status">{message}</p>}
    </form>
  </Panel>
}

export function ManualQuickControls({ stop }: { stop: () => void }) {
  const { controller } = useRobot()
  const [closed, open] = controller.config.joints.gripper.limits
  return <section className="quick-controls simulator-quick" aria-label="Manual quick controls">
    <div><h2>Quick controls</h2><p>Simulation stop holds the current pose. Physical emergency stop is unavailable.</p></div>
    <div className="simulation-actions">
      <button type="button" onClick={() => controller.home('Manual')}>Home</button>
      <button type="button" className="simulation-stop" onClick={stop}>Simulation Stop</button>
      <button type="button" onClick={() => controller.command({ targets: { gripper: open }, context: { source: 'Manual', kind: 'Open gripper' } })}>Open Gripper</button>
      <button type="button" onClick={() => controller.command({ targets: { gripper: closed }, context: { source: 'Manual', kind: 'Close gripper' } })}>Close Gripper</button>
    </div>
  </section>
}

export function RobotStatus({ backend, mode = 'Manual Simulation' }: { backend: string; mode?: string }) {
  const { state } = useRobot()
  const status = state.jogging ? 'Jogging' : state.running ? 'Moving' : state.lastError ? 'Command rejected' : state.stopped ? 'Stopped' : 'Idle'
  return <Panel title="Robot status" icon="robot" extra={<Badge tone={state.running ? 'accent' : 'muted'}>{status}</Badge>}>
    <dl className="reading-list">
      <div><dt>Operation mode</dt><dd>{mode}</dd></div>
      <div><dt>Hardware connection</dt><dd>Disconnected</dd></div>
      <div><dt>Backend connection</dt><dd>{backend}</dd></div>
      <div><dt>Active command source</dt><dd>{state.source ?? 'None'}</dd></div>
    </dl>
    {state.lastError && <p className="manual-feedback simulation-error" role="alert">{state.lastError}</p>}
    <p className="manual-feedback simulation-note">Simulation runs locally. Hardware integration is pending.</p>
  </Panel>
}

export function CommandHistory() {
  const { state, controller } = useRobot()
  return <Panel title="Command history" icon="clock" extra={<span className="simulation-actions">
    <button type="button" onClick={controller.clearHistory} disabled={!state.history.length}>Clear History</button>
  </span>}>
    {state.history.length ? <ul className="manual-history">
      {state.history.map((entry) => <li key={entry.id}>
        <div><strong>{entry.kind}</strong> · {entry.source} <time dateTime={new Date(entry.time).toISOString()}>{new Date(entry.time).toLocaleTimeString()}</time></div>
        <div>{entry.requested}</div>
        <div>{entry.status === 'Rejected' ? 'Rejected' : 'Accepted · ' + (entry.status === 'Accepted' ? 'In progress' : entry.status)}
          {entry.detail && ' · ' + entry.detail}</div>
      </li>)}
    </ul> : <p className="manual-feedback simulation-note">No manual commands in this session.</p>}
  </Panel>
}
