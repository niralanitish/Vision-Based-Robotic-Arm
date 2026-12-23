import { Quaternion, Vector3 } from 'three'
import type { Vector } from './types.ts'

export const mmToMeters = 0.001
const basis = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2)
const inverseBasis = basis.clone().invert()

/** Map a Y-up vector, preserving its units, to the right-handed Z-up basis. */
export function toRobotics({ x, y, z }: Vector3): Vector {
  return [x, -z, y]
}

export function toScene([x, y, z]: Vector): Vector {
  return [x * mmToMeters, z * mmToMeters, -y * mmToMeters]
}

export function roboticsOrientation(orientation: Quaternion) {
  return basis.clone().multiply(orientation).multiply(inverseBasis)
}
