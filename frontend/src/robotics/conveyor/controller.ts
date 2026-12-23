import { conveyorConfig as config, objectCatalog, type ObjectKind } from './config.ts'
import { detectionWindow, nearestReading, type Sensor } from './sensorSimulation.ts'
import type { ConveyorCommand, ConveyorObject, ConveyorState, ObjectObservation } from './types.ts'
import type { CommandSource, RobotController } from '../types.ts'

const kinds = Object.keys(objectCatalog) as ObjectKind[]
const epsilon = 1e-8
const emptyReading = { objectId: null, distance: null, lastAtMs: null }
const fresh = (): ConveyorState => ({
  mode: 'Stopped', globalStopped: false, speed: config.speed.default, distance: config.distance, height: config.height,
  autoStop: true, objects: [], readyId: null, ultrasonic: emptyReading, inductive: emptyReading,
  operatingMs: 0, travel: 0, metrics: { inserted: 0, presence: 0, metal: 0, noSignal: 0, arrived: 0, removed: 0, exited: 0 }, events: [],
})
const onBelt = (object: ConveyorObject) => !['Queued', 'Removed', 'Exited conveyor'].includes(object.phase)
const half = (object: ConveyorObject) => objectCatalog[object.kind].dimensions[0] / 2

export function stopSimulation(robot: Pick<RobotController, 'stop'>, conveyor: ConveyorController, source?: CommandSource) {
  robot.stop(source)
  conveyor.globalStop()
}

export function observe(object: ConveyorObject, state: Pick<ConveyorState, 'distance' | 'height'>): ObjectObservation {
  const item = objectCatalog[object.kind]
  return { id: object.id, category: object.kind, material: item.material,
    position: [(object.along - config.station) * config.direction, -state.distance, state.height + item.dimensions[2] / 2],
    presenceObserved: object.presence, metal: object.metal, cameraClassification: null }
}

export class ConveyorController {
  private state = fresh()
  private listeners = new Set<() => void>()
  private stopListeners = new Set<() => void>()
  private nextObject = 0
  private nextEvent = 0
  private stationReservation?: symbol
  private automation?: symbol

  getSnapshot = () => this.state

  claimAutomation(owner: symbol) {
    if (this.automation || this.stationReservation) return false
    this.automation = owner
    return true
  }

  releaseAutomation(owner: symbol) {
    if (this.automation === owner) this.automation = undefined
  }

  takeAtStation(owner: symbol, id: string) {
    const s = this.state
    const object = s.objects.find((item) => item.id === id && item.phase === 'Ready for picking')
    if (this.automation !== owner || s.readyId !== id || !object || s.mode === 'Running') return null
    this.state = { ...s, readyId: null, mode: 'Stopped', objects: s.objects.filter((item) => item.id !== id) }
    this.updateReadings()
    this.notify()
    return object
  }

  reserveStation(id: string) {
    if (this.automation || this.stationReservation || this.state.mode !== 'Station hold' || this.state.readyId !== id) return undefined
    const token = Symbol(id)
    this.stationReservation = token
    return () => { if (this.stationReservation === token) this.stationReservation = undefined }
  }
  readings = () => ({ ultrasonic: this.state.ultrasonic, inductive: this.state.inductive })
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  private notify() { this.listeners.forEach((listener) => listener()) }
  onGlobalStop(listener: () => void) {
    this.stopListeners.add(listener)
    return () => { this.stopListeners.delete(listener) }
  }
  private log(text: string, objectId?: string) {
    this.state.events = [{ id: ++this.nextEvent, atMs: this.state.operatingMs, text, objectId }, ...this.state.events].slice(0, 80)
  }

  command(command: ConveyorCommand, owner?: symbol): boolean {
    if (this.automation && this.automation !== owner) return false
    if (this.stationReservation && command.type !== 'speed') return false
    const s = this.state
    if (command.type === 'speed') {
      if (!Number.isFinite(command.speed) || command.speed < config.speed.min || command.speed > config.speed.max) return false
      this.state = { ...s, speed: command.speed }
    } else if (command.type === 'reset') {
      this.state = { ...fresh(), globalStopped: s.globalStopped }
      this.log('Conveyor reset')
    } else if (command.type === 'stop' || command.type === 'pause') {
      if (command.type === 'pause' && s.mode !== 'Running') return false
      this.state = { ...s, mode: command.type === 'pause' ? 'Paused' : 'Stopped' }
      this.log(command.type === 'pause' ? 'Conveyor paused' : 'Conveyor stopped')
    } else {
      if (s.mode === 'Running' || s.readyId || (command.type === 'resume' && s.globalStopped)) return false
      this.state = { ...s, mode: 'Running', globalStopped: false }
      this.log(command.type === 'start' ? 'Conveyor started' : 'Conveyor resumed')
    }
    this.notify()
    return true
  }

