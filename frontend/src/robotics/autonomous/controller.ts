import { ConveyorController, observe } from '../conveyor/controller.ts'
import type { ObjectKind } from '../conveyor/config.ts'
import { conveyorConfig, objectCatalog } from '../conveyor/config.ts'
import type { ConveyorObject } from '../conveyor/types.ts'
import { forwardKinematics } from '../kinematics.ts'
import { SimulationController } from '../simulationController.ts'
import {
  attachment, defaults, defaultBoxes, activeObjects, distance, graspTolerance, heldCenter, ids, mixedDemo,
  IkPlanningError, nameOf, observation, planCycle, speed, validateConfiguration, validateSegment,
  type Destination, type DestinationId, type Held, type Placement, type PlanStep, type Rules, type Scope,
} from './planning.ts'

export interface AutomationRequest { rules: Rules; scope: Scope; count?: number }
type TimelineEntry = { id: number; at: number; state: string; detail?: string; object?: string }
interface Metrics {
  processed: number; grasps: number; placements: number; failedGrasps: number; failedPlacements: number
  rejected: number; cycles: number; planningFailures: number; ikFailures: number; seconds: number; cycleTimes: number[]
  decisions: Record<string, number>; byDestination: Record<DestinationId, number>
}
type Status = 'Idle' | 'Running' | 'Paused' | 'Stopped' | 'Completed' | 'Failed' | 'Waiting for recovery'
const counters = (): Metrics => ({ processed: 0, grasps: 0, placements: 0, failedGrasps: 0, failedPlacements: 0,
  rejected: 0, cycles: 0, planningFailures: 0, ikFailures: 0, seconds: 0, cycleTimes: [], decisions: {},
  byDestination: { A: 0, B: 0, C: 0, Reject: 0 } })
interface Snapshot {
  status: Status; phase: string; boxes: Destination[]; rules: Rules; timeline: TimelineEntry[]; metrics: Metrics
  observed: ReturnType<typeof observation> | null; held: Held | null; placements: Placement[]; failure: string | null
  active: string | null; activeMode?: Rules['mode']
}
type Cycle = ReturnType<typeof planCycle> & { id: string; destination: Destination; item: ConveyorObject; index: number; started: number; paused: number }

export class AutonomousController {
  private readonly owner = Symbol('Autonomous simulation')
  private listeners = new Set<() => void>()
  private detach: (() => void)[] = []
  private counter = 0
  private scheduled = false
  private generation = 0
  private issued: string | null = null
  private done = false
  private handlingStop = false
  private pauseAt?: number
  private cycle?: Cycle
  private run?: { request: AutomationRequest; queued: Set<string>; completed: number; recovery: boolean; previousAutoStop: boolean }
  private seenEvents = new Set<number>()
  private state: Snapshot = { status: 'Idle', phase: 'Idle', boxes: structuredClone(defaultBoxes), rules: structuredClone(defaults),
    timeline: [], metrics: counters(), observed: null, held: null, placements: [], failure: null, active: null }

  readonly robot: SimulationController
  readonly belt: ConveyorController
  private readonly blocked: () => boolean
  private readonly clock: () => number
  constructor(robot: SimulationController, belt: ConveyorController, blocked = () => false, clock = () => performance.now()) {
    this.robot = robot
    this.belt = belt
    this.blocked = blocked
    this.clock = clock
  }

  getSnapshot = () => this.state
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  connect() {
    this.detach = [
      this.robot.onCompleted(({ context }) => {
        if (this.issued && context.source === 'Autonomous' && context.requestId === this.issued) {
          this.done = true
          this.schedule()
        }
      }),
      this.belt.subscribe(() => this.schedule()),
      this.belt.onGlobalStop(() => this.stop()),
    ]
    return () => { this.detach.forEach((cleanup) => cleanup()); this.detach = [] }
  }

  private publish(patch: Partial<Snapshot>) {
    this.state = { ...this.state, ...patch }
    this.listeners.forEach((listener) => listener())
  }

  private event(phase: string, detail?: string, object = this.state.active ?? undefined) {
    this.publish({ phase, timeline: [{ id: ++this.counter, at: this.clock(), state: phase, detail, object }, ...this.state.timeline].slice(0, 120) })
  }

