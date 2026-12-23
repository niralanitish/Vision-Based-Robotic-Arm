import type { TaskExecutor } from '../automation/executor.ts'
import { totalCycles, validateTask, type AutomationTask } from '../automation/tasks.ts'
import { stopSimulation, type ConveyorController } from '../conveyor/controller.ts'
import type { SimulationController } from '../simulationController.ts'
import type { JointPositions } from '../types.ts'
import { commandSchema, describe, unsupported, validateActions, type Action, type CartesianParameters, type Proposal } from './commands.ts'
import type { IkResult } from '../inverseKinematics.ts'
import type { AutonomousController } from '../autonomous/controller.ts'

export interface TaskSnapshot { task: AutomationTask; database: boolean; revision?: number }
export interface CommandServices {
  list(): Promise<TaskSnapshot[]>
  get(id: string): Promise<TaskSnapshot | undefined>
  history(): Promise<string>
  vision?(statusOnly: boolean, query?: string): Promise<string>
  autonomous?(): AutonomousController | null
}

type Status = 'Idle' | 'Proposed' | 'Accepted' | 'Running' | 'Completed' | 'Rejected' | 'Cancelled' | 'Failed'
export interface CommandProgress { status: Status; index: number; count: number; message: string; stopEpoch: number; source?: Proposal['source'] }
const robotActions = ['MOVE_JOINT', 'MOVE_POSE', 'MOVE_CARTESIAN', 'OPEN_GRIPPER', 'CLOSE_GRIPPER', 'HOME', 'SET_ROBOT_SPEED']
const taskControls = ['PAUSE_TASK', 'RESUME_TASK', 'STOP_TASK']

export class CommandDispatcher {
  private readonly robot: SimulationController
  private readonly belt: ConveyorController
  private readonly tasks: TaskExecutor
  private readonly services: CommandServices
  private listeners = new Set<() => void>()
  private pending?: { token: string; signature: string; proposal: Proposal; catalog: Map<string, TaskSnapshot>; expires: number; taskControl: boolean }
  private running?: AbortController
  private cancelMotion?: () => void
  private state: CommandProgress = { status: 'Idle', index: 0, count: 0, message: '', stopEpoch: 0 }

