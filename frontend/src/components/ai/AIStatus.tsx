import { Badge, Panel } from '../Panel'
import { useCommands, useCommandProgress } from '../../robotics/commands/CommandProvider'
import { useTaskData } from '../../robotics/automation/TaskDataProvider'
import { useExecution } from '../../robotics/automation/AutomationProvider'
import { providerName } from '../../robotics/commands/commands'

export function AIStatus({ dashboard = false }: { dashboard?: boolean }) {
  const { provider } = useCommands()
  const { online } = useTaskData()
  const progress = useCommandProgress()
  const { execution } = useExecution()
  return <Panel title={dashboard ? 'AI Command Control' : 'AI provider and execution'} icon="ai" extra={<Badge tone={provider?.gemini.available || provider?.ollama.available ? 'positive' : 'accent'}>{provider?.gemini.available ? 'Gemini configured' : provider?.ollama.available ? 'Local model available' : 'Deterministic available'}</Badge>}>
    <dl className="reading-list">
      <div><dt>Gemini cloud</dt><dd>{provider?.gemini.configured ? 'Configured · checked on use' : 'Unconfigured or unavailable'}</dd></div>
      <div><dt>Gemini model</dt><dd>{provider?.gemini.model ?? '—'}</dd></div>
      <div><dt>Ollama</dt><dd>{provider?.ollama.connected ? 'Connected' : online ? 'Unavailable or checking' : 'Backend unavailable'}</dd></div>
      <div><dt>Ollama model</dt><dd>{provider?.ollama.model ?? '—'}</dd></div>
      <div><dt>Deterministic command mode</dt><dd>Available offline</dd></div>
      <div><dt>Backend</dt><dd>{online ? 'Connected' : 'Unavailable or checking'}</dd></div>
      <div><dt>Interpretation source</dt><dd>{progress.source ? providerName[progress.source] : '—'}</dd></div>
      <div><dt>Command status</dt><dd>{progress.status}{progress.index ? ' · ' + progress.index + '/' + progress.count : ''}</dd></div>
      <div><dt>Active task</dt><dd>{execution.task?.name ?? 'None'} · {execution.status} · {execution.cycles} completed</dd></div>
    </dl>
    {progress.message && <p className="manual-feedback" role="status">{progress.message}</p>}
    {dashboard && <div className="panel-footer"><span>Simulation only</span><a href="#ai-control">Open AI Control</a></div>}
  </Panel>
}