  private metrics(change: Partial<Metrics>) { this.publish({ metrics: { ...this.state.metrics, ...change } }) }

  configure(rules: Rules, boxes: Destination[]) {
    if (this.run || this.state.held) throw Error('Stop the run and resolve any attachment before editing.')
    validateConfiguration(rules, boxes)
    if (this.state.placements.some((p) => JSON.stringify(p.destination) !== JSON.stringify(boxes.find((b) => b.id === p.destination.id)))) {
      throw Error('Clear the placed objects before editing an occupied destination.')
    }
    this.publish({ rules: structuredClone(rules), boxes: structuredClone(boxes) })
  }

  clearPlaced() {
    if (this.run || this.state.held) throw Error('Stop the operation and recover any held object first.')
    this.publish({ placements: [] })
    this.event('Collection zones cleared', 'Placed objects removed from the scene. Session metrics were retained.')
  }

  loadDemo() {
    if (this.run || this.state.held || activeObjects(this.belt.getSnapshot()).length ||
        this.state.placements.length || this.belt.getSnapshot().mode === 'Running' || !this.robot.canPosition() || this.blocked()) {
      throw Error('Use an idle arm and belt with an empty queue and empty collection zones.')
    }
    const belt = this.belt.getSnapshot()
    validateConfiguration(defaults, defaultBoxes)
    for (const [index, kind] of mixedDemo.entries()) {
      const demo: ConveyorObject = { id: 'layout-validation', kind, along: conveyorConfig.station, phase: 'Ready for picking',
        presence: true, presenceExited: true, stationVisited: true, metal: 'unobserved' }
      planCycle(demo, belt, defaultBoxes[index], defaultBoxes, this.robot.getSnapshot().current, this.robot.config)
    }
    this.configure(defaults, defaultBoxes)
    mixedDemo.forEach((kind) => this.belt.add(kind))
    this.event('Demonstration loaded', 'Three provisional object paths validated. Start explicitly to begin.')
  }

  request(scope: Scope, count?: number): AutomationRequest { return { scope, count, rules: structuredClone(this.state.rules) } }
  boundedRequest(mode: Rules['mode'] | undefined, count: number, destination?: DestinationId): AutomationRequest {
    const rule = this.state.rules
    const rules = mode && mode !== rule.mode ? forMode(rule, mode) : structuredClone(rule)
    if (destination) rules.transfer = destination
    validateConfiguration(rules, this.state.boxes)
    return { rules, scope: 'fixed', count }
  }

  describeRequest(request: AutomationRequest) {
    const { rules } = request
    return 'Mode ' + rules.mode + ' · up to ' + request.count + ' object(s) · ' +
      (rules.mode === 'transfer' ? 'destination ' + nameOf(rules.transfer) :
        Object.entries(rules.mapping).map(([key, value]) => key + ' → ' + nameOf(value)).join(', ') + ' · fallback ' + rules.fallback)
  }
  signature() {
    return JSON.stringify([this.generation, this.state.rules, this.state.boxes, this.state.status, this.state.held?.item.id, this.state.placements,
      this.belt.getSnapshot().objects.map(({ id }) => id)])
  }

