import { useExecution } from '../../robotics/automation/AutomationProvider'
import { totalCycles } from '../../robotics/automation/tasks'
import { Panel, Badge } from '../Panel'
import { useSimulationStop } from '../../robotics/conveyor/ConveyorProvider'

const seconds = (ms: number) => (ms / 1000).toFixed(1) + ' s'

export function ActiveAutomation() {
  const { execution } = useExecution()
  const stopAll = useSimulationStop()
  if (execution.status !== 'Running' && execution.status !== 'Paused') return null
  return <section className="quick-controls automation-banner" aria-label="Active automation">
    <div><h2>{execution.task?.name}</h2>
      <p>{execution.status} · Cycle {execution.cycle} · {execution.cycles} completed · {execution.task?.steps[execution.step]?.name}</p></div>
    <div className="simulation-actions">
      <a href="#teach-repeat">Teach &amp; Repeat</a>
      <button type="button" className="simulation-stop" onClick={() => stopAll('Teach & Repeat')}>Stop active simulation</button>
    </div>
  </section>
}

export function ExecutionPanels() {
  const { execution } = useExecution()
  const { task, status, cycle, step, cycles, completedSteps, elapsedMs, delayMs, log, phase, cancellations, errors, cycleMs } = execution
  const total = task ? totalCycles(task.repeat) : null
  const progress = task && total ? 100 * completedSteps / (task.steps.length * total) : null

  return <div className="teach-grid">
    <Panel title="Execution status" icon="clock" extra={<Badge>{status}</Badge>}>
      <dl className="reading-list">
        <div><dt>Task snapshot</dt><dd>{task?.name ?? 'None'}</dd></div>
        <div><dt>Current cycle</dt><dd>{cycle || '—'} / {total ?? (task ? 'Continuous' : '—')}</dd></div>
        <div><dt>Completed cycles / remaining</dt><dd>{cycles} / {total === null ? '—' : total - cycles}</dd></div>
        <div><dt>Completed steps</dt><dd>{completedSteps}</dd></div>
        <div><dt>Elapsed simulation time</dt><dd>{seconds(elapsedMs)}</dd></div>
        <div><dt>Average completed cycle</dt><dd>{cycles ? seconds(cycleMs / cycles) : '—'}</dd></div>
        <div><dt>Active delay remaining</dt><dd>{delayMs ? seconds(delayMs) : '—'}</dd></div>
        <div><dt>Session cancellations / errors</dt><dd>{cancellations} / {errors}</dd></div>
      </dl>
      {progress !== null && <label className="teach-progress">Completed step progress {Math.round(progress)}%
        <progress value={progress} max={100} /></label>}
    </Panel>
    <Panel title="Execution timeline" icon="tasks">
      <ol className="teach-sequence timeline">
        {task?.steps.map((item, index) => {
          const state = index < step || status === 'Completed' ? 'Completed' : index > step ? 'Pending'
            : status === 'Paused' ? 'Paused' : status === 'Stopped' ? 'Cancelled' : status === 'Failed' ? 'Failed'
            : status === 'Running' ? phase === 'delay' ? 'Active delay' : 'Active move' : 'Pending'
          return <li className={index === step && status !== 'Completed' ? 'selected' : ''} key={item.id}>
            <strong>{index + 1}. {item.name}</strong> <Badge>{state}</Badge>
            <p>{item.type} · {item.speed}°/s · {item.delayMs} ms</p>
            {index === step && (status === 'Running' || status === 'Paused') &&
              <p>{phase === 'delay' ? 'Delay' : 'Movement'} progress · {Math.round(execution.stepProgress * 100)}%</p>}
            {item.type === 'Move to pose' && <p>Target {Object.values(item.pose).map((value) => value.toFixed(1)).join(' / ')}°</p>}
          </li>
        })}
      </ol>
      {!task && <p className="manual-feedback simulation-note">Play a task to populate the timeline.</p>}
    </Panel>
    <Panel title="Execution log" icon="tasks">
      <ol className="manual-history">{log.map((entry, index) => <li key={index}>{entry}</li>)}</ol>
      {!log.length && <p className="manual-feedback simulation-note">No execution events this session.</p>}
    </Panel>
  </div>
}