  constructor(robot: SimulationController, belt: ConveyorController, tasks: TaskExecutor, services: CommandServices) {
    this.robot = robot
    this.belt = belt
    this.tasks = tasks
    this.services = services
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  getSnapshot = () => this.state
  watchGlobalStop() { return this.belt.onGlobalStop(() => this.invalidate()) }

  private update(patch: Partial<CommandProgress>) {
    this.state = { ...this.state, ...patch }
    this.listeners.forEach((listener) => listener())
  }

  globalStop() { stopSimulation(this.robot, this.belt, 'AI') }

  invalidate() {
    const hadWork = !!(this.pending || this.running)
    this.cancel(false)
    this.update({ stopEpoch: this.state.stopEpoch + 1, ...(hadWork ? { status: 'Cancelled', message: 'Global Simulation Stop cancelled the command.' } : {}) })
  }

  cancel(stopOwned = true) {
    const hadWork = !!(this.pending || this.running)
    this.pending = undefined
    const stop = this.cancelMotion
    this.running?.abort()
    this.cancelMotion = undefined
    if (stopOwned) stop?.()
    if (hadWork) this.update({ status: 'Cancelled', message: 'Command cancelled.' })
  }

  cancelProposal() {
    if (!this.pending) return
    this.pending = undefined
    if (!this.running) this.update({ status: 'Cancelled', message: 'Proposal cancelled.' })
  }

  private signature(actions?: readonly Action[]) {
    const r = this.robot.getSnapshot()
    const b = this.belt.getSnapshot()
    const t = this.tasks.getSnapshot()
    const autonomy = this.services.autonomous?.()?.signature()
    if (actions?.length === 1 && ['PAUSE_AUTONOMOUS', 'RESUME_AUTONOMOUS'].includes(actions[0].type)) return String(autonomy)
    return JSON.stringify([r.current, r.target, r.speed, r.running, r.source, b.mode, b.speed, b.readyId, b.globalStopped,
      t.status, t.recording, t.task, actions?.some(({ type }) => type === 'START_AUTONOMOUS') ? autonomy : undefined])
  }

  propose(proposal: Proposal, catalog: readonly TaskSnapshot[]) {
    const actions = validateActions(proposal.actions)
    const taskControl = !!this.running && actions.length === 1 && taskControls.includes(actions[0].type)
    if (this.running && !taskControl) throw Error('A command sequence is already active. Only task controls or global stop can interrupt it.')
    const validated = { ...proposal, actions, confirmation: actions.some(({ type }) => commandSchema.actions[type].confirmation) }
    const collection = new Map(catalog.map((record) => [record.task.id, structuredClone(record)]))
    this.preflight(actions, collection)
    const token = crypto.randomUUID()
    this.pending = { token, proposal: validated, catalog: collection, signature: taskControl ? this.taskSignature() : this.signature(actions), expires: Date.now() + 60000, taskControl }
    if (!taskControl) this.update({ status: 'Proposed', index: 0, count: actions.length, message: validated.explanation, source: proposal.source })
    return token
  }

  private taskSignature() {
    const { status, task } = this.tasks.getSnapshot()
    return JSON.stringify([this.tasks.getActiveExecutionId(), status, task])
  }

  private taskFor(action: Extract<Action, { type: 'EXECUTE_TASK' | 'REPEAT_PREVIOUS_TASK' }>, catalog: Map<string, TaskSnapshot>) {
    const record = action.type === 'EXECUTE_TASK' ? catalog.get(action.parameters.taskId) : undefined
    const previous = this.tasks.getSnapshot().task
    const input = record?.task ?? (action.type === 'REPEAT_PREVIOUS_TASK' ? previous : undefined)
    if (!input) throw Error('The saved task is unavailable or there is no previous task.')
    const cycles = action.parameters.cycles
    const validated = validateTask(cycles === undefined ? input : { ...input, repeat: { mode: 'fixed', count: cycles } }, this.robot.config)
    if (totalCycles(validated.repeat) === null) throw Error('AI commands require finite task cycles. Specify 1–100 repetitions.')
    return { task: validated, record }
  }

  private preflight(actions: readonly Action[], catalog: Map<string, TaskSnapshot>) {
    const robot = this.robot.getSnapshot()
    const belt = this.belt.getSnapshot()
    const task = this.tasks.getSnapshot()
    let taskStatus = task.status
    let beltMode = belt.mode
    let latched = belt.globalStopped
    let robotRunning = robot.running
    for (const action of actions) {
      const { type } = action
      const activeTask = taskStatus === 'Running' || taskStatus === 'Paused'
      if (robotActions.includes(type) && (robotRunning || activeTask)) throw Error('Finish or explicitly stop the active arm movement or task first.')
      if (type === 'MOVE_CARTESIAN' && (task.recording !== 'off' || !this.robot.canPosition())) {
        throw Error('Cartesian positioning requires the idle, unreserved arm and no active recording.')
      }
      if (type === 'EXECUTE_TASK' || type === 'REPEAT_PREVIOUS_TASK') {
        if (activeTask || robotRunning || task.recording !== 'off') throw Error('Finish the active movement, task or recording first.')
        this.taskFor(action, catalog)
        taskStatus = 'Completed'
      }
      if (type === 'PAUSE_TASK') {
        if (taskStatus !== 'Running') throw Error('There is no running task to pause.')
        taskStatus = 'Paused'
        robotRunning = false
      }
      if (type === 'RESUME_TASK') {
        if (taskStatus !== 'Paused') throw Error('There is no paused task to resume.')
        taskStatus = 'Running'
      }
      if (type === 'STOP_TASK') {
        if (!activeTask) throw Error('There is no active task to stop.')
        taskStatus = 'Stopped'
        robotRunning = false
      }
      if (type === 'START_CONVEYOR' || type === 'RESUME_CONVEYOR') {
        if (beltMode === 'Running' || belt.readyId || (type === 'RESUME_CONVEYOR' && latched)) throw Error('Conveyor cannot start or resume in its current state.')
        beltMode = 'Running'
        latched = false
      }
      if (type === 'PAUSE_CONVEYOR') {
        if (beltMode !== 'Running') throw Error('The conveyor is not running.')
        beltMode = 'Paused'
      }
      if (type === 'STOP_CONVEYOR') beltMode = 'Stopped'
    }
  }

  async inspectCartesian({ x, y, z }: CartesianParameters) {
    const { solveCartesian, previewTrajectory } = await import('../cartesian.ts')
    const { current, speed } = this.robot.getSnapshot()
    const result = solveCartesian({ target: [x, y, z] }, current, this.robot.config)
    const trajectory = result.angles ? previewTrajectory(current, result.angles, speed, this.robot.config) : null
    return { result, trajectory, speed }
  }

  async execute(token: string, confirmed = false) {
    const entry = this.pending
    if (!entry || entry.token !== token || (!!this.running !== entry.taskControl)) throw Error('There is no matching unused proposal.')
    if (entry.proposal.confirmation && !confirmed) throw Error('Explicit confirmation is required.')
    this.pending = undefined
    if (entry.taskControl) {
      if (Date.now() > entry.expires || entry.signature !== this.taskSignature()) throw Error('Task state changed. Submit a new request.')
      this.preflight(entry.proposal.actions, entry.catalog)
      return [await this.dispatch(entry.proposal.actions[0], entry.catalog, new AbortController().signal)]
    }
    if (Date.now() > entry.expires || (entry.proposal.confirmation && entry.signature !== this.signature(entry.proposal.actions))) {
      this.update({ status: 'Rejected', message: 'The proposal expired or simulation state changed. Submit it again.' })
      throw Error(this.state.message)
    }
    const running = new AbortController()
    this.running = running
    const signal = running.signal
    const output: string[] = []
    try {
      const actions = validateActions(entry.proposal.actions)
      this.preflight(actions, entry.catalog)
      this.update({ status: 'Accepted', message: 'Validated proposal accepted for simulation.' })
      // Check every saved task before the sequence causes any side effects.
      for (const action of actions) await this.checkSavedTask(action, entry.catalog, signal)
      signal.throwIfAborted()
      if (entry.proposal.confirmation && entry.signature !== this.signature(actions)) throw Error('Simulation state changed while validating. Submit a new request.')
      for (const [index, action] of actions.entries()) {
        signal.throwIfAborted()
        this.preflight([action], entry.catalog)
        await this.checkSavedTask(action, entry.catalog, signal)
        signal.throwIfAborted()
        this.preflight([action], entry.catalog)
        this.update({ status: 'Running', index: index + 1, message: describe(action) })
        output.push(await this.dispatch(action, entry.catalog, signal))
        if (action.type !== 'GLOBAL_SIMULATION_STOP') signal.throwIfAborted()
      }
      this.update({ status: 'Completed', message: output.at(-1) ?? 'Completed.' })
    } catch (error) {
      this.update({ status: signal.aborted ? 'Cancelled' : this.state.index ? 'Failed' : 'Rejected',
        message: signal.aborted ? 'Sequence cancelled. No later action started.' : (error as Error).message })
    } finally {
      this.running = undefined
      this.cancelMotion = undefined
    }
    return [...output, ...(this.state.status === 'Completed' ? [] : [this.state.message])]
  }

  private async checkSavedTask(action: Action, catalog: Map<string, TaskSnapshot>, signal: AbortSignal) {
    if (action.type !== 'EXECUTE_TASK') return
    const selected = catalog.get(action.parameters.taskId)
    const fresh = await this.services.get(action.parameters.taskId)
    signal.throwIfAborted()
    if (!selected || !fresh || JSON.stringify(selected) !== JSON.stringify(fresh)) throw Error('Saved task changed or was removed. Submit a new request.')
    this.taskFor(action, catalog)
  }

  private move(targets: Partial<JointPositions>, signal: AbortSignal) {
    return new Promise<string>((resolve, reject) => {
      const requestId = crypto.randomUUID()
      let accepted = false
      let done = false
      const cleanup = () => { done = true; detached(); complete(); signal.removeEventListener('abort', abort); this.cancelMotion = undefined }
      const fail = (reason: string) => { if (done) return; cleanup(); reject(Error(reason)) }
      const abort = () => fail('Arm command cancelled.')
      const complete = this.robot.onCompleted(({ context }) => {
        if (context.requestId !== requestId) return
        cleanup()
        resolve('Simulated arm reached ' + Object.entries(targets).map(([id, angle]) => id + ' ' + angle + '°').join(', ') + '.')
      })
      const detached = this.robot.subscribe(() => queueMicrotask(() => {
        const status = this.robot.getSnapshot()
        if (accepted && !signal.aborted && (!status.running || status.source !== 'AI')) fail('Arm motion was interrupted by another control.')
      }))
      signal.addEventListener('abort', abort, { once: true })
      this.cancelMotion = () => { if (this.robot.getSnapshot().source === 'AI') this.robot.stop('AI') }
      const result = this.robot.command({ targets, context: { source: 'AI', kind: 'Joint target', requestId } })
      accepted = result.ok
      if (!result.ok) fail(result.reason)
    })
  }

  private play(task: AutomationTask, taskId: string | undefined, signal: AbortSignal) {
    return new Promise<string>((resolve, reject) => {
      let runId: string | undefined
      const clean = () => { unsubscribe(); signal.removeEventListener('abort', abort); this.cancelMotion = undefined }
      const abort = () => { clean(); reject(Error('Task sequence cancelled.')) }
      const unsubscribe = this.tasks.onLifecycle((record) => {
        if (record.status === 'running' && record.source === 'AI Control' && !runId) runId = record.id
        if (!runId || record.id !== runId || record.status === 'running') return
        clean()
        if (record.status === 'completed') resolve('Simulation completed ' + record.completedCycles + ' cycle(s) of ' + task.name + '.')
        else reject(Error('Task ' + record.status + '. ' + (record.cancellationReason ?? record.error ?? '')))
      })
      signal.addEventListener('abort', abort, { once: true })
      this.cancelMotion = () => { if (runId) this.tasks.stop() }
      if (!this.tasks.play(task, { source: 'AI Control', taskId })) { clean(); reject(Error('Task was rejected by the shared executor.')) }
    })
  }

  private async dispatch(action: Action, catalog: Map<string, TaskSnapshot>, signal: AbortSignal): Promise<string> {
    const r = this.robot.getSnapshot()
    const b = this.belt.getSnapshot()
    const t = this.tasks.getSnapshot()
    switch (action.type) {
      case 'START_AUTONOMOUS': {
        const controller = this.autonomous()
        const { mode, cycles, destination } = action.parameters
        const request = controller.boundedRequest(mode, cycles, destination)
        controller.start(request)
        return 'Started simulated automation. ' + controller.describeRequest(request) + '.'
      }
      case 'PAUSE_AUTONOMOUS': this.autonomous().pause(); return 'Autonomous simulation paused.'
      case 'RESUME_AUTONOMOUS': this.autonomous().resume(); return 'Autonomous simulation resumed.'
      case 'GET_AUTONOMOUS_STATUS': {
        const state = this.autonomous().getSnapshot()
        return state.status + ' · ' + state.phase + ' · ' + state.metrics.placements + ' simulated placements · ' + state.metrics.cycles + ' completed cycles.'
      }
      case 'MOVE_CARTESIAN': {
        const { result, trajectory, speed } = await this.inspectCartesian(action.parameters)
        signal.throwIfAborted()
        this.preflight([action], catalog)
        const arm = this.robot.getSnapshot()
        if (trajectory && (trajectory.from !== arm.current || speed !== arm.speed)) throw Error('The preview is stale. Submit the command again.')
        if (!result.reachable || !result.angles || !trajectory?.valid) throw Error(result.reason ?? 'Trajectory failed provisional validation.')
        return this.move(result.angles, signal)
      }
      case 'SOLVE_CARTESIAN': {
        const { result } = await this.inspectCartesian(action.parameters)
        return this.describeIk(result)
      }
      case 'GET_CARTESIAN_STATUS': {
        const [{ forwardKinematics }, { getWorkspace }, { getLatestIk, pointText }] = await Promise.all([
          import('../kinematics.ts'), import('../workspace.ts'), import('../cartesian.ts'),
        ])
        const tcp = forwardKinematics(this.robot.getSnapshot().current, this.robot.config).tcp
        const latest = getLatestIk()
        return 'Current simulated TCP (' + pointText(tcp) + ') mm. Sampled maximum TCP height ' +
          getWorkspace().max[2].toFixed(1) + ' mm. ' + (latest ? this.describeIk(latest) : 'No IK result this session.')
      }
      case 'PREVIEW_STATION': {
        const { heldStationTarget, pointText, stationPoint } = await import('../cartesian.ts')
        const belt = this.belt.getSnapshot()
        const [x, y, z] = heldStationTarget(belt)?.point ?? stationPoint(belt)
        const { result, trajectory } = await this.inspectCartesian({ x, y, z })
        return 'Virtual station (' + pointText([x, y, z]) + ') mm. ' + this.describeIk(result) +
          (result.reachable && trajectory ? ' Joint-space preview ' + trajectory.duration.toFixed(2) + ' s, ' +
            trajectory.path.length + ' TCP samples. ' + (trajectory.valid ? 'Sampled ground check passed.' : 'Trajectory validation failed.') : '')
      }
      case 'MOVE_JOINT': return this.move({ [action.parameters.joint]: action.parameters.angle }, signal)
      case 'MOVE_POSE': return this.move(action.parameters.pose, signal)
      case 'HOME': return this.move(this.robot.config.home, signal)
      case 'OPEN_GRIPPER': return this.move({ gripper: this.robot.config.joints.gripper.limits[1] }, signal)
      case 'CLOSE_GRIPPER': return this.move({ gripper: this.robot.config.joints.gripper.limits[0] }, signal)
      case 'SET_ROBOT_SPEED': {
        const result = this.robot.setSpeed(action.parameters.speed, 'AI')
        if (!result.ok) throw Error(result.reason)
        return 'Arm speed set to ' + this.robot.getSnapshot().speed + '°/s.'
      }
      case 'START_CONVEYOR': case 'STOP_CONVEYOR': case 'PAUSE_CONVEYOR': case 'RESUME_CONVEYOR': {
        const type = ({
          START_CONVEYOR: 'start', STOP_CONVEYOR: 'stop', PAUSE_CONVEYOR: 'pause', RESUME_CONVEYOR: 'resume',
        } as const)[action.type]
        if (!this.belt.command({ type })) throw Error('Conveyor command rejected.')
        return 'Virtual conveyor is ' + this.belt.getSnapshot().mode.toLowerCase() + '.'
      }
      case 'SET_CONVEYOR_SPEED':
        if (!this.belt.command({ type: 'speed', speed: action.parameters.speed })) throw Error('Conveyor speed rejected.')
        return 'Belt speed set to ' + this.belt.getSnapshot().speed + ' mm/s.'
      case 'EXECUTE_TASK': case 'REPEAT_PREVIOUS_TASK': {
        const { task, record } = this.taskFor(action, catalog)
        return this.play(task, record?.database ? task.id : undefined, signal)
      }
      case 'PAUSE_TASK': this.tasks.pause(); return 'Task state: ' + this.tasks.getSnapshot().status + '.'
      case 'RESUME_TASK': this.tasks.resume(); return 'Task state: ' + this.tasks.getSnapshot().status + '.'
      case 'STOP_TASK': this.tasks.stop(); return 'Task state: ' + this.tasks.getSnapshot().status + '.'
      case 'GET_ROBOT_STATUS': {
        const { forwardKinematics } = await import('../kinematics.ts')
        signal.throwIfAborted()
        const live = this.robot.getSnapshot()
        return 'Simulated arm ' + (live.running ? 'moving' : 'holding') + ' at ' + live.speed + '°/s. TCP ' +
          forwardKinematics(live.current).tcp.map((value) => value.toFixed(1)).join(', ') + ' mm.'
      }
      case 'GET_CONVEYOR_STATUS': return 'Virtual conveyor ' + b.mode.toLowerCase() + '; configured speed ' + b.speed + ' mm/s.'
      case 'GET_SENSOR_STATUS': return 'Simulated ultrasonic: ' + (b.ultrasonic.distance === null ? 'no object' :
        b.ultrasonic.distance.toFixed(1) + ' mm to ' + b.ultrasonic.objectId) + '. Inductive: ' +
        (b.inductive.objectId ? 'metal signal for ' + b.inductive.objectId : 'inactive') +
        '. Ready: ' + (b.readyId ?? 'none') + '. Arrivals ' + b.metrics.arrived + '; metal signals ' + b.metrics.metal +
        '; passed inductive region without signal ' + b.metrics.noSignal + '.'
      case 'GET_TASK_STATUS': return 'Task ' + (t.task?.name ?? 'none') + ' · ' + t.status + ' · ' + t.cycles + ' completed cycle(s).'
      case 'GET_EXECUTION_HISTORY': return this.services.history()
      case 'FIND_TASK': {
        const query = action.parameters.query?.toLowerCase() ?? ''
        const found = (await this.services.list()).filter(({ task }) => task.name.toLowerCase().includes(query))
        return found.length ? found.map(({ task }) => task.name + ' [' + task.id + ']').join(' · ') : 'No matching saved tasks in the selected repository.'
      }
      case 'GLOBAL_SIMULATION_STOP': this.globalStop(); return 'Global Simulation Stop applied.'
      case 'GET_CAMERA_STATUS': return this.services.vision?.(true) ?? 'Camera observations are unavailable.'
      case 'GET_VISION_OBSERVATIONS': return this.services.vision?.(false, action.parameters.query) ?? 'Camera observations are unavailable.'
      case 'UNSUPPORTED_COMMAND': return unsupported
      case 'CLARIFICATION_REQUIRED': return 'Please clarify or select a supported command.'
    }
  }

  private describeIk(result: IkResult) {
    if (!result.tcp || result.positionError === null || !result.angles) return result.reason ?? 'No IK result.'
    const angles = Object.entries(result.angles).filter(([id]) => id !== 'gripper')
      .map(([id, angle]) => id + ' ' + angle.toFixed(1) + '°').join(', ')
    return (result.reachable ? 'Simulated target reachable' : result.reason + ' Nearest candidate') +
      ' · TCP (' + result.tcp.map((value) => value.toFixed(2)).join(', ') + ') mm · residual ' + result.positionError.toFixed(3) + ' mm · ' + angles + '.'
  }

  private autonomous() {
    const controller = this.services.autonomous?.()
    if (!controller) throw Error('Autonomous simulation is still loading.')
    return controller
  }

  describeAutomation({ parameters: { mode, cycles, destination } }: Extract<Action, { type: 'START_AUTONOMOUS' }>) {
    const controller = this.autonomous()
    return controller.describeRequest(controller.boundedRequest(mode, cycles, destination))
  }
}
