import { armJoints, robotConfig, type RobotConfig } from './config.ts'
import commandSchema from '../../../robot_arm_reference/command_schema.json' with { type: 'json' }
import { forwardKinematics } from './kinematics.ts'
import { solveLinear } from './linearSystem.ts'
import { jointIds, type JointPositions, type Vector } from './types.ts'
import { getWorkspace, sampleWorkspace } from './workspace.ts'

export interface IkRequest {
  target: Vector
  tolerance?: number
  maxIterations?: number
  wrist?: number
  approach?: Vector
  approachTolerance?: number
}

export interface IkResult {
  angles: JointPositions | null
  tcp: Vector | null
  positionError: number | null
  orientationError: number | null
  reachable: boolean
  converged: boolean
  limitsValid: boolean
  iterations: number
  reason: string | null
}

export const maxCoordinate = commandSchema.cartesianCoordinateLimit
const orientationWeight = 28
const clamp = (value: number, [low, high]: readonly [number, number]) => Math.min(high, Math.max(low, value))
const isVector = (value: Vector) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite)
const delta = (a: readonly number[], b: readonly number[]) => a.map((value, i) => value - b[i])
const dot = (a: readonly number[], b: readonly number[]) => a.reduce((sum, value, i) => sum + value * b[i], 0)
export const inLimits = (pose: JointPositions, config: RobotConfig) => jointIds.every((id) =>
  Number.isFinite(pose[id]) && clamp(pose[id], config.joints[id].limits) === pose[id])

const customWorkspace = new WeakMap<RobotConfig, ReturnType<typeof sampleWorkspace>>()
function workspace(config: RobotConfig) {
  if (config === robotConfig) return getWorkspace()
  let samples = customWorkspace.get(config)
  if (!samples) {
    samples = sampleWorkspace(config)
    customWorkspace.set(config, samples)
  }
  return samples
}