  globalStop() {
    this.state = { ...this.state, mode: 'Stopped', globalStopped: true }
    this.log('Global simulation stop')
    this.stopListeners.forEach((listener) => listener())
    this.notify()
  }

  setPlacement(height: number, distance: number) {
    if (this.stationReservation || this.automation) return false
    const limits = config.placement
    if (!Number.isFinite(height) || !Number.isFinite(distance) || height < limits.minHeight || height > limits.maxHeight ||
        distance < limits.minDistance || distance > limits.maxDistance) return false
    this.state = { ...this.state, height, distance }
    this.notify()
    return true
  }

  setAutoStop(value: boolean, owner?: symbol) {
    if (this.automation && this.automation !== owner) return
    this.state = { ...this.state, autoStop: value }
    this.notify()
  }

  add(kind: ObjectKind) { return this.insert([kind]) }
  addMixed() { return this.insert(kinds) }

  private insert(batch: readonly ObjectKind[]) {
    if (batch.some((kind) => !kinds.includes(kind))) return false
    if (this.state.objects.filter((item) => item.phase === 'Queued' || onBelt(item)).length + batch.length > config.capacity) return false
    const pending = batch.map((kind): ConveyorObject => ({
      id: 'OBJ-' + String(++this.nextObject).padStart(3, '0'), kind, along: config.entry,
      phase: 'Queued', presence: false, presenceExited: false, metal: 'unobserved', stationVisited: false,
    }))
    this.state = { ...this.state, metrics: { ...this.state.metrics, inserted: this.state.metrics.inserted + pending.length },
      objects: [...this.state.objects, ...pending] }
    for (const item of pending) this.log('Object inserted into entry queue', item.id)
    this.trim()
    this.notify()
    return true
  }

  acknowledge() {
    if (!this.state.readyId || this.stationReservation || this.automation) return false
    const id = this.state.readyId
    this.state = { ...this.state, readyId: null, mode: 'Stopped',
      objects: this.state.objects.map((item) => item.id === id ? { ...item, phase: 'On conveyor' } : item) }
    this.log('Picking station acknowledged; object remains on belt', id)
    this.notify()
    return true
  }

  remove(id?: string) {
    if (this.automation || (this.stationReservation && (!id || id === this.state.readyId))) return false
    const targets = this.state.objects.filter((o) => (o.phase === 'Queued' || onBelt(o)) && (!id || o.id === id))
    if (!targets.length) return false
    const removed = new Set(targets.map((o) => o.id))
    const releasesHold = this.state.readyId !== null && removed.has(this.state.readyId)
    this.state = { ...this.state, readyId: releasesHold ? null : this.state.readyId,
      mode: releasesHold ? 'Stopped' : this.state.mode,
      metrics: { ...this.state.metrics, removed: this.state.metrics.removed + targets.length },
      objects: this.state.objects.map((o) => removed.has(o.id) ? { ...o, phase: 'Removed' } : o) }
    for (const item of targets) this.log('Object removed', item.id)
    this.updateReadings()
    this.notify()
    return true
  }

  private trim() {
    const active = this.state.objects.filter((o) => onBelt(o) || o.phase === 'Queued')
    const past = this.state.objects.filter((o) => o.phase === 'Removed' || o.phase === 'Exited conveyor').slice(-24)
    this.state.objects = [...past, ...active]
  }

