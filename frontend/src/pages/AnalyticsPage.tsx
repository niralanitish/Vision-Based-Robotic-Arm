import { Panel, Badge } from '../components/Panel'
import { AutomationTimeline } from '../components/autonomous/AutomationPanels'
import { useAutonomous } from '../robotics/autonomous/AutonomousProvider'
import { ids, nameOf } from '../robotics/autonomous/planning'
import '../autonomous.css'

export function AnalyticsPage() {
  const { state } = useAutonomous()
  const m = state?.metrics
  if (!m) return <p role="status">Loading simulation analytics…</p>
  const ratio = (value: number, total: number) => total ? (value*100/total).toFixed(1) + '%' : '—'
  return <div className="auto-workspace">
    <div className="dashboard-grid">
      <Panel title="Simulation outcomes" icon="chart" extra={<Badge tone="accent">This browser session</Badge>}>
        <dl className="reading-list">
          {Object.entries({ 'Objects processed': m.processed, 'Successful simulated grasps': m.grasps,
            'Successful simulated placements': m.placements, 'Failed grasps': m.failedGrasps, 'Failed placements': m.failedPlacements,
            'Rejected or refused objects': m.rejected, 'Completed cycles': m.cycles, 'Planning failures': m.planningFailures,
            'IK failures': m.ikFailures,
            'Simulation success rate': ratio(m.placements,m.processed), 'Average complete cycle': m.cycles ? (m.seconds/m.cycles).toFixed(2)+' s' : '—',
            'Completed cycles per active cycle-minute': m.seconds ? (60*m.cycles/m.seconds).toFixed(1) : '—',
          }).map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
        <div className="teach-form"><p className="simulation-note">Success uses verified placements ÷ station attempts. Timing uses completed cycles from station acquisition to safe return, excluding pauses and conveyor wait.</p></div>
      </Panel>
      <Panel title="Destination occupancy and decisions" icon="tasks">
        <div className="teach-form">
          {ids.map((id) => { const count = state!.placements.filter((p) => p.destination.id === id).length
            return <label key={id}>{nameOf(id)} · {count}/1 occupied · {m.byDestination[id]} placed this session
              <meter min="0" max="1" value={count} /></label>
          })}
          <h3>Sorting decisions</h3>
          {Object.entries(m.decisions).length ? Object.entries(m.decisions).map(([label,n]) =>
            <label key={label}>{label} · {n}<meter min="0" max={m.processed} value={n} /></label>) : <p>No sorting decisions yet.</p>}
        </div>
      </Panel>
    </div>
    <AutomationTimeline items={state!.timeline} />
  </div>
}
