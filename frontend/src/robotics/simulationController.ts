import { robotConfig, type RobotConfig } from './config.ts'
import { jointIds, type CommandContext, type CommandEvent, type CommandResult, type CommandSource,
  type JointId, type JointPositions, type RobotCommand, type RobotController, type RobotState } from './types.ts'
import { advanceJoints, jointDistance } from './jointInterpolation.ts'

const accepted: CommandResult = { ok: true }
const moving = (current: JointPositions, target: JointPositions) => jointIds.some((id) => current[id] !== target[id])

export interface CompletedMovement {
  context: CommandContext
  pose: JointPositions
  speed: number
}

export class SimulationController implements RobotController {
  readonly config: RobotConfig
  private state: RobotState
  private readonly listeners = new Set<() => void>()
  private demoIndex = -1
  private jogToken: symbol | null = null
  private eventId = 0
  private activeEvent: number | null = null
  private movementContext?: CommandContext
  private movementSpeed?: number
  private readonly completions = new Set<(movement: CompletedMovement) => void>()
  private reservation?: { token: symbol; interrupt: (reason: string) => void; exclusive: boolean }

  constructor(config: RobotConfig = robotConfig) {
    this.config = config
    const home = { ...config.home }
    this.state = { commanded: home, current: home, target: home, speed: config.speed.default, running: false, demo: false,
      jogging: null, source: null, stopped: false, lastError: null, history: [] }
  }

  getSnapshot = () => this.state

  canPosition() { return !this.state.running && !this.reservation }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  onCompleted(listener: (movement: CompletedMovement) => void) {
    this.completions.add(listener)
    return () => { this.completions.delete(listener) }
  }

  claim(token: symbol, interrupt: (reason: string) => void, exclusive = false) {
    if (this.reservation) return false
    if (this.state.running) this.hold('Superseded by task playback')
    this.reservation = { token, interrupt, exclusive }
    return true
  }

  release(token: symbol) {
    if (this.reservation?.token === token) this.reservation = undefined
  }

  suspend(token: symbol, paused: boolean) {
    if (this.reservation?.token !== token || !['Teach & Repeat', 'Autonomous'].includes(this.state.source ?? '')) return false
    this.publish({ ...this.state, running: !paused && moving(this.state.current, this.state.target) })
    return true
  }

  private interrupt(reason: string, owner?: symbol) {
    if (!this.reservation || this.reservation.token === owner) return
    const { interrupt } = this.reservation
    this.reservation = undefined
    interrupt(reason)
  }

  private completed(context: CommandContext | undefined) {
    if (!context) return
    const { current: pose } = this.state
    const speed = this.movementSpeed ?? this.state.speed
    this.completions.forEach((listener) => listener({ context, pose, speed }))
  }

  clearHistory = () => {
    this.publish({ ...this.state, history: [] })
  }

  private publish(state: RobotState) {
    this.state = state
    this.listeners.forEach((listener) => listener())
  }

  private event(context: CommandContext, requested: string, status: CommandEvent['status'], detail?: string) {
    const entry = { ...context, id: ++this.eventId, time: Date.now(), requested, status, detail }
    return [entry, ...this.state.history].slice(0, 100)
  }

  private settle(status: 'Cancelled' | 'Completed', detail?: string) {
    const active = this.activeEvent
    this.activeEvent = null
    return active === null ? this.state.history : this.state.history.map((event) =>
      event.id === active ? { ...event, status, detail } : event)
  }

  private reject(reason: string, context?: CommandContext, requested = ''): CommandResult {
    if (context) this.publish({ ...this.state, lastError: reason, history: this.event(context, requested, 'Rejected', reason) })
    return { ok: false, reason }
  }

  private describe(targets?: Partial<JointPositions>) {
    if (!targets || typeof targets !== 'object') return ''
    return Object.entries(targets).map(([key, value]) =>
      `${this.config.joints[key as JointId]?.label ?? key} ${String(value)}°`).join(', ')
  }

