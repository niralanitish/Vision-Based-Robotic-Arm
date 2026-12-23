import { Quaternion, Vector3 } from 'three'
import { robotConfig, type RobotConfig } from '../config.ts'
import { forwardKinematics } from '../kinematics.ts'
import { solveIk } from '../inverseKinematics.ts'
import { previewTrajectory } from '../cartesian.ts'
import { advanceJoints, jointDistance } from '../jointInterpolation.ts'
import { conveyorConfig, objectCatalog, type ObjectKind } from '../conveyor/config.ts'
import { observe } from '../conveyor/controller.ts'
import type { ConveyorObject, ConveyorState } from '../conveyor/types.ts'
import type { JointPositions, Vector } from '../types.ts'

export type DestinationId = 'A' | 'B' | 'C' | 'Reject'
export type SortingMode = 'metal' | 'colour' | 'category' | 'waste' | 'transfer' | 'custom'
export type Scope = 'one' | 'fixed' | 'queued' | 'continuous'
export interface Destination { id: DestinationId; position: Vector; dimensions: Vector; category: string }
export interface Rules { mode: SortingMode; mapping: Record<string, DestinationId>; fallback: DestinationId | 'wait'; transfer: DestinationId }
export interface PlanStep { name: string; pose: JointPositions; action?: 'attach' | 'place'; carrying: boolean }
export interface Held { item: ConveyorObject; offset: Vector }
export interface Placement { item: ConveyorObject; destination: Destination; center: Vector }
export class IkPlanningError extends Error {}
export const ids: DestinationId[] = ['A', 'B', 'C', 'Reject']
export const modes: SortingMode[] = ['metal', 'colour', 'category', 'waste', 'transfer', 'custom']
export const speed = 55
export const graspTolerance = .65
export const mixedDemo: ObjectKind[] = ['metal', 'plastic', 'paper']
const colours: Record<ObjectKind, string> = { metal: 'blue-grey', can: 'silver', plastic: 'blue', bottle: 'green', paper: 'beige', wood: 'brown' }
export const defaultBoxes: Destination[] = [
  { id: 'A', position: [-104, -94, 75], dimensions: [29, 28, 4], category: 'metal' },
  { id: 'B', position: [104, -94, 75], dimensions: [29, 28, 4], category: 'plastic' },
  { id: 'C', position: [125, -63, 75], dimensions: [29, 28, 4], category: 'paper' },
  { id: 'Reject', position: [-125, -63, 75], dimensions: [29, 28, 4], category: 'fallback' },
]
export const defaults: Rules = { mode: 'waste', mapping: { metal: 'A', plastic: 'B', paper: 'C', wood: 'C' }, fallback: 'Reject', transfer: 'A' }
export const distance = (a: Vector, b: Vector) => Math.hypot(a[0]-b[0], a[1]-b[1], a[2]-b[2])
export const activeObjects = (s: ConveyorState) => s.objects.filter((o) => !['Removed', 'Exited conveyor'].includes(o.phase))
export const nameOf = (id: DestinationId) => id === 'Reject' ? 'Reject zone' : 'Box ' + id

export function validateConfiguration(rules: Rules, boxes: Destination[]) {
  if (!modes.includes(rules.mode) || !ids.includes(rules.transfer) ||
    (rules.fallback !== 'wait' && !ids.includes(rules.fallback)) ||
    Object.entries(rules.mapping).some(([key, value]) => !/^[a-z0-9:-]{1,40}$/.test(key) || !ids.includes(value))) {
    throw Error('Invalid sorting rules or destination IDs.')
  }
  if (boxes.length !== 4 || ids.some((id) => boxes.filter((box) => box.id === id).length !== 1)) throw Error('Configure all four unique destinations.')
  for (const box of boxes) {
    if (box.position.length !== 3 || box.position.some((value) => !Number.isFinite(value) || Math.abs(value) > 220) ||
        box.position[2] < box.dimensions[2] || box.dimensions.length !== 3 ||
        box.dimensions.some((value) => !Number.isFinite(value) || value < 2 || value > 75)) {
      throw Error('Invalid dimensions or coordinates for ' + nameOf(box.id) + '.')
    }
    if (boxes.some((other) => other !== box && [0, 1].every((axis) =>
      Math.abs(box.position[axis]-other.position[axis]) < (box.dimensions[axis]+other.dimensions[axis])/2))) {
      throw Error('Destination footprints overlap.')
    }
  }
}

