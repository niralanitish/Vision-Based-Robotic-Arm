import { useMemo, useState } from 'react'
import { Badge, Panel } from '../components/Panel'
import { runtime, SensorReadings } from '../components/conveyor/ConveyorStatus'
import { SimulationViewport } from '../components/simulator/SimulationPreview'
import { conveyorConfig as config, objectCatalog, type ObjectKind } from '../robotics/conveyor/config'
import { observe } from '../robotics/conveyor/controller'
import { useConveyor, useSimulationStop } from '../robotics/conveyor/ConveyorProvider'
import { evaluateConveyorStation } from '../robotics/conveyor/reachability'

const kinds = Object.keys(objectCatalog) as ObjectKind[]

export function ConveyorControlPage({ theme }: { theme: 'dark' | 'light' }) {
  const { controller, state: s } = useConveyor()
  const stop = useSimulationStop()
  const [kind, setKind] = useState<ObjectKind>('metal')
  const [reference, setReference] = useState<ObjectKind>('metal')
  const [message, setMessage] = useState('')
  const ready = s.objects.find((item) => item.id === s.readyId)
  const referenceKind = ready?.kind ?? reference
  const reach = useMemo(() => evaluateConveyorStation(s.distance, s.height, referenceKind), [s.distance, s.height, referenceKind])
  const observation = ready && observe(ready, s)
  const active = s.objects.filter((o) => o.phase !== 'Removed' && o.phase !== 'Exited conveyor')

  return <div className="teach-workspace">
    <Panel title="Conveyor controls" icon="conveyor" extra={<Badge tone={s.mode === 'Running' ? 'positive' : 'accent'}>{s.mode}</Badge>}>
      <div className="teach-form">
        <div className="simulation-actions">
          <button type="button" disabled={s.mode === 'Running' || !!s.readyId} onClick={() => controller.command({ type: 'start' })}>Start</button>
          <button type="button" disabled={s.mode !== 'Running'} onClick={() => controller.command({ type: 'pause' })}>Pause</button>
          <button type="button" disabled={s.mode === 'Running' || s.globalStopped || !!s.readyId} onClick={() => controller.command({ type: 'resume' })}>Resume</button>
          <button type="button" onClick={() => controller.command({ type: 'stop' })}>Stop Conveyor</button>
          <button type="button" onClick={() => {
            if (window.confirm('Reset the conveyor, objects and conveyor event log?')) controller.command({ type: 'reset' })
          }}>Reset Conveyor</button>
          <button type="button" className="simulation-stop" onClick={() => stop()}>Global Simulation Stop</button>
        </div>
        <div className="teach-fields">
          <label>Set belt speed · {s.speed} mm/s<input type="range" min={config.speed.min} max={config.speed.max} value={s.speed}
            onChange={(event) => controller.command({ type: 'speed', speed: event.target.valueAsNumber })} /></label>
          <label className="conveyor-toggle"><input type="checkbox" checked={s.autoStop}
            onChange={(event) => controller.setAutoStop(event.target.checked)} /> Automatic picking-station stop</label>
        </div>
        <p className="simulation-note">{s.globalStopped ? 'Global stop is active. Use Start to explicitly restart the belt.' :
          'Global Simulation Stop controls software motion. Physical hardware is disconnected.'}</p>
      </div>
    </Panel>
    <div className="simulator-layout">
      <Panel title="Conveyor and robot workspace" icon="cube" extra={<Badge tone="accent">Provisional geometry</Badge>}>
        <SimulationViewport theme={theme} conveyor={controller} />
      </Panel>
      <div className="simulator-column">
        <Panel title="Sensor monitor" icon="conveyor" extra={<Badge>Simulated</Badge>}>
          <SensorReadings state={s} />
        </Panel>
        <Panel title="Picking station" icon="robot">
          <div className="teach-form">
            <p>Station surface (X, Y, Z) · 0, { -s.distance }, {s.height} mm</p>
            <label>Surface height · {s.height} mm<input type="range" min={config.placement.minHeight} max={config.placement.maxHeight}
              value={s.height} onChange={(event) => controller.setPlacement(event.target.valueAsNumber, s.distance)} /></label>
            <label>Offset along −Y · {s.distance} mm<input type="range" min={config.placement.minDistance} max={config.placement.maxDistance}
              value={s.distance} onChange={(event) => controller.setPlacement(s.height, event.target.valueAsNumber)} /></label>
            <label>Reference object<select value={reference} onChange={(event) => setReference(event.target.value as ObjectKind)}>
              {kinds.map((id) => <option key={id} value={id}>{objectCatalog[id].name}</option>)}
            </select></label>
            <p><strong>{reach.status}</strong></p>
            <p className="simulation-note">{objectCatalog[referenceKind].name} grasp center · {reach.target.join(', ')} mm.
              Closest sampled TCP is {reach.closestDistance.toFixed(1)} mm away. Workspace estimate only.</p>
            {observation && <div className="task-detail">
              <strong>{observation.id} ready for picking</strong>
              <span>Object center · {observation.position.join(', ')} mm</span>
              <span>Ultrasonic {observation.presenceObserved ? 'observed' : 'unobserved'} · Inductive {observation.metal}</span>
              <div className="simulation-actions">
                <button type="button" onClick={() => controller.acknowledge()}>Acknowledge Object</button>
                <button type="button" onClick={() => controller.remove(observation.id)}>Remove Ready Object</button>
              </div>
            </div>}
          </div>
        </Panel>
      </div>
    </div>
    <div className="teach-grid">
      <Panel title="Object management" icon="tasks" extra={<Badge>{active.length} / {config.capacity}</Badge>}>
        <div className="teach-form">
          <label>Virtual object<select value={kind} onChange={(event) => setKind(event.target.value as ObjectKind)}>
            {kinds.map((id) => <option key={id} value={id}>{objectCatalog[id].name}</option>)}
          </select></label>
          <div className="simulation-actions">
            <button type="button" onClick={() => setMessage(controller.add(kind) ? '' : 'Conveyor capacity reached.')}>Add Object</button>
            <button type="button" onClick={() => setMessage(controller.addMixed() ? '' : 'The mixed sequence needs six open places.')}>Add Mixed Sequence</button>
            <button type="button" disabled={!active.length} onClick={() => {
              if (window.confirm('Remove all queued and on-belt objects?')) controller.remove()
            }}>Clear Conveyor</button>
          </div>
          {message && <p role="status">{message}</p>}
          {!s.objects.length && <p>Object queue is empty.</p>}
          <ul className="teach-sequence timeline">{s.objects.map((object) => {
            const item = objectCatalog[object.kind]
            const position = observe(object, s).position
            return <li key={object.id}>
              <strong>{object.id} · {item.name}</strong>
              <p>{object.phase} · Inductive {object.metal}</p>
              {!['Queued', 'Removed', 'Exited conveyor'].includes(object.phase) && <p>Center {position.map((value) => value.toFixed(1)).join(', ')} mm</p>}
              {active.includes(object) && <div className="simulation-actions"><button type="button" onClick={() => controller.remove(object.id)}>Remove {object.id}</button></div>}
            </li>
          })}</ul>
        </div>
      </Panel>
      <Panel title="Conveyor metrics" icon="chart" extra={<Badge>Simulated</Badge>}>
        <dl className="reading-list">
          <div><dt>Inserted</dt><dd>{s.metrics.inserted}</dd></div>
          <div><dt>Ultrasonic objects observed</dt><dd>{s.metrics.presence}</dd></div>
          <div><dt>Inductive metal signals</dt><dd>{s.metrics.metal}</dd></div>
          <div><dt>Passed inductive region without signal</dt><dd>{s.metrics.noSignal}</dd></div>
          <div><dt>Station arrivals</dt><dd>{s.metrics.arrived}</dd></div>
          <div><dt>Removed / exited</dt><dd>{s.metrics.removed} / {s.metrics.exited}</dd></div>
          <div><dt>Operating time</dt><dd>{runtime(s.operatingMs)}</dd></div>
        </dl>
      </Panel>
      <Panel title="Conveyor event log" icon="clock">
        <ol className="manual-history">{s.events.map((event) => <li key={event.id}>{event.text}
          {event.objectId && ' · ' + event.objectId}<br /><time>{runtime(event.atMs)}</time></li>)}</ol>
        {!s.events.length && <p className="manual-feedback simulation-note">No conveyor events this session.</p>}
      </Panel>
    </div>
  </div>
}