export function solveIk(request: IkRequest, current: JointPositions, config = robotConfig): IkResult {
  const invalid = (reason: string): IkResult => ({
    angles: null, tcp: null, positionError: null, orientationError: null,
    reachable: false, converged: false, limitsValid: false, iterations: 0, reason,
  })
  const { target, wrist, approach, tolerance = 1, approachTolerance = 10, maxIterations = 144 } = request
  if (!isVector(target) || target.some((v) => Math.abs(v) > maxCoordinate)) return invalid('Enter finite target coordinates within ±1000 mm.')
  if (!inLimits(current, config)) return invalid('Current joint configuration is invalid.')
  if (!Number.isFinite(tolerance) || tolerance < .05 || tolerance > 5 ||
      !Number.isInteger(maxIterations) || maxIterations < 1 || maxIterations > 384) return invalid('Tolerance or iteration limit is outside the supported range.')
  if (wrist !== undefined && (!Number.isFinite(wrist) || clamp(wrist, config.joints.wrist.limits) !== wrist)) return invalid('Requested wrist roll exceeds its joint limit.')
  if (approach && (!isVector(approach) || Math.hypot(...approach) < 1e-8 || !Number.isFinite(Math.hypot(...approach)) ||
      !Number.isFinite(approachTolerance) || approachTolerance < 1 || approachTolerance > 90)) return invalid('Enter a nonzero approach direction and an angular tolerance from 1° to 90°.')

  const direction = approach?.map((value) => value / Math.hypot(...approach))
  const wanted = direction ? [...target, ...direction.map((v) => v * orientationWeight)] : target
  const active = wrist === undefined ? armJoints : armJoints.filter((id) => id !== 'wrist')
  const withConstraints = (pose: JointPositions) => ({ ...pose, wrist: wrist ?? pose.wrist, gripper: current.gripper })
  const measure = (angles: JointPositions) => {
    const fk = forwardKinematics(angles, config)
    const output = direction ? [...fk.tcp, ...fk.approach.map((v) => v * orientationWeight)] : fk.tcp
    const residual = delta(wanted, output)
    const error = Math.hypot(...delta(target, fk.tcp))
    const angular = direction ? Math.acos(Math.min(1, Math.max(-1, dot(fk.approach, direction)))) * 180 / Math.PI : null
    const score = dot(residual, residual)
    const valid = error <= tolerance && (angular === null || angular <= approachTolerance)
    const travel = armJoints.reduce((sum, id) => {
      const [low, high] = config.joints[id].limits
      const range = high - low || 1
      const movement = (angles[id] - current[id]) / range
      const endMargin = Math.min(angles[id] - low, high - angles[id]) / range
      return sum + movement ** 2 + .02 * Math.max(0, .1 - endMargin) ** 2
    }, 0)
    return { angles, fk, output, residual, error, angular, valid, score, travel }
  }
  const initial = measure(withConstraints(current))
  const seeds: JointPositions[] = [initial.angles, withConstraints(config.home)]
  if (maxIterations > 16 && !initial.valid) {
    // Keep well-separated nearby samples so one inverse branch cannot fill the seed list.
    const nearest: { angles: JointPositions; score: number }[] = []
    for (const sample of workspace(config).samples) {
      if (wrist !== undefined && Math.abs(sample.angles.wrist - wrist) > 24) continue
      const position = delta(target, sample.tcp)
      const alignment = direction ? delta(direction, sample.approach) : []
      const score = dot(position, position) + orientationWeight ** 2 * dot(alignment, alignment)
      if (nearest.length === 12 && score >= nearest.at(-1)!.score) continue
      const near = nearest.findIndex((entry) => active.every((id) => Math.abs(entry.angles[id] - sample.angles[id]) < 20))
      if (near >= 0 && nearest[near].score <= score) continue
      if (near >= 0) nearest.splice(near, 1)
      nearest.push({ angles: sample.angles, score })
      nearest.sort((a, b) => a.score - b.score)
      if (nearest.length > 12) nearest.pop()
    }
    seeds.push(...nearest.slice(0, 6).map(({ angles }) => withConstraints(angles)))
  }
  let nearest = initial
  let best: ReturnType<typeof measure> | undefined = initial.valid ? initial : undefined
  let iterations = 0
  const perSeed = Math.max(1, Math.floor(maxIterations / seeds.length))
  for (const seed of seeds) {
    let candidate = measure(seed)
    let damping = .1
    for (let step = 0; ; step++) {
      if (candidate.error < nearest.error || (candidate.error === nearest.error && candidate.score < nearest.score)) nearest = candidate
      if (candidate.valid) {
        const rank = (entry: typeof candidate) => entry.error + .35 * entry.travel + .005 * (entry.angular ?? 0)
        if (!best || rank(candidate) < rank(best)) best = candidate
        if (candidate.error < Math.min(.015, tolerance / 4) && (candidate.angular ?? 0) < approachTolerance / 2) break
      }
      if (step >= perSeed || iterations >= maxIterations) break
      iterations++
      const columns = active.map((id) => {
        const [low, high] = config.joints[id].limits
        const a = Math.max(low, candidate.angles[id] - .1)
        const b = Math.min(high, candidate.angles[id] + .1)
        if (a === b) return candidate.output.map(() => 0)
        const left = measure({ ...candidate.angles, [id]: a }).output
        const right = measure({ ...candidate.angles, [id]: b }).output
        return delta(right, left).map((value) => value / (b - a))
      })
      const system = columns.map((column, i) => columns.map((other, j) => dot(column, other) + (i === j ? damping ** 2 : 0)))
      const correction = solveLinear(system, columns.map((column) => dot(column, candidate.residual)))
      if (!correction) break
      const next = { ...candidate.angles }
      active.forEach((id, i) => { next[id] = clamp(next[id] + clamp(correction[i], [-14, 14]), config.joints[id].limits) })
      const trial = measure(next)
      if (trial.score < candidate.score - 1e-12) {
        candidate = trial
        damping = Math.max(.002, damping * .55)
      } else {
        damping *= 3
        if (damping > 64) break
      }
    }
    if (iterations >= maxIterations) break
  }
  const result = best ?? nearest
  return { angles: result.angles, tcp: result.fk.tcp, positionError: result.error,
    orientationError: result.angular, reachable: !!best, converged: !!best,
    limitsValid: inLimits(result.angles, config), iterations,
    reason: best ? null : approach || wrist !== undefined ? 'No solution met both the position and requested orientation constraints.'
      : 'No pose met the position tolerance within the configured limits and iteration budget.' }
}
