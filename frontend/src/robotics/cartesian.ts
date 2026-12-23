import { robotConfig } from './config.ts'
import { conveyorConfig, objectCatalog, type ObjectKind } from './conveyor/config.ts'
import { observe, type ConveyorController } from './conveyor/controller.ts'
import type { ConveyorState } from './conveyor/types.ts'
import { inLimits, solveIk, type IkRequest, type IkResult } from './inverseKinematics.ts'
import { advanceJoints, jointDistance } from './jointInterpolation.ts'
import { forwardKinematics } from './kinematics.ts'
import type { JointPositions, Vector } from './types.ts'
import type { SimulationController } from './simulationController.ts'

export const pointText = (point: Vector) => point.map((value) => value.toFixed(2)).join(', ')

export function stationPoint(state: ConveyorState, kind: ObjectKind = 'metal'): Vector {
  return [0, -state.distance, state.height + objectCatalog[kind].dimensions[2] / 2]
}

export function heldStationTarget(state: ConveyorState) {
  const object = state.objects.find((item) => item.id === state.readyId)
  if (state.mode !== 'Station hold' || !object || object.along !== conveyorConfig.station) return null
  return { id: object.id, kind: object.kind, point: observe(object, state).position }
}

export function previewTrajectory(from: JointPositions, to: JointPositions, speed: number, config = robotConfig) {
  const distance = jointDistance(from, to)
  const count = Math.max(1, Math.ceil(distance / 2))
  const joints = Array.from({ length: count + 1 }, (_, i) => advanceJoints(from, to, distance * i / count))
  const samples = joints.map((pose) => forwardKinematics(pose, config))
  const clearanceWarning = samples.some(({ elbow, wrist, tcp }) => [elbow, wrist, tcp].some(([, , z]) => z < 0))
  const valid = Number.isFinite(speed) && speed >= config.speed.min && speed <= config.speed.max &&
    joints.every((pose) => inLimits(pose, config)) && !clearanceWarning
  return { from, to, path: samples.map(({ tcp }) => tcp), duration: distance / speed, valid, clearanceWarning }
}

let latest: IkResult | undefined
const listeners = new Set<() => void>()
export const getLatestIk = () => latest
export const subscribeToIk = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function solveCartesian(request: IkRequest, current: JointPositions, config = robotConfig) {
  latest = solveIk(request, current, config)
  listeners.forEach((listener) => listener())
  return latest
}

export function startCartesian(robot: SimulationController, belt: ConveyorController,
  request: IkRequest, start: JointPositions, speed: number, stationId?: string) {
  const before = robot.getSnapshot()
  if (before.current !== start || before.speed !== speed || !robot.canPosition()) {
    throw Error('Simulation state changed. Solve and preview again from the idle arm.')
  }
  const fresh = solveCartesian(request, before.current, robot.config)
  if (!fresh.reachable || !fresh.angles || !previewTrajectory(before.current, fresh.angles, speed, robot.config).valid) {
    throw Error('The latest solution or trajectory did not pass validation.')
  }
  const station = stationId ? heldStationTarget(belt.getSnapshot()) : null
  if (stationId && (station?.id !== stationId || station.point.some((value, axis) => value !== request.target[axis]))) {
    throw Error('The virtual station target changed. Select it again.')
  }
  const token = Symbol('Cartesian movement')
  const releaseStation = stationId ? belt.reserveStation(stationId) : undefined
  if (stationId && !releaseStation) throw Error('The station object is no longer held.')
  let detach = () => {}
  const release = () => { detach(); robot.release(token); releaseStation?.() }
  if (!robot.claim(token, release)) {
    release()
    throw Error('Another operation owns the robot.')
  }
  const result = robot.command({ targets: fresh.angles, owner: token, speed, context: { source: 'Simulator', kind: 'Cartesian target' } })
  if (!result.ok) { release(); throw Error(result.reason) }
  detach = robot.subscribe(() => { if (!robot.getSnapshot().running) release() })
  if (!robot.getSnapshot().running) release()
  return fresh
}