  private process(objects: ConveyorObject[]) {
    const s = this.state
    const entry = objects.find((o) => o.phase === 'Queued')
    if (entry && objects.every((o) => !onBelt(o) || o.along - half(o) >= config.entry + 2 * half(entry) + config.spacing - epsilon)) {
      entry.phase = 'On conveyor'
      entry.along = config.entry + half(entry)
      this.log('Object entered belt', entry.id)
    }
    for (const item of objects) {
      if (!onBelt(item)) continue
      const ultrasonic = detectionWindow(item, 'ultrasonic')
      const inductive = detectionWindow(item, 'inductive')
      if (!item.presence && ultrasonic.eligible && item.along >= ultrasonic.enter - epsilon && item.along < ultrasonic.exit) {
        item.presence = true
        s.metrics.presence++
        s.ultrasonic = { ...s.ultrasonic, lastAtMs: s.operatingMs }
        this.log('Ultrasonic presence detected', item.id)
      }
      if (item.presence && !item.presenceExited && item.along >= ultrasonic.exit - epsilon) {
        item.presenceExited = true
        this.log('Object exited ultrasonic region', item.id)
      }
      if (item.metal === 'unobserved') {
        if (inductive.eligible && objectCatalog[item.kind].material === 'metal' &&
            item.along >= inductive.enter - epsilon && item.along < inductive.exit) {
          item.metal = 'signal'
          s.metrics.metal++
          s.inductive = { ...s.inductive, lastAtMs: s.operatingMs }
          this.log('Inductive metal signal', item.id)
        } else if (item.along >= inductive.exit - epsilon) {
          item.metal = inductive.eligible ? 'passed without signal' : 'outside detection range'
          if (inductive.eligible) s.metrics.noSignal++
          this.log(inductive.eligible ? 'Passed inductive region without signal' : 'Object outside inductive sensing range', item.id)
        }
      }
      if (!item.stationVisited && item.along >= config.station - epsilon) {
        item.stationVisited = true
        s.metrics.arrived++
        this.log('Reached picking station', item.id)
        if (s.autoStop) {
          item.along = config.station
          item.phase = 'Ready for picking'
          s.readyId = item.id
          s.mode = 'Station hold'
          this.log('Conveyor stopped at picking station', item.id)
        }
      }
      if (item.along >= config.length + half(item) - epsilon) {
        item.phase = 'Exited conveyor'
        s.metrics.exited++
        this.log('Object exited belt', item.id)
      } else if (item.phase !== 'Ready for picking') {
        item.phase = !item.stationVisited && item.along >= config.station - config.approach ? 'Approaching picking station'
          : !item.stationVisited && item.presence ? 'Detected' : 'On conveyor'
      }
    }
    this.updateReadings()
  }

  private updateReadings() {
    for (const sensor of ['ultrasonic', 'inductive'] as const satisfies readonly Sensor[]) {
      const previous = this.state[sensor]
      const next = nearestReading(this.state.objects, sensor)
      if (previous.objectId !== next.objectId && previous.objectId) {
        const label = sensor === 'ultrasonic' ? 'Ultrasonic' : 'Inductive'
        this.log(next.objectId ? label + ' active target changed to ' + next.objectId : label + ' signal cleared', previous.objectId)
      }
      this.state[sensor] = { ...previous, ...next }
    }
  }

  advance(seconds: number) {
    if (this.state.mode !== 'Running' || !Number.isFinite(seconds) || seconds <= 0) return
    const objects = this.state.objects.map((o) => ({ ...o }))
    this.state = { ...this.state, objects, metrics: { ...this.state.metrics } }
    const s = this.state
    let remaining = seconds * s.speed
    this.process(objects)
    // Sweep every geometric boundary before consuming the remaining travel.
    while (remaining > epsilon && s.mode === 'Running') {
      let distance = remaining
      const next = (candidate: number) => { if (candidate > epsilon) distance = Math.min(distance, candidate) }
      const entry = objects.find((o) => o.phase === 'Queued')
      const occupied = objects.filter(onBelt)
      for (const item of occupied) {
        for (const sensor of ['ultrasonic', 'inductive'] as const) {
          const window = detectionWindow(item, sensor)
          next(window.enter - item.along)
          next(window.exit - item.along)
        }
        next(config.station - config.approach - item.along)
        next(config.station - item.along)
        next(config.length + half(item) - item.along)
      }
      if (entry && occupied.length) next(Math.max(...occupied.map((item) =>
        config.entry + 2 * half(entry) + config.spacing - (item.along - half(item)))))
      for (const item of occupied) item.along += distance
      s.travel += distance
      s.operatingMs += distance * 1000 / s.speed
      remaining -= distance
      this.process(objects)
    }
    this.trim()
    this.notify()
  }
}
