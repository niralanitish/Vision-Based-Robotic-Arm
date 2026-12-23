import { useEffect, useRef, useState } from 'react'
import { requestInterpretation } from '../api/ai'
import { AIStatus } from '../components/ai/AIStatus'
import { VoiceInput } from '../components/ai/VoiceInput'
import { SensorReadings } from '../components/conveyor/ConveyorStatus'
import { Badge, Panel } from '../components/Panel'
import { SimulationViewport } from '../components/simulator/SimulationPreview'
import { EndEffectorInfo } from '../components/simulator/WorkspaceAnalysis'
import { useExecution } from '../robotics/automation/AutomationProvider'
import { useTaskData } from '../robotics/automation/TaskDataProvider'
import { useConveyor } from '../robotics/conveyor/ConveyorProvider'
import { commandSchema, defaultSource, describe, makeProposal, providerName, type Proposal, type Source, type TaskHint } from '../robotics/commands/commands'
import { useCommands, useCommandProgress } from '../robotics/commands/CommandProvider'
import { interpretDeterministic, isImmediateStop } from '../robotics/commands/parser'
import { forwardKinematics } from '../robotics/kinematics'
import { pointText } from '../robotics/cartesian'
import type { CartesianDrawing } from '../components/simulator/RobotScene'
import { useRobot } from '../robotics/RobotProvider'
import { jointIds } from '../robotics/types'

const suggestions = ['Robot status', 'Set base to 45 degrees', 'Open gripper, then close gripper', 'Start conveyor', 'Sensor status', 'Show my saved tasks']