  start(input: AutomationRequest) {
    if (this.run || this.state.held || !this.robot.canPosition() || this.blocked()) throw Error('The arm or a held object requires explicit recovery.')
    if (!['one', 'fixed', 'queued', 'continuous'].includes(input.scope) ||
      (input.scope === 'fixed' && (!Number.isInteger(input.count) || input.count! < 1 || input.count! > 20))) {
      throw Error('Fixed runs accept 1–20 objects.')
    }
    const belt = this.belt.getSnapshot()
    if (belt.mode === 'Running') throw Error('Stop manual conveyor operation before starting automation.')
    this.event('Validating configuration')
    validateConfiguration(input.rules, this.state.boxes)
    if (this.state.boxes.some(({position: [x,y], dimensions: [w,h]}) => Math.abs(x) < conveyorConfig.length/2+w/2 &&
      Math.abs(y+belt.distance) < conveyorConfig.width/2+h/2+4)) throw Error('A collection footprint overlaps the conveyor frame.')
    const queue = activeObjects(belt)
    if (!queue.length && input.scope !== 'continuous') throw Error('Queue at least one virtual object.')
    if (!this.belt.claimAutomation(this.owner)) throw Error('The conveyor is already owned.')
    if (!this.robot.claim(this.owner, () => this.finishStop(), true)) {
      this.belt.releaseAutomation(this.owner)
      throw Error('The arm is already owned.')
    }
    this.belt.setAutoStop(true, this.owner)
    this.run = { request: structuredClone(input), queued: new Set(queue.map((item) => item.id)),
      completed: 0, recovery: false, previousAutoStop: belt.autoStop }
    this.seenEvents.clear()
    this.cycle = undefined
    this.issued = null
    this.done = false
    this.publish({ status: 'Running', failure: null, active: null, observed: null, activeMode: input.rules.mode })
    this.event('Starting conveyor', 'Validated mode ' + input.rules.mode + ' and scope ' + input.scope + '.')
    this.schedule()
  }

  pause() {
    if (this.state.status !== 'Running') throw Error('No automation is running.')
    this.pauseAt = this.clock()
    if (this.belt.getSnapshot().mode === 'Running') this.belt.command({ type: 'pause' }, this.owner)
    if (this.robot.getSnapshot().running) this.robot.suspend(this.owner, true)
    this.publish({ status: 'Paused' })
    this.event('Paused')
  }

  resume() {
    if (this.state.status !== 'Paused' || !this.run) throw Error('There is no paused operation.')
    this.revalidate()
    if (this.cycle && this.pauseAt !== undefined) this.cycle.paused += this.clock()-this.pauseAt
    this.pauseAt = undefined
    this.publish({ status: 'Running' })
    this.event(this.cycle?.steps[this.cycle.index]?.name ?? 'Waiting for object', 'Resumed after state and path revalidation.')
    if (this.issued && !this.done) this.robot.suspend(this.owner, false)
    this.schedule()
  }

  stop() {
    if (!this.run || this.handlingStop) return
    this.handlingStop = true
    this.robot.stop('Autonomous')
    this.handlingStop = false
  }

  private finishStop() {
    if (!this.run) return
    if (this.belt.getSnapshot().mode === 'Running') this.belt.command({ type: 'stop' }, this.owner)
    this.issued = null
    this.done = false
    this.generation++
    this.scheduled = false
    if (this.state.held) {
      this.pauseAt ??= this.clock()
      this.publish({ status: 'Waiting for recovery' })
      this.event('Waiting for recovery', 'The attached object remains in its current pose.')
    } else {
      this.release()
      this.publish({ status: 'Stopped' })
      this.event('Stopped', 'The operation will not resume automatically.')
    }
  }

  recover() {
    if (this.state.status !== 'Waiting for recovery' || !this.run || !this.state.held || !this.cycle) throw Error('No attached object needs recovery.')
    this.revalidate()
    if (this.pauseAt !== undefined) this.cycle.paused += this.clock()-this.pauseAt
    this.run.recovery = true
    this.pauseAt = undefined
    this.publish({ status: 'Running', failure: null })
    this.event('Recovery confirmed', 'Only the held object will finish its validated placement.')
    this.schedule()
  }

  private release() {
    if (this.run) this.belt.setAutoStop(this.run.previousAutoStop, this.owner)
    this.belt.releaseAutomation(this.owner)
    this.robot.release(this.owner)
    this.run = undefined
    this.cycle = undefined
    this.pauseAt = undefined
    this.issued = null
    this.generation++
    this.scheduled = false
  }

  private revalidate() {
    const cycle = this.cycle
    if (!cycle) return
    const belt = this.belt.getSnapshot()
    if (!this.state.held && cycle.steps.slice(cycle.index).some((step) => step.action === 'attach') && belt.readyId !== cycle.id) {
      throw Error('The picking station no longer holds the planned object.')
    }
    if (this.state.held && this.state.placements.some((item) => item.destination.id === cycle.destination.id)) {
      throw Error('The destination is full.')
    }
    const step = cycle.steps[cycle.index]
    if (step) validateSegment(this.robot.getSnapshot().current, step, belt, this.state.boxes, this.robot.config, this.state.held ?? undefined)
  }