  private prepare(command: RobotCommand): JointPositions | string {
    const targets = command?.targets
    if (!targets || typeof targets !== 'object' || Array.isArray(targets)) return 'Provide joint targets.'
    const entries = Object.entries(targets)
    if (!entries.length) return 'Provide at least one joint target.'
    if (command.context?.kind === 'Custom pose' && entries.length !== jointIds.length) return 'Enter all five joint angles.'

    const continueSimulatorTarget = !command.context && this.state.source === 'Simulator' && !this.state.demo
    const next = { ...(continueSimulatorTarget ? this.state.target : this.state.current) }
    for (const [key, value] of entries) {
      const id = key as JointId
      if (!jointIds.includes(id)) return 'Unknown joint.'
      const { label, limits: [min, max] } = this.config.joints[id]
      if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
        return `${label} must be between ${min}° and ${max}°.`
      }
      next[id] = value
    }
    return next
  }

  private move(target: JointPositions, demo: boolean, context?: CommandContext, requested = '',
    jog?: { joint: JointId; token: symbol }, owner?: symbol, speed?: number) {
    this.interrupt('Superseded by ' + (context?.source ?? 'Simulator'), owner)
    const history = this.settle('Cancelled', 'Superseded by a new command')
    this.demoIndex = demo ? 0 : -1
    const running = demo || moving(this.state.current, target)
    this.jogToken = running ? jog?.token ?? null : null
    this.movementContext = running ? context : undefined
    this.movementSpeed = speed
    let events = history
    if (context) {
      const event: CommandEvent = { ...context, id: ++this.eventId, time: Date.now(), requested,
        status: running ? 'Accepted' : 'Completed' }
      events = [event, ...history].slice(0, 100)
      this.activeEvent = running ? event.id : null
    }
    this.publish({ ...this.state, commanded: target, target, running, demo, jogging: running ? jog?.joint ?? null : null,
      source: running ? context?.source ?? 'Simulator' : null, stopped: false, lastError: null, history: events })
    if (!running) this.completed(context)
  }

  command(command: RobotCommand): CommandResult {
    const next = this.prepare(command)
    const context = command?.context
    const requested = context ? this.describe(command.targets) : ''
    if (typeof next === 'string') return this.reject(next, context, requested)
    if (this.reservation?.exclusive && command.owner !== this.reservation.token) return this.reject('Autonomous simulation owns the arm. Stop it or recover the held object first.')
    if (command.owner && command.owner !== this.reservation?.token) return this.reject('Task no longer owns the robot.', context, requested)
    const speed = command.speed
    if (speed !== undefined && (!Number.isFinite(speed) || speed < this.config.speed.min || speed > this.config.speed.max)) {
      return this.reject('Movement speed is outside configured limits.', context, requested)
    }
    this.move(next, false, context, requested, undefined, command.owner, speed)
    return accepted
  }

  adjust(joint: JointId, delta: number): CommandResult {
    const context = { source: 'Manual', kind: 'Fine adjustment' } as const
    if (!Number.isFinite(delta)) return this.reject('Enter a finite adjustment.', context, this.config.joints[joint].label)
    const [min, max] = this.config.joints[joint].limits
    const starting = this.state.source === 'Manual' && !this.state.jogging ? this.state.target[joint] : this.state.current[joint]
    const target = Math.min(max, Math.max(min, starting + delta))
    return this.command({ targets: { [joint]: target }, context })
  }

  startJog(joint: JointId, direction: -1 | 1, token: symbol): CommandResult {
    if (this.reservation?.exclusive) return this.reject('Autonomous simulation owns the arm.')
    const context = { source: 'Manual', kind: 'Jog' } as const
    const { label, limits } = this.config.joints[joint]
    const target = limits[direction === 1 ? 1 : 0]
    if (this.jogToken) return this.reject('Release the active jog first.', context, label)
    if (this.state.current[joint] === target) return this.reject('Joint is already at its limit.', context, label)
    this.move({ ...this.state.current, [joint]: target }, false, context, label + ' toward ' + target + '°', { joint, token })
    return accepted
  }

  releaseJog(token: symbol, reason: string, completed = false) {
    if (token === this.jogToken) this.hold(reason, undefined, completed)
  }

  setSpeed(speed: number, source?: CommandSource): CommandResult {
    const { min, max } = this.config.speed
    const context = source ? { source, kind: 'Speed' } as const : undefined
    const requested = speed + '°/s'
    if (!Number.isFinite(speed) || speed < min || speed > max) return this.reject(`Speed must be between ${min} and ${max}°/s.`, context, requested)
    if (this.reservation) return this.reject('Task playback controls the movement speed.', context, requested)
    const history = context ? this.event(context, requested, 'Completed') : this.state.history
    this.publish({ ...this.state, speed, lastError: null, history })
    return accepted
  }

  home(source?: CommandSource): CommandResult {
    return this.command({ targets: this.config.home, context: source ? { source, kind: 'Home' } : undefined })
  }

  stop(source?: CommandSource) {
    if (this.reservation?.exclusive) {
      this.hold('Simulation stopped', source)
      this.reservation?.interrupt('Simulation stopped')
      return
    }
    this.interrupt('Simulation stopped')
    this.hold('Simulation stopped', source)
  }

  private hold(reason: string, source?: CommandSource, completed = false) {
    this.demoIndex = -1
    this.jogToken = null
    const context = this.movementContext
    this.movementContext = undefined
    const settled = this.settle(completed ? 'Completed' : 'Cancelled', reason)
    const history = source ? [
      { id: ++this.eventId, time: Date.now(), source, kind: 'Stop', requested: 'Hold current simulated pose', status: 'Completed' } as const,
      ...settled,
    ].slice(0, 100) : settled
    this.publish({ ...this.state, target: this.state.current, running: false, demo: false, jogging: null,
      source: null, stopped: true, lastError: null, history })
    if (completed) this.completed(context)
  }

  startDemo(source?: CommandSource): CommandResult {
    if (this.reservation?.exclusive) return this.reject('Autonomous simulation owns the arm.')
    const poses = [...this.config.demo, this.config.home]
    for (const pose of poses) {
      const validated = this.prepare({ targets: pose })
      if (typeof validated === 'string') return this.reject(validated)
    }
    this.move(poses[0], true, source ? { source, kind: 'Demonstration' } : undefined, 'Configured demo sequence')
    return accepted
  }

  advance(seconds: number) {
    if (!this.state.running || !Number.isFinite(seconds) || seconds <= 0) return
    let budget = (this.movementSpeed ?? this.state.speed) * seconds

    while (this.state.running) {
      const { current, target, demo } = this.state
      const distance = jointDistance(current, target)
      if (budget < distance) {
        this.publish({ ...this.state, current: advanceJoints(current, target, budget) })
        return
      }

      budget -= distance
      if (demo) {
        this.demoIndex += 1
        const nextTarget = this.demoIndex < this.config.demo.length ? this.config.demo[this.demoIndex]
          : this.demoIndex === this.config.demo.length ? this.config.home : undefined
        if (nextTarget) {
          this.publish({ ...this.state, current: target, commanded: nextTarget, target: nextTarget })
          if (budget === 0) return
          continue
        }
      }

      this.demoIndex = -1
      this.jogToken = null
      const context = this.movementContext
      this.movementContext = undefined
      const history = this.settle('Completed', this.state.jogging ? 'Joint limit reached' : undefined)
      this.publish({ ...this.state, current: target, running: false, demo: false, jogging: null, source: null, history })
      this.completed(context)
      return
    }
  }
}
