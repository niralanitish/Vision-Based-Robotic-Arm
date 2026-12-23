import { useState } from 'react'
import { Badge, Panel } from '../components/Panel'
import { SimulationViewport } from '../components/simulator/SimulationPreview'
import { AutomationStatus, AutomationTimeline } from '../components/autonomous/AutomationPanels'
import { useAutonomous } from '../robotics/autonomous/AutonomousProvider'
import { useCommands } from '../robotics/commands/CommandProvider'
import { forMode } from '../robotics/autonomous/controller'
import { ids, modes, nameOf, type Destination, type DestinationId, type Rules, type Scope } from '../robotics/autonomous/planning'
import { objectCatalog, type ObjectKind } from '../robotics/conveyor/config'
import '../autonomous.css'

export function AutonomousPage({ theme }: { theme: 'dark' | 'light' }) {
  const { controller, state } = useAutonomous()
  const { engine } = useCommands()
  const [scope, setScope] = useState<Scope>('queued')
  const [count, setCount] = useState(3)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState<{ rules: Rules; boxes: Destination[] }>()
  const [mapping, setMapping] = useState<string>()
  if (!controller || !state) return <p role="status">Loading autonomous simulation…</p>
  const control = controller
  const settings = draft ?? state
  const running = state.status === 'Running' || state.status === 'Paused'
  const locked = running || !!state.held
  const edit = (rules = settings.rules, boxes = settings.boxes) => setDraft({ rules, boxes })
  function action(work: () => unknown) {
    setError('')
    try { work() } catch (error) { setError((error as Error).message) }
  }
  function apply() {
    const rules = { ...settings.rules }
    if (mapping !== undefined) {
      rules.mapping = Object.fromEntries(mapping.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
        const [key, value, extra] = line.split('=').map((part) => part.trim())
        if (!key || !value || extra || !ids.includes(value as DestinationId)) throw Error('Write one rule per line, such as metal=A.')
        return [key, value as DestinationId]
      }))
    }
    control.configure(rules, settings.boxes)
    setDraft(undefined); setMapping(undefined)
  }
  return <div className="auto-workspace">
    <div className="simulator-layout">
      <Panel title="Virtual sorting cell" icon="cube" extra={<Badge tone="accent">Simulation only</Badge>}>
        <SimulationViewport theme={theme} conveyor={control.belt} autonomous={control} />
      </Panel>
      <div className="simulator-column">
        <AutomationStatus />
        <Panel title="Run controls" icon="play">
          <div className="teach-form">
            <label>Execution scope<select value={scope} disabled={locked} onChange={(event) => setScope(event.target.value as Scope)}>
              <option value="one">One object</option><option value="fixed">Fixed count</option><option value="queued">Currently queued objects</option>
              <option value="continuous">Continuous until stopped</option>
            </select></label>
            {scope === 'fixed' && <label>Object count<input type="number" min="1" max="20" value={Number.isFinite(count) ? count : ''} onChange={(event) => setCount(event.target.valueAsNumber)} /></label>}
            <div className="simulation-actions">
              <button type="button" disabled={locked} onClick={() => action(() => { control.loadDemo(); setDraft(undefined); setMapping(undefined); setScope('queued') })}>Load mixed demonstration</button>
              <button type="button" disabled={locked || !!draft || mapping !== undefined} onClick={() => action(() => control.start(control.request(scope, count)))}>Start automation</button>
              <button type="button" disabled={state.status !== 'Running'} onClick={() => action(() => control.pause())}>Pause automation</button>
              <button type="button" disabled={state.status !== 'Paused'} onClick={() => action(() => control.resume())}>Resume automation</button>
              <button type="button" disabled={!running} onClick={() => control.stop()}>Stop automation</button>
              <button type="button" className="simulation-stop" onClick={() => engine.globalStop()}>Global Simulation Stop</button>
            </div>
            {state.held && <p>Attached object {state.held.item.id} · kinematic attachment</p>}
            {state.status === 'Waiting for recovery' && <div className="simulation-actions"><button type="button" onClick={() => action(() => control.recover())}>Recover held object to destination</button></div>}
            {(error || state.failure) && <p className="manual-feedback" role="status">{error || state.failure}</p>}
            <div className="simulation-actions">{(Object.keys(objectCatalog) as ObjectKind[]).map((kind) =>
              <button key={kind} type="button" onClick={() => action(() => { if (!control.belt.add(kind)) throw Error('Conveyor queue is full.') })}>Add {objectCatalog[kind].name.toLowerCase()}</button>)}</div>
          </div>
        </Panel>
      </div>
    </div>
    <div className="dashboard-grid">
      <Panel title="Sorting configuration" icon="settings">
        <div className="teach-form">
          <label>Sorting strategy<select value={settings.rules.mode} disabled={locked} onChange={(event) => { edit(forMode(settings.rules, event.target.value as Rules['mode'])); setMapping(undefined) }}>
            {modes.map((mode) => <option key={mode} value={mode}>{{ metal: 'Metal sorting', colour: 'Colour sorting', category: 'Category sorting', waste: 'Waste segregation', transfer: 'Material handling', custom: 'Custom rules' }[mode]}</option>)}
          </select></label>
          <label>Unmatched object<select disabled={locked} value={settings.rules.fallback} onChange={(event) => edit({ ...settings.rules, fallback: event.target.value as Rules['fallback'] })}>
            <option value="wait">Stop at station</option>{ids.map((id) => <option key={id} value={id}>{nameOf(id)}</option>)}
          </select></label>
          {settings.rules.mode === 'transfer' ? <label>Transfer destination<select disabled={locked} value={settings.rules.transfer} onChange={(event) => edit({ ...settings.rules, transfer: event.target.value as DestinationId })}>
            {ids.map((id) => <option key={id} value={id}>{nameOf(id)}</option>)}</select></label>
            : <label>Rule mappings (key=destination)<textarea rows={5} maxLength={1200} disabled={locked}
              value={mapping ?? Object.entries(settings.rules.mapping).map(([key,value]) => key+'='+value).join('\n')}
              onChange={(event) => setMapping(event.target.value)} /></label>}
          <p className="simulation-note">Custom precedence is category, colour, associated sensor result, then virtual material. Metal rules use metal or nonmetal.</p>
          <div className="simulation-actions"><button type="button" disabled={locked} onClick={() => action(apply)}>Apply configuration</button>
            {(draft || mapping !== undefined) && <button type="button" onClick={() => { setDraft(undefined); setMapping(undefined) }}>Discard changes</button>}</div>
        </div>
      </Panel>
      <Panel title="Last station observation" icon="camera">
        <dl className="reading-list">
          {state.observed ? Object.entries({
            Source: 'Virtual conveyor only', Object: state.observed.id, Category: state.observed.category, Colour: state.observed.colour,
            Material: state.observed.material, Ultrasonic: state.observed.presence ? 'Associated presence' : 'No recorded presence',
            Inductive: state.observed.inductive, 'At observation': state.observed.valid ? 'Validated at station' : 'Invalid',
            'Grasp point': state.observed.grasp.map((v) => v.toFixed(1)).join(', ') + ' mm',
            Decision: state.observed.decision, Destination: state.observed.destination ?? 'Waiting',
          }).map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>) : <div><dt>Observations</dt><dd>Waiting for a station arrival</dd></div>}
        </dl>
      </Panel>
    </div>
    <Panel title="Collection zones" icon="tasks">
      <div className="teach-form">
        <p className="simulation-note">Each zone has one non-overlapping slot. Position Z is the placement surface height. Apply configuration before starting.</p>
        <div className="auto-destinations">
          {settings.boxes.map((box) => <fieldset key={box.id}><legend>{nameOf(box.id)} · {state.placements.filter((p) => p.destination.id === box.id).length}/1</legend>
            <div className="auto-dimensions">
              {(['X', 'Y', 'Z'] as const).map((axis, index) => <label key={axis}>Position {axis} (mm)<input type="number" step="any" disabled={locked} value={Number.isFinite(box.position[index]) ? box.position[index] : ''}
                onChange={(event) => {
                  const next: [number,number,number] = [...box.position]
                  next[index] = event.target.valueAsNumber
                  edit(settings.rules, settings.boxes.map((item) => item.id === box.id ? { ...item, position: next } : item))
                }} /></label>)}
            </div>
            <p>{box.dimensions.join(' × ')} mm · {settings.rules.mode === 'transfer' && settings.rules.transfer === box.id ? 'Transfer target' :
              Object.entries(settings.rules.mapping).filter(([, id]) => id === box.id).map(([key]) => key).join(', ') ||
              (settings.rules.fallback === box.id ? 'Fallback' : 'No current assignment')}</p>
          </fieldset>)}
        </div>
        <div className="simulation-actions"><button type="button" disabled={locked || !state.placements.length} onClick={() => action(() => control.clearPlaced())}>Clear placed objects from scene</button></div>
      </div>
    </Panel>
    <AutomationTimeline items={state.timeline} />
  </div>
}