  private schedule() {
    if (this.scheduled || this.state.status !== 'Running') return
    this.scheduled = true
    const generation = this.generation
    queueMicrotask(() => {
      if (generation !== this.generation) return
      this.scheduled = false
      if (this.state.status === 'Running' && this.run) this.tick()
    })
  }

  private tick() {
    try {
      if (!this.cycle) { this.nextObject(); return }
      const cycle = this.cycle
      if (this.issued && !this.done) return
      if (this.issued) {
        this.issued = null
        this.done = false
        this.applyStep(cycle.steps[cycle.index])
        cycle.index++
      }
      if (this.state.status !== 'Running' || !this.run) return
      const step = cycle.steps[cycle.index]
      if (!step) {
        this.complete()
        return
      }
      this.revalidate()
      this.event(step.name)
      if (this.state.status !== 'Running' || !this.run) return
      const requestId = 'automation-' + this.counter
      this.issued = requestId
      const result = this.robot.command({ targets: step.pose, owner: this.owner, speed, context: { source: 'Autonomous', kind: 'Cartesian target', requestId } })
      if (!result.ok) throw Error(result.reason)
    } catch (error) { this.fail((error as Error).message) }
  }

  private nextObject() {
    const run = this.run!
    const belt = this.belt.getSnapshot()
    for (const record of belt.events.slice().reverse()) {
      if (!record.objectId || this.seenEvents.has(record.id)) continue
      this.seenEvents.add(record.id)
      if (this.seenEvents.size > 120) this.seenEvents.delete(this.seenEvents.values().next().value!)
      if (/presence detected|metal signal|without signal/.test(record.text)) this.event('Object detected', record.text, record.objectId)
    }
    const item = belt.objects.find((object) => object.id === belt.readyId)
    const queue = activeObjects(belt).filter((object) => run.request.scope !== 'queued' || run.queued.has(object.id))
    const limit = run.request.scope === 'one' ? 1 : run.request.scope === 'fixed' ? run.request.count! : Infinity
    if (run.recovery || run.completed >= limit || (!queue.length && run.request.scope !== 'continuous')) {
      if (belt.mode === 'Running') this.belt.command({ type: 'stop' }, this.owner)
      this.release()
      this.publish({ status: 'Completed', active: null })
      this.event('Completed', 'Run ended with ' + run.completed + ' completed cycles.')
      return
    }
    if (!item || !queue.some((object) => object.id === item.id)) {
      if (!queue.length) {
        if (belt.mode === 'Running') this.belt.command({ type: 'stop' }, this.owner)
      } else if (belt.mode !== 'Running') {
        if (!this.belt.command({ type: 'start' }, this.owner)) throw Error('Conveyor could not start.')
      }
      if (this.state.phase !== 'Waiting for object') this.event('Waiting for object')
      return
    }
    this.publish({ active: item.id })
    this.event('Object ready at picking station')
    const seen = observation(item, belt, run.request.rules, this.clock())
    this.publish({ observed: seen })
    this.event('Observing object', 'Associated inductive observation · ' + seen.inductive)
    const metrics = this.state.metrics
    this.metrics({ processed: metrics.processed + 1, decisions: { ...metrics.decisions, [seen.decision]: (metrics.decisions[seen.decision] ?? 0)+1 } })
    this.event('Selecting destination', seen.destination ? nameOf(seen.destination) : 'No matching rule.')
    if (!seen.destination || !seen.valid) {
      this.metrics({ rejected: metrics.rejected + 1 })
      throw Error('No validated destination. Object remains at the picking station.')
    }
    if (this.state.placements.some((row) => row.destination.id === seen.destination)) {
      this.metrics({ failedPlacements: metrics.failedPlacements+1, rejected: metrics.rejected+1 })
      throw Error(nameOf(seen.destination) + ' is full. Object remains at the station.')
    }
    const destination = this.state.boxes.find((box) => box.id === seen.destination)!
    this.event('Planning pick-and-place')
    try {
      this.cycle = { ...planCycle(item, belt, destination, this.state.boxes, this.robot.getSnapshot().current, this.robot.config),
        id: item.id, destination, index: 0, item, started: this.clock(), paused: 0 }
    } catch (error) {
      this.metrics({ planningFailures: metrics.planningFailures+1, rejected: metrics.rejected+1,
        ikFailures: metrics.ikFailures + (error instanceof IkPlanningError ? 1 : 0) })
      throw error
    }
    this.event('Plan validated', 'All sampled approach, transfer and release stages passed.')
    this.schedule()
  }

