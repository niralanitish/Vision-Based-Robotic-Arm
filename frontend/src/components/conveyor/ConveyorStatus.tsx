import { useConveyor, useSimulationStop } from '../../robotics/conveyor/ConveyorProvider'
import type { ConveyorState } from '../../robotics/conveyor/types'
import { Badge, Panel } from '../Panel'

export const runtime = (ms: number) => (ms / 1000).toFixed(2) + ' s belt time'

export function SensorReadings({ state }: { state: ConveyorState }) {
  const u = state.ultrasonic
  const i = state.inductive
  return <dl className="reading-list">
    <div><dt>Ultrasonic</dt><dd>{u.objectId ? 'Presence · ' + u.objectId : 'No object'}</dd></div>
    <div><dt>Simulated surface distance</dt><dd>{u.distance === null ? '—' : u.distance.toFixed(1) + ' mm'}</dd></div>
    <div><dt>Last ultrasonic detection</dt><dd>{u.lastAtMs === null ? '—' : runtime(u.lastAtMs)}</dd></div>
    <div><dt>Inductive output</dt><dd>{i.objectId ? 'Active · Metal signal · ' + i.objectId : 'Inactive'}</dd></div>
    <div><dt>Last inductive detection</dt><dd>{i.lastAtMs === null ? '—' : runtime(i.lastAtMs)}</dd></div>
  </dl>
}

export function ConveyorDashboard() {
  const { state } = useConveyor()
  const physical = state.objects.filter((item) => !['Queued', 'Removed', 'Exited conveyor'].includes(item.phase))
  const recent = state.events.filter((event) => /ultrasonic|inductive/i.test(event.text)).slice(0, 3)
  return <Panel title="Virtual conveyor" icon="conveyor" extra={<Badge tone={state.mode === 'Running' ? 'positive' : 'accent'}>{state.mode}</Badge>}>
    <dl className="reading-list">
      <div><dt>Belt speed</dt><dd>{state.mode === 'Running' ? state.speed : 0} mm/s</dd></div>
      <div><dt>Objects on belt</dt><dd>{physical.length}</dd></div>
      <div><dt>Ready for picking</dt><dd>{state.readyId ?? 'None'}</dd></div>
      <div><dt>Objects with a metal signal</dt><dd>{state.metrics.metal}</dd></div>
      <div><dt>Objects passing without a signal</dt><dd>{state.metrics.noSignal}</dd></div>
    </dl>
    <SensorReadings state={state} />
    {!!recent.length && <ul className="manual-history">{recent.map((event) => <li key={event.id}>{event.text} · {event.objectId}</li>)}</ul>}
    <div className="panel-footer"><span>Simulated readings</span><a href="#conveyor-control">Conveyor Control</a></div>
  </Panel>
}

export function ConveyorRunningNotice() {
  const { state } = useConveyor()
  const stop = useSimulationStop()
  if (state.mode !== 'Running' && !state.readyId) return null
  return <section className="quick-controls automation-banner">
    <h2>Virtual conveyor · {state.readyId ? state.readyId + ' ready' : 'Running at ' + state.speed + ' mm/s'}</h2>
    <div className="simulation-actions"><a href="#conveyor-control">Conveyor Control</a>
      <button className="simulation-stop" type="button" onClick={() => stop()}>Global Simulation Stop</button></div>
  </section>
}
