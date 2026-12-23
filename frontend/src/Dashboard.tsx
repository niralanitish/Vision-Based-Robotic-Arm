import type { ActivityEvent } from './components/BackendStatus'
import { Icon, type IconName } from './components/Icon'
import { Badge, Panel } from './components/Panel'
import { SimulationViewport } from './components/simulator/SimulationPreview'
import { TaskSummary } from './components/tasks/TaskSummary'
import { ConveyorDashboard } from './components/conveyor/ConveyorStatus'
import { AIStatus } from './components/ai/AIStatus'
import { DashboardVision } from './components/vision/VisionPanels'
import { DashboardHardware } from './components/hardware/HardwarePanels'
import { AutomationStatus } from './components/autonomous/AutomationPanels'
import { lazy, Suspense } from 'react'
import { useConveyor } from './robotics/conveyor/ConveyorProvider'
import { useRobot } from './robotics/RobotProvider'
import { jointIds } from './robotics/types'

const CartesianSummary = lazy(() => import('./components/cartesian/CartesianSummary').then((mod) => ({ default: mod.CartesianSummary })))

interface StatusItem {
  label: string
  value: string
  icon: IconName
}

const overview: StatusItem[] = [
  { label: 'Hardware connection', value: 'Disconnected', icon: 'plug' },
  { label: 'Operation mode', value: 'Simulation', icon: 'cube' },
]

const modes = [
  { label: 'Manual Control', icon: 'manual', page: 'manual-control' },
  { label: 'Teach & Repeat', icon: 'teach', page: 'teach-repeat' },
  { label: 'AI Command Control', icon: 'ai', page: 'ai-control' },
] satisfies { label: string; icon: IconName; page: string }[]

const metrics = ['Completed tasks', 'Successful picks', 'Failed picks', 'Success rate', 'Average cycle time']
const controls = [
  { label: 'Start', icon: 'play' },
  { label: 'Pause', icon: 'pause' },
  { label: 'Stop', icon: 'stop' },
  { label: 'Home', icon: 'home' },
] satisfies { label: string; icon: IconName }[]

function ArmStatus() {
  const { state } = useRobot()
  const activity = state.demo ? 'Demo running' : state.jogging ? 'Jogging' : state.running ? 'Moving' : state.stopped ? 'Stopped' : 'Idle'
  return <div className="overview-card">
    <span className="tile-icon"><Icon name="robot" /></span>
    <div><span className="item-label">Robotic arm simulation</span><strong>{activity}</strong></div>
  </div>
}

function JointStatus() {
  const { controller, state } = useRobot()
  return <Panel title="Joint Status" icon="robot" extra={<Badge tone="accent">Simulated</Badge>}>
    <dl className="reading-list">
      {jointIds.map((id) => <div key={id}><dt>{controller.config.joints[id].label}</dt>
        <dd data-simulated={id}>{state.current[id].toFixed(1)}°</dd></div>)}
    </dl>
  </Panel>
}

function ConveyorOverview() {
  const { state } = useConveyor()
  return <div className="overview-card">
    <span className="tile-icon"><Icon name="conveyor" /></span>
    <div><span className="item-label">Virtual conveyor</span><strong>{state.mode}</strong></div>
  </div>
}

export function Dashboard({ events, theme }: { events: ActivityEvent[]; theme: 'dark' | 'light' }) {
  return (
    <>
      <section className="overview" aria-label="System overview">
        <ArmStatus />
        <ConveyorOverview />
        {overview.map(({ label, value, icon }) => (
          <div key={label} className="overview-card">
            <span className="tile-icon"><Icon name={icon} /></span>
            <div><span className="item-label">{label}</span>
              <strong className={value === 'Simulation' ? 'accent-text' : value === 'Disconnected' ? 'warning-text' : ''}>{value}</strong>
            </div>
          </div>
        ))}
      </section>

      <div className="dashboard-grid">
        <Panel title="Robotic Arm Preview" icon="robot" extra={<Badge tone="accent">Simulation</Badge>}>
          <SimulationViewport preview theme={theme} />
          <div className="panel-footer"><span>Drag to orbit · scroll or pinch to zoom</span><a href="#simulator">3D Simulator <Icon name="arrow" size={15} /></a></div>
        </Panel>
        <DashboardVision />
      </div>

      <div className="dashboard-grid secondary-grid">
        <Suspense fallback={null}><CartesianSummary /></Suspense>
        <AutomationStatus dashboard />
        <DashboardHardware />
        <Panel title="Operation Modes" icon="manual">
          <div className="mode-list">
            {modes.map(({ label, icon, page }) => (
              <a key={page} href={`#${page}`}><Icon name={icon} size={17} /><span>{label}</span>
                <Badge tone="positive">Available</Badge>
                <Icon name="arrow" size={14} /></a>
            ))}
          </div>
        </Panel>
        <JointStatus />
        <ConveyorDashboard />
      </div>

      <div className="dashboard-grid">
        <TaskSummary />
        <AIStatus dashboard />
        <Panel title="Performance Overview" icon="chart" extra={<Badge>No telemetry</Badge>}>
          <dl className="metric-list">
            {metrics.map((metric) => <div key={metric}><dt>{metric}</dt><dd aria-label="No data">—</dd></div>)}
          </dl>
        </Panel>
        <Panel title="Activity Log" icon="clock" extra={<Badge>This session</Badge>}>
          {events.length ? <ol className="events">
            {events.map(({ id, time, message, tone }) => (
              <li key={id}><span className="event-icon" data-tone={tone}><Icon name={tone === 'positive' ? 'check' : 'cross'} size={14} /></span>
                <span>{message}</span><time dateTime={time.toISOString()}>{time.toLocaleTimeString()}</time>
              </li>
            ))}
          </ol> : <p className="empty-message">Waiting for the first backend check.</p>}
        </Panel>
      </div>
    </>
  )
}

export function QuickControls() {
  return (
    <section className="quick-controls" aria-labelledby="quick-title">
      <div><h2 id="quick-title">Quick Controls</h2><p id="control-reason">Hardware disconnected</p></div>
      <div className="control-buttons">
        {controls.map(({ label, icon }) => (
          <button key={label} type="button" disabled aria-describedby="control-reason"><Icon name={icon} size={15} />{label}</button>
        ))}
      </div>
    </section>
  )
}