  private applyStep(step: PlanStep) {
    const cycle = this.cycle!
    const pose = this.robot.getSnapshot().current
    if (step.action === 'attach') {
      this.event('Verifying simulated attachment')
      try {
        const state = this.belt.getSnapshot()
        if (state.mode === 'Running' || state.readyId !== cycle.id) throw Error('Picking station identity changed.')
        const held = attachment(cycle.item, observe(cycle.item, state).position, pose, this.robot.config)
        if (!this.belt.takeAtStation(this.owner, cycle.id)) throw Error('Object could not be transferred from the station.')
        this.publish({ held })
        this.metrics({ grasps: this.state.metrics.grasps+1 })
        this.event('Object attached', 'Kinematic attachment verified.')
      } catch (error) { this.metrics({ failedGrasps: this.state.metrics.failedGrasps+1 }); throw error }
    }
    if (step.action === 'place') {
      this.event('Verifying simulated placement')
      if (!this.state.held || this.state.held.item.id !== cycle.id ||
        this.state.placements.some((row) => row.destination.id === cycle.destination.id) ||
        distance(heldCenter(this.state.held, pose, this.robot.config), cycle.drop) > graspTolerance ||
        distance(forwardKinematics(pose, this.robot.config).tcp, cycle.drop) > graspTolerance ||
        pose.gripper !== this.robot.config.joints.gripper.limits[1]) {
        this.metrics({ failedPlacements: this.state.metrics.failedPlacements+1 })
        throw Error('Simulated release verification failed. Attachment preserved.')
      }
      const placement = { item: this.state.held.item, destination: cycle.destination, center: cycle.drop }
      this.publish({ held: null, placements: [...this.state.placements, placement] })
      const metrics = this.state.metrics
      const id = cycle.destination.id
      this.metrics({ placements: metrics.placements+1, rejected: metrics.rejected + (id === 'Reject' ? 1 : 0),
        byDestination: { ...metrics.byDestination, [id]: metrics.byDestination[id]+1 } })
      this.event('Object placed', nameOf(cycle.destination.id))
    }
  }

  private complete() {
    const cycle = this.cycle!, metrics = this.state.metrics
    const seconds = Math.max(0, (this.clock()-cycle.started-cycle.paused)/1000)
    this.metrics({ cycles: metrics.cycles+1, seconds: metrics.seconds+seconds,
      cycleTimes: [...metrics.cycleTimes, seconds].slice(-50) })
    this.run!.completed++
    this.event('Completing cycle', seconds.toFixed(2) + ' s after station arrival.')
    this.cycle = undefined
    this.publish({ active: null })
    this.schedule()
  }

  private fail(reason: string) {
    this.publish({ failure: reason })
    this.event('Failed', reason)
    this.stop()
    if (!this.state.held) { this.publish({ status: 'Failed' }); this.event('Failed', reason) }
  }
}

export const defaultMetalRules: Rules = { mode: 'metal', mapping: { metal: 'A', nonmetal: 'B' }, fallback: 'Reject', transfer: 'A' }
export function forMode(rules: Rules, mode: Rules['mode']): Rules {
  const mappings: Partial<Record<Rules['mode'], Rules['mapping']>> = {
    metal: defaultMetalRules.mapping, waste: defaults.mapping, colour: { 'blue-grey': 'A', blue: 'B', beige: 'C' },
    category: { metal: 'A', plastic: 'B', paper: 'C' }, custom: { 'sensor:metal': 'A', 'category:plastic': 'B', 'category:paper': 'C' },
  }
  return { ...rules, mode, mapping: { ...mappings[mode] } }
}
export function destinationId(value: string): DestinationId {
  if (!ids.includes(value as DestinationId)) throw Error('Use Box A, B, C or Reject.')
  return value as DestinationId
}
