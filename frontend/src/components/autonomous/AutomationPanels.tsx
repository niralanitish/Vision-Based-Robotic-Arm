import { Panel, Badge } from '../Panel'
import { useAutonomous } from '../../robotics/autonomous/AutonomousProvider'
import { useConveyor } from '../../robotics/conveyor/ConveyorProvider'
import { useCommands } from '../../robotics/commands/CommandProvider'
import type { AutonomousController } from '../../robotics/autonomous/controller'

export function AutomationTimeline({ items }: { items: ReturnType<AutonomousController['getSnapshot']>['timeline'] }) {
  return <Panel title="Autonomous operation timeline" icon="clock">
    <div className="teach-form">{items.length ? <ol className="auto-timeline">
      {items.map((item) => <li key={item.id}><time>{(item.at/1000).toFixed(1)} s</time>
        <strong>{item.state}</strong>{item.object && <span>{item.object}</span>}{item.detail && <small>{item.detail}</small>}</li>)}
    </ol> : <p>No autonomous activity in this session.</p>}</div>
  </Panel>
}

export function AutomationStatus({ dashboard = false }: { dashboard?: boolean }) {
  const { state } = useAutonomous()
  const { state: belt } = useConveyor()
  const metrics = state?.metrics
  return <Panel title="Autonomous Simulation" icon="conveyor" extra={<Badge tone={state?.status === 'Running' ? 'positive' : 'accent'}>{state?.status ?? 'Loading'}</Badge>}>
    <dl className="reading-list">
      <div><dt>State</dt><dd>{state?.phase ?? '—'}</dd></div>
      <div><dt>Sorting mode</dt><dd>{state?.activeMode ?? state?.rules.mode ?? '—'}</dd></div>
      <div><dt>Active object</dt><dd>{state?.active ?? '—'}</dd></div>
      <div><dt>Selected destination</dt><dd>{state?.observed?.destination ?? '—'}</dd></div>
      <div><dt>Conveyor</dt><dd>{belt.mode}</dd></div>
      <div><dt>Completed cycles</dt><dd>{metrics?.cycles ?? 0}</dd></div>
      <div><dt>Simulated placement success</dt><dd>{metrics?.processed ? (100*metrics.placements/metrics.processed).toFixed(1) + '%' : '—'}</dd></div>
    </dl>
    {dashboard && <div className="panel-footer"><span>{state?.timeline[0]?.state ?? 'Available offline'}</span><a href="#autonomous">Open autonomy workspace</a></div>}
  </Panel>
}

export function AutomationNotice() {
  const { state } = useAutonomous()
  const { engine } = useCommands()
  if (!state || !['Running', 'Paused', 'Waiting for recovery'].includes(state.status)) return null
  return <div className="panel-footer">
    <a href="#autonomous">Autonomous simulation · {state.phase}</a>
    <div className="simulation-actions"><button type="button" className="simulation-stop" onClick={() => engine.globalStop()}>Global Simulation Stop</button></div>
  </div>
}
