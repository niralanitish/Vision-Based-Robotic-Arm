import type { Vector } from '../types.ts'
import type { ObjectKind } from './config.ts'

export type ObjectPhase = 'Queued' | 'On conveyor' | 'Detected' | 'Approaching picking station' | 'Ready for picking' | 'Exited conveyor' | 'Removed'
export type MetalObservation = 'unobserved' | 'signal' | 'passed without signal' | 'outside detection range'
export interface ConveyorObject {
  id: string
  kind: ObjectKind
  along: number
  phase: ObjectPhase
  presence: boolean
  presenceExited: boolean
  metal: MetalObservation
  stationVisited: boolean
}
export interface ObjectObservation {
  id: string
  category: ObjectKind
  material: string
  position: Vector
  presenceObserved: boolean
  metal: MetalObservation
  cameraClassification: null
}
export interface SensorReading {
  objectId: string | null
  distance: number | null
  lastAtMs: number | null
}
export interface ConveyorEvent {
  id: number
  atMs: number
  text: string
  objectId?: string
}
export interface ConveyorMetrics {
  inserted: number
  presence: number
  metal: number
  noSignal: number
  arrived: number
  removed: number
  exited: number
}
export interface ConveyorState {
  mode: 'Stopped' | 'Paused' | 'Running' | 'Station hold'
  globalStopped: boolean
  speed: number
  distance: number
  height: number
  autoStop: boolean
  objects: readonly ConveyorObject[]
  readyId: string | null
  ultrasonic: SensorReading
  inductive: SensorReading
  operatingMs: number
  travel: number
  metrics: ConveyorMetrics
  events: readonly ConveyorEvent[]
}
export type ConveyorCommand = { type: 'start' | 'pause' | 'resume' | 'stop' | 'reset' }
  | { type: 'speed'; speed: number }
export interface ConveyorSensorSource {
  readings(): { ultrasonic: SensorReading; inductive: SensorReading }
}
