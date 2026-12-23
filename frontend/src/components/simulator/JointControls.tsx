import { useState } from 'react'
import { useRobot } from '../../robotics/RobotProvider'
import { useSimulationStop } from '../../robotics/conveyor/ConveyorProvider'
import { jointIds, type CommandResult } from '../../robotics/types'
import { Badge, Panel } from '../Panel'

export function JointControls() {
  const { controller, state } = useRobot()
  const { joints, speed } = controller.config
  const [error, setError] = useState('')
  const status = state.demo ? 'Demo running' : state.running ? 'Moving' : 'Idle'

  function handle(result: CommandResult) {
    setError(result.ok ? '' : result.reason)
  }

  return (
    <Panel title="Joint controls" icon="manual" extra={<Badge tone={state.running ? 'accent' : 'muted'}>{status}</Badge>}>
      <div className="joint-controls">
        <p className="simulation-note">Simulation only. Values are in degrees. Gripper angle represents jaw travel.</p>
        {jointIds.map((id) => {
          const { label, limits: [min, max] } = joints[id]
          return <div key={id} className="joint-control">
            <div className="joint-control-heading">
              <label htmlFor={`joint-${id}`}>{label}</label>
              <span>Current <strong data-current={id}>{state.current[id].toFixed(1)}°</strong></span>
              <span>Target <strong data-target={id}>{state.target[id].toFixed(1)}°</strong></span>
            </div>
            <input id={`joint-${id}`} type="range" min={min} max={max} step={0.5}
              value={state.target[id]} onChange={(event) => handle(controller.command({ targets: { [id]: event.target.valueAsNumber } }))} />
            <div className="joint-range"><span>{min}°</span><span>{max}°</span></div>
          </div>
        })}
        <div className="joint-control">
          <div className="joint-control-heading"><label htmlFor="simulation-speed">Speed</label><span>{state.speed}°/s</span></div>
          <input id="simulation-speed" type="range" min={speed.min} max={speed.max} value={state.speed}
            onChange={(event) => handle(controller.setSpeed(event.target.valueAsNumber))} />
        </div>
        {error && <p className="simulation-error" role="alert">{error}</p>}
      </div>
    </Panel>
  )
}

export function SimulatorQuickControls() {
  const { controller, state } = useRobot()
  const stopAll = useSimulationStop()
  const [error, setError] = useState('')
  const [closed, open] = controller.config.joints.gripper.limits
  function handle(result: CommandResult) {
    setError(result.ok ? '' : result.reason)
  }

  return <section className="quick-controls simulator-quick" aria-label="Simulation quick controls">
    <h2>Quick controls</h2>
    <div className="simulation-actions">
      <button type="button" onClick={() => handle(controller.home('Simulator'))}>Home</button>
      <button type="button" className="simulation-stop" onClick={() => { stopAll('Simulator'); setError('') }} disabled={!state.running}>Simulation stop</button>
      <button type="button" onClick={() => handle(controller.command({ targets: { gripper: open }, context: { source: 'Simulator', kind: 'Open gripper' } }))}>Open gripper</button>
      <button type="button" onClick={() => handle(controller.command({ targets: { gripper: closed }, context: { source: 'Simulator', kind: 'Close gripper' } }))}>Close gripper</button>
      <button type="button" className="simulation-demo" onClick={() => handle(controller.startDemo('Simulator'))} disabled={state.demo}>Run demonstration</button>
    </div>
    {error && <p className="simulation-error" role="alert">{error}</p>}
  </section>
}
