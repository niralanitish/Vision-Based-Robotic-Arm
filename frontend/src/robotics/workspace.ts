import { armJoints, robotConfig, type RobotConfig } from './config.ts'
import { forwardKinematics } from './kinematics.ts'
import type { JointPositions, Vector } from './types.ts'

export interface WorkspaceSample {
  angles: JointPositions
  tcp: Vector
  wrist: Vector
  elbow: Vector
  approach: Vector
}

export interface PlatformSettings {
  height: number
  distance: number
  width: number
  length: number
  objectWidth: number
  objectLength: number
  objectHeight: number
}

export const defaultPlatform: PlatformSettings = {
  height: 43, distance: 131, width: 86, length: 55, objectWidth: 19, objectLength: 18, objectHeight: 16,
}

const divisions = { base: 18, shoulder: 8, elbow: 13, wrist: 8 }
export const pickTolerance = { distance: 5, downComponent: 0.23, pivotClearance: 4 }

export function sampleWorkspace(config: RobotConfig = robotConfig) {
  const samples: WorkspaceSample[] = []
  const min: [number, number, number] = [Infinity, Infinity, Infinity]
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  let maxReach = 0

  function sample(level: number, angles: JointPositions) {
    if (level === armJoints.length) {
      const { tcp, wrist, elbow, approach } = forwardKinematics(angles, config)
      samples.push({ angles, tcp, wrist, elbow, approach })
      for (const i of [0, 1, 2] as const) {
        min[i] = Math.min(min[i], tcp[i])
        max[i] = Math.max(max[i], tcp[i])
      }
      maxReach = Math.max(maxReach, Math.hypot(tcp[0], tcp[1]))
      return
    }
    const id = armJoints[level]
    const [low, high] = config.joints[id].limits
    for (let step = 0; step <= divisions[id]; step++) {
      const angle = step === divisions[id] ? high : low + (high - low) * step / divisions[id]
      sample(level + 1, { ...angles, [id]: angle })
    }
  }

  sample(0, config.home)
  return { samples, min, max, maxReach }
}

let workspace: ReturnType<typeof sampleWorkspace> | undefined
export function getWorkspace() {
  workspace ??= sampleWorkspace()
  return workspace
}

/** Center of an object on the platform, which extends along robotics -Y. */
export function pickTarget(platform: PlatformSettings): Vector {
  return [0, -platform.distance, platform.height + platform.objectHeight / 2]
}

function distance(a: Vector, b: Vector) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

function canApproach(sample: WorkspaceSample, platform: PlatformSettings) {
  if (sample.approach[2] > -pickTolerance.downComponent) return false
  return [sample.wrist, sample.elbow].every(([x, y, z]) =>
    Math.abs(x) > platform.width / 2 || Math.abs(y + platform.distance) > platform.length / 2 ||
    z >= platform.height + pickTolerance.pivotClearance)
}

export function validatePick(samples: readonly WorkspaceSample[], platform: PlatformSettings) {
  const target = pickTarget(platform)
  const fits = platform.objectWidth <= platform.width && platform.objectLength <= platform.length
  let closest: WorkspaceSample | undefined
  let closestDistance = Infinity
  let candidate: WorkspaceSample | undefined
  let candidateDistance = Infinity
  let suggested: { distance: number; height: number } | undefined
  let suggestionDelta = Infinity

  for (const sample of samples) {
    const gap = distance(sample.tcp, target)
    if (gap < closestDistance) {
      closest = sample
      closestDistance = gap
    }
    if (fits && gap <= pickTolerance.distance && gap < candidateDistance && canApproach(sample, platform)) {
      candidate = sample
      candidateDistance = gap
    }

    const [x, y, z] = sample.tcp
    const next = { distance: Math.round(-y), height: Math.round(z - platform.objectHeight / 2) }
    if (!fits || Math.abs(x) > pickTolerance.distance || next.distance < 45 || next.distance > 215 ||
        next.height < 5 || next.height > 180) continue
    const proposed = { ...platform, ...next }
    const delta = Math.hypot(next.distance - platform.distance, next.height - platform.height)
    if (delta < suggestionDelta && distance(sample.tcp, pickTarget(proposed)) <= pickTolerance.distance && canApproach(sample, proposed)) {
      suggested = next
      suggestionDelta = delta
    }
  }

  const status = candidate ? 'Reachable within sampled simulation tolerance'
    : !fits || suggested ? 'Requires different platform placement'
    : 'No reachable pose found'
  return { status, target, closest, closestDistance, candidate, candidateDistance, suggested, fits }
}
