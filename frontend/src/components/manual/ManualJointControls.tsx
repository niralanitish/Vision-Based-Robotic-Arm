import { useState } from 'react'
import { useRobot } from '../../robotics/RobotProvider'
import { jointIds, type JointId } from '../../robotics/types'
import { Panel } from '../Panel'
import { AngleInput, CommandRange } from './CommandInputs'
import type { useJog } from './useJog'

type Jog = ReturnType<typeof useJog>

function JointRow({ id, jog }: { id: JointId; jog: Jog }) {
  const { state, controller } = useRobot()
  const [preview, setPreview] = useState<number | null>(null)
  const { label, limits: [min, max] } = controller.config.joints[id]
  const current = state.current[id]
  const target = state.target[id]
  const status = state.jogging === id ? 'Jogging' : current === target ? 'Holding' : 'Moving'
  function command(angle: number) {
    controller.command({ targets: { [id]: angle }, context: { source: 'Manual', kind: 'Joint target' } })
  }

  return <section className="joint-control manual-joint" aria-label={label + ' control'}>
    <div className="joint-control-heading">
      <h3>{label}</h3>
      <span>{status}</span>
      <span>Current <strong data-manual-current={id}>{current.toFixed(1)}°</strong></span>
      <span>Target <strong data-manual-target={id}>{target.toFixed(1)}°</strong></span>
    </div>
    <div className="manual-angle">
      <CommandRange label={label + ' slider'} min={min} max={max} step={.1} value={target} onCommit={command} onPreview={setPreview} />
      <AngleInput label={label + ' target angle'} min={min} max={max} value={preview ?? target} onCommit={command} />
    </div>
    <div className="joint-range"><span>Min {min}°</span><span>Max {max}°</span></div>
    <div className="manual-joint-actions simulation-actions">
      {[-5, -1, 1, 5].map((step) => <button type="button" key={step}
        aria-label={label + (step < 0 ? ' decrease ' : ' increase ') + Math.abs(step) + ' degrees'}
        onClick={() => controller.adjust(id, step)}>{step > 0 ? '+' : '−'}{Math.abs(step)}°</button>)}
      {([-1, 1] as const).map((direction) => {
        const name = label + (direction < 0 ? ' jog negative' : ' jog positive')
        const active = jog.active?.startsWith(name + ':') ?? false
        return <button type="button" key={direction} className="jog-button" aria-label={name}
          aria-pressed={active && state.jogging === id}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return
            event.currentTarget.focus({ preventScroll: true })
            event.currentTarget.setPointerCapture(event.pointerId)
            jog.start(name + ':' + event.pointerId, id, direction)
          }}
          onPointerUp={(event) => jog.release(name + ':' + event.pointerId, 'Jog released')}
          onPointerCancel={(event) => jog.release(name + ':' + event.pointerId, 'Pointer cancelled')}
          onLostPointerCapture={(event) => jog.release(name + ':' + event.pointerId, 'Pointer capture lost')}
          onBlur={() => { if (active) jog.release(jog.active, 'Jog focus lost') }}
          onKeyDown={(event) => {
            if (event.altKey || event.ctrlKey || event.metaKey || ![' ', 'Enter'].includes(event.key)) return
            event.preventDefault()
            if (!event.repeat) jog.start(name + ':key', id, direction)
          }}
          onKeyUp={(event) => {
            if (![' ', 'Enter'].includes(event.key)) return
            event.preventDefault()
            jog.release(name + ':key', 'Jog key released')
          }}>{direction < 0 ? 'Hold −' : 'Hold +'}</button>
      })}
    </div>
  </section>
}

export function ManualJointControls({ jog }: { jog: Jog }) {
  const { state, controller } = useRobot()
  const { min, max } = controller.config.speed
  return <Panel title="Joint controls" icon="manual">
    <div className="joint-controls">
      <p className="simulation-note">Logical joint angles in degrees. Gripper angle is jaw travel.</p>
      {jointIds.map((id) => <JointRow key={id} id={id} jog={jog} />)}
      <div className="joint-control">
        <div className="joint-control-heading"><label htmlFor="manual-speed">Movement speed</label><strong>{state.speed}°/s</strong></div>
        <CommandRange id="manual-speed" label="Movement speed" min={min} max={max} step={1} value={state.speed}
          onCommit={(speed) => controller.setSpeed(speed, 'Manual')} />
      </div>
    </div>
  </Panel>
}