export function observation(item: ConveyorObject, belt: ConveyorState, rules: Rules, time: number) {
  const seen = observe(item, belt)
  const colour = colours[item.kind]
  const metal = item.metal === 'signal' ? 'metal' : item.metal === 'passed without signal' ? 'nonmetal' : null
  const valid = item.id === belt.readyId && belt.mode !== 'Running' && item.phase === 'Ready for picking'
  const candidate = rules.mode === 'metal' ? metal : rules.mode === 'colour' ? colour : rules.mode === 'category'
    ? item.kind : rules.mode === 'waste' ? seen.material : null
  const match = rules.mode === 'transfer' ? rules.transfer : rules.mode === 'custom'
    ? rules.mapping['category:' + item.kind] ?? rules.mapping['colour:' + colour] ??
      (metal ? rules.mapping['sensor:' + metal] : undefined) ?? rules.mapping['material:' + seen.material]
    : candidate ? rules.mapping[candidate] : undefined
  const fallback = rules.fallback === 'wait' ? null : rules.fallback
  return { id: item.id, source: 'virtual-conveyor' as const, time, category: item.kind, colour,
    material: seen.material, presence: item.presence, inductive: item.metal, grasp: seen.position,
    valid, decision: match ? candidate ?? rules.mode : 'unmatched', destination: valid ? match ?? fallback : null }
}

export function jawGap(angle: number, config: RobotConfig) {
  // At the TCP section of the GLB teeth: 36 mm up from the jaw pivots and 1.34 mm outside their center.
  const rad = angle * Math.PI / 180
  return config.model.dimensions.jaw_pivot_spacing + 2 * (1.34 * Math.cos(rad) + 36 * Math.sin(rad))
}

function closure(width: number, config: RobotConfig) {
  let [low, high] = config.joints.gripper.limits
  if (width < jawGap(low, config) || width + 2 > jawGap(high, config)) throw Error('Object width is outside the provisional jaw contact range.')
  for (let i = 0; i < 25; i++) {
    const mid = (low+high)/2
    if (jawGap(mid, config) < width) low = mid
    else high = mid
  }
  return high
}

export function heldCenter(held: Held, pose: JointPositions, config: RobotConfig) {
  const fk = forwardKinematics(pose, config)
  return new Vector3(...held.offset).applyQuaternion(new Quaternion(...fk.orientation)).add(new Vector3(...fk.tcp)).toArray() as Vector
}

export function attachment(item: ConveyorObject, center: Vector, pose: JointPositions, config: RobotConfig): Held {
  const fk = forwardKinematics(pose, config)
  const width = objectCatalog[item.kind].dimensions[0]
  if (distance(center, fk.tcp) > graspTolerance || fk.approach[1] > -.75 || fk.approach[2] > .05 ||
      Math.abs(jawGap(pose.gripper, config)-width) > .25) throw Error('Simulated grasp contact verification failed.')
  const offset = new Vector3(...center).sub(new Vector3(...fk.tcp)).applyQuaternion(new Quaternion(...fk.orientation).invert())
  return { item, offset: offset.toArray() }
}

export function placementCenter(box: Destination, kind: ObjectKind): Vector {
  const [x, y, z] = objectCatalog[kind].dimensions
  if (x + 4 > box.dimensions[0] || y + 4 > box.dimensions[1]) throw Error('Object does not fit the destination slot.')
  return [box.position[0], box.position[1], box.position[2] + z / 2]
}