export function AIControlPage({ theme }: { theme: 'dark' | 'light' }) {
  const { engine, services, provider, messages, say, clear, previousJoint } = useCommands()
  const progress = useCommandProgress()
  const { online } = useTaskData()
  const { controller: robot, state: r } = useRobot()
  const { controller: belt, state: b } = useConveyor()
  const { executor, execution } = useExecution()
  const [selected, setMode] = useState<Source | null>(null)
  const mode = selected ?? defaultSource(provider)
  const [input, setInput] = useState('')
  const [pending, setPending] = useState<{ token: string; proposal: Proposal; tasks: TaskHint[]; drawing?: CartesianDrawing; trajectory?: string; automation?: string }>()
  const [waiting, setWaiting] = useState(false)
  const request = useRef<AbortController | null>(null)
  const lastStop = useRef(progress.stopEpoch)
  const active = progress.status === 'Accepted' || progress.status === 'Running'

  useEffect(() => {
    return () => {
      request.current?.abort()
      request.current = null
      engine.cancelProposal()
    }
  }, [engine])

  useEffect(() => {
    if (lastStop.current === progress.stopEpoch) return
    lastStop.current = progress.stopEpoch
    request.current?.abort()
    request.current = null
    setWaiting(false)
    setPending(undefined)
  }, [progress.stopEpoch])

  async function execute(token: string, confirmed: boolean, proposal: Proposal) {
    setPending(undefined)
    try {
      const results = await engine.execute(token, confirmed)
      results.forEach((result) => say('Assistant', result))
      const move = proposal.actions.filter(({ type }) => type === 'MOVE_JOINT').at(-1)
      if (engine.getSnapshot().status === 'Completed' && move?.type === 'MOVE_JOINT') previousJoint.current = move.parameters.joint
    } catch (error) { say('Assistant', (error as Error).message) }
  }

  async function send(quick?: string) {
    const instruction = (quick ?? input).trim()
    const method = quick ? 'deterministic' : mode
    if (!instruction) return
    if (isImmediateStop(instruction)) {
      engine.globalStop()
      setInput('')
      say('You', instruction)
      say('Assistant', 'Global Simulation Stop applied.')
      return
    }
    if (request.current || pending) return
    if (method !== 'deterministic' && (!online || !provider?.[method].available)) {
      say('Assistant', (provider?.[method].detail ?? providerName[method] + ' is unavailable.') + ' Select Deterministic rules to continue offline.')
      return
    }
    const controller = new AbortController()
    request.current = controller
    const stopEpoch = engine.getSnapshot().stopEpoch
    const current = () => request.current === controller && !controller.signal.aborted && stopEpoch === engine.getSnapshot().stopEpoch
    setWaiting(true)
    setInput('')
    say('You', instruction)
    try {
      const catalog = await services.list().catch(() => [])
      if (!current()) return
      const tasks = catalog.map(({ task }) => ({ id: task.id, name: task.name }))
      let proposal: Proposal
      if (method === 'deterministic') proposal = interpretDeterministic(instruction, tasks, previousJoint.current)
      else {
        const robotState = robot.getSnapshot()
        const beltState = belt.getSnapshot()
        const taskState = executor.getSnapshot()
        const reply = await requestInterpretation(method, instruction, tasks, {
          jointPositions: robotState.current, targets: robotState.target, limits: Object.fromEntries(jointIds.map((id) => [id, robot.config.joints[id].limits])),
          robotMoving: robotState.running, armSpeed: robotState.speed, tcpMm: forwardKinematics(robotState.current).tcp,
          conveyor: { mode: beltState.mode, speed: beltState.speed, ultrasonic: beltState.ultrasonic, inductive: beltState.inductive, readyId: beltState.readyId },
          task: { status: taskState.status, name: taskState.task?.name, cycles: taskState.cycles },
        }, previousJoint.current ? ['Most recent completed joint command: ' + previousJoint.current] : [], controller.signal)
        if (reply.schemaVersion !== commandSchema.version || reply.source !== method || !Array.isArray(reply.actions)) throw Error('Unrecognized interpretation response.')
        proposal = makeProposal(reply.actions.map(({ type, parameters }) => ({ type, parameters })), method,
          reply.actions.length === 1 && reply.actions[0]?.type === 'CLARIFICATION_REQUIRED'
            ? String(reply.actions[0].summary ?? 'Please clarify your request.') : providerName[method] + ' proposal validated by the command schema.')
      }
      if (!current()) return
      if (proposal.actions.some(({ type }) => type === 'CLARIFICATION_REQUIRED')) { say('Assistant', proposal.explanation); return }
      let drawing: CartesianDrawing | undefined
      let trajectory: string | undefined
      const cartesian = proposal.actions.find((action) => action.type === 'MOVE_CARTESIAN')
      if (cartesian) {
        const candidate = await engine.inspectCartesian(cartesian.parameters)
        if (!current()) return
        if (!candidate.result.reachable || !candidate.trajectory?.valid || !candidate.result.tcp) {
          throw Error(candidate.result.reason ?? 'Trajectory failed provisional validation.')
        }
        const { x, y, z } = cartesian.parameters
        drawing = { target: [x, y, z], predicted: candidate.result.tcp, path: candidate.trajectory.path }
        trajectory = 'Predicted TCP (' + pointText(candidate.result.tcp) + ') mm. Residual ' +
          candidate.result.positionError!.toFixed(3) + ' mm. Estimated ' + candidate.trajectory.duration.toFixed(2) + ' s.'
      }
      const autonomous = proposal.actions.find((action) => action.type === 'START_AUTONOMOUS')
      const automation = autonomous && engine.describeAutomation(autonomous)
      const token = engine.propose(proposal, catalog)
      if (proposal.confirmation) setPending({ token, proposal, tasks, drawing, trajectory, automation })
      else await execute(token, false, proposal)
    } catch (error) {
      if (current()) say('Assistant', (error as Error).message)
    } finally {
      if (request.current === controller) { request.current = null; setWaiting(false) }
    }
  }

  function cancel() {
    const interpreting = !!request.current
    request.current?.abort()
    request.current = null
    setWaiting(false)
    setPending(undefined)
    if (pending) engine.cancelProposal()
    else if (!interpreting) engine.cancel()
  }

  return <div className="teach-workspace">
    <Panel title="Simulation command controls" icon="ai" extra={<Badge tone="accent">Simulation only</Badge>}>
      <div className="teach-form">
        <div className="simulation-actions">
          <button type="button" onClick={() => void send('Home')}>Home</button>
          <button type="button" disabled={execution.status !== 'Running'} onClick={() => {
            executor.pause()
            say('Assistant', 'Task state: ' + executor.getSnapshot().status + '.')
          }}>Pause active task</button>
          <button type="button" onClick={() => {
            const stopped = belt.command({ type: 'stop' })
            say('Assistant', stopped ? 'Virtual conveyor stopped.' : 'The conveyor is owned by an active operation. Use Global Simulation Stop.')
          }}>Stop Conveyor</button>
          <button type="button" className="simulation-stop" onClick={() => engine.globalStop()}>Global Simulation Stop</button>
        </div>
      </div>
    </Panel>
    <div className="simulator-layout">
      <div className="simulator-column">
        <Panel title="Command chat" icon="ai">
          <div className="teach-form">
            <label>Interpretation mode<select value={mode} onChange={(event) => { cancel(); setMode(event.target.value as Source) }}>
              <option value="gemini">Gemini AI (cloud)</option><option value="ollama">Local Ollama model</option><option value="deterministic">Deterministic rules</option>
            </select></label>
            {mode !== 'deterministic' && <p className="simulation-note">
              {providerName[mode]} · {provider?.[mode].model ?? 'Model unavailable'} · {provider?.[mode].detail ?? 'Waiting for backend status.'}
            </p>}
            {mode === 'gemini' && <p className="simulation-note">Cloud processing requires internet. FastAPI sends your instruction and relevant simulation and task context to Google. Keep sensitive information out of commands and task names.</p>}
            <div className="ai-chat" aria-live="polite">
              {messages.length ? messages.map(({ role, text }, index) => <div key={index} data-role={role}><strong>{role}</strong><p>{text}</p></div>)
                : <p>Enter a simulation command or choose an example.</p>}
            </div>
            <form className="ai-compose" onSubmit={(event) => { event.preventDefault(); void send() }}>
              <label htmlFor="ai-instruction">Command</label>
              <textarea id="ai-instruction" value={input} maxLength={commandSchema.maxInstruction} rows={3} onChange={(event) => setInput(event.target.value)} />
              <div className="simulation-actions">
                <button type="submit" disabled={!input.trim() || ((waiting || !!pending) && !isImmediateStop(input))}>Send</button>
                <button type="button" disabled={!waiting && !active && !pending} onClick={cancel}>Cancel Request</button>
                <button type="button" onClick={() => { cancel(); clear() }}>Clear Conversation</button>
              </div>
            </form>
            <VoiceInput onText={setInput} />
            {waiting && <p role="status">Interpreting…</p>}
            <div className="simulation-actions">{suggestions.map((text) =>
              <button type="button" key={text} onClick={() => setInput(text)}>{text}</button>)}</div>
            {pending && <section className="ai-proposal" aria-label="Command proposal">
              <h3>Confirm simulation actions</h3>
              <p>{pending.proposal.explanation} · {providerName[pending.proposal.source]}</p>
              <ol>{pending.proposal.actions.map((action, index) => <li key={index}>{describe(action, pending.tasks)}
                {action.type === 'MOVE_JOINT' && ' · Current ' + r.current[action.parameters.joint].toFixed(1) + '°'}</li>)}</ol>
              <p className="simulation-note">Validated proposal. Confirmation expires after 60 seconds or a relevant state change.</p>
              {pending.trajectory && <p className="simulation-note">{pending.trajectory} Joint-space preview. Full collision checking is pending.</p>}
              {pending.automation && <p>{pending.automation}</p>}
              <div className="simulation-actions">
                <button type="button" onClick={() => void execute(pending.token, true, pending.proposal)}>Confirm and Execute</button>
                <button type="button" onClick={cancel}>Cancel</button>
              </div>
            </section>}
          </div>
        </Panel>
        <Panel title="Robot and conveyor view" icon="cube"><SimulationViewport theme={theme} conveyor={belt} cartesian={pending?.drawing} /></Panel>
      </div>
      <div className="simulator-column">
        <AIStatus />
        <Panel title="Simulated joint positions" icon="robot">
          <dl className="reading-list">{jointIds.map((id) => <div key={id}><dt>{robot.config.joints[id].label}</dt><dd>{r.current[id].toFixed(1)}°</dd></div>)}</dl>
        </Panel>
        <EndEffectorInfo />
        <Panel title="Simulated conveyor and sensors" icon="conveyor" extra={<Badge>{b.mode}</Badge>}><SensorReadings state={b} /></Panel>
      </div>
    </div>
  </div>
}
