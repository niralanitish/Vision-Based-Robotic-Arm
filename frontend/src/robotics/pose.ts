import { MathUtils, Quaternion, Vector3 } from 'three'
import type { JointConfig } from './types.ts'

export function jointQuaternion(joint: JointConfig, command: number, ratio = 1) {
  const angle = MathUtils.degToRad((joint.rotationOffsetDeg + joint.direction * command) * ratio)
  return new Quaternion().setFromAxisAngle(new Vector3(...joint.axis).normalize(), angle)
}