export function validateSegment(from: JointPositions, step: PlanStep, belt: ConveyorState,
  boxes: Destination[], config: RobotConfig, held?: Held) {
  const preview = previewTrajectory(from, step.pose, speed, config)
  if (!preview.valid) throw Error('Joint limits or ground clearance failed during ' + step.name + '.')
  const travel = jointDistance(from, step.pose)
  for (let i = 0; i < preview.path.length; i++) {
    const pose = advanceJoints(from, step.pose, travel * i / (preview.path.length-1))
    const fk = forwardKinematics(pose, config)
    if ([fk.shoulder, fk.elbow].some((point) => distance(point, fk.tcp) < 10)) {
      throw Error('Folded arm or gripper interference during ' + step.name + '.')
    }
    const points: { p: Vector; radius: number; bottom: number }[] = []
    const joints = [fk.shoulder, fk.elbow, fk.wrist, fk.tcp]
    for (let link = 0; link < 3; link++) {
      for (let part = 0; part <= 4; part++) {
        const t = part/4
        const p = joints[link].map((v, axis) => v*(1-t) + joints[link+1][axis]*t) as unknown as Vector
        const radius = link < 2 ? 4 : 2
        points.push({ p, radius, bottom: p[2]-radius })
      }
    }
    if (step.carrying && held) {
      const p = heldCenter(held, pose, config)
      const [x,y,z] = objectCatalog[held.item.kind].dimensions
      points.push({ p, radius: Math.max(x,y)/2, bottom: p[2]-z/2 })
    }
    for (const { p: [x,y,z], radius, bottom } of points) {
      if (bottom < -.5 || (Math.hypot(x,y) < config.model.dimensions.base_diameter/2 + radius &&
        bottom < config.model.dimensions.base_yaw_pivot_height)) {
        throw Error('Ground or base interference during ' + step.name + '.')
      }
      if (Math.abs(x) < conveyorConfig.length/2 + radius && Math.abs(y+belt.distance) < conveyorConfig.width/2 + radius &&
          bottom < belt.height - .5) throw Error('Conveyor interference during ' + step.name + '.')
      for (const box of boxes) {
        const [bx,by,bz] = box.position, [w,h] = box.dimensions
        const dx = Math.abs(x-bx), dy = Math.abs(y-by)
        if (dx < w/2+radius && dy < h/2+radius && bottom < bz-.5 && z >= bz-box.dimensions[2]-radius) {
          throw Error(nameOf(box.id) + ' deck interference during ' + step.name + '.')
        }
      }
    }
  }
  return preview
}

export function planCycle(item: ConveyorObject, belt: ConveyorState, destination: Destination, boxes: Destination[],
  start: JointPositions, config = robotConfig) {
  const center = observe(item, belt).position
  const drop = placementCenter(destination, item.kind)
  const open = config.joints.gripper.limits[1]
  const closed = closure(objectCatalog[item.kind].dimensions[0], config)
  let pose = start
  let held: Held | undefined
  let carrying = false
  const steps: PlanStep[] = []
  function append(name: string, next: JointPositions, action?: PlanStep['action']) {
    const step = { name, pose: next, action, carrying }
    validateSegment(pose, step, belt, boxes, config, held)
    pose = next
    steps.push(step)
    if (action === 'attach') { held = attachment(item, center, pose, config); carrying = true }
    if (action === 'place') {
      if (!held || distance(heldCenter(held, pose, config), drop) > graspTolerance) throw Error('Placement did not center the carried object.')
      carrying = false
    }
  }
  function waypoint(name: string, target: Vector) {
    const attempt = solveIk({ target, wrist: 0, tolerance: .45 }, pose, config)
    if (!attempt.angles || !attempt.reachable) throw new IkPlanningError('IK failed at ' + name + ' · ' + (attempt.positionError?.toFixed(2) ?? '—') + ' mm residual.')
    append(name, attempt.angles)
  }
  const lift = Math.max(103, drop[2] + 14, center[2] + 16)
  append('Opening gripper', { ...pose, gripper: open })
  waypoint('Moving to approach pose', [center[0],center[1],lift])
  waypoint('Moving to grasp pose', center)
  append('Closing gripper', { ...pose, gripper: closed }, 'attach')
  waypoint('Lifting object', [center[0],center[1],lift])
  waypoint('Moving to destination', [drop[0],drop[1],lift])
  waypoint('Lowering object', drop)
  append('Releasing object', { ...pose, gripper: open }, 'place')
  waypoint('Retreating', [drop[0],drop[1],lift])
  append('Returning to safe pose', config.home)
  return { steps, center, drop }
}
