import { Matrix4, Quaternion, Vector3 } from 'three'
import { armJoints, robotConfig, type RobotConfig } from './config.ts'
import { roboticsOrientation, toRobotics } from './coordinates.ts'
import { jointQuaternion } from './pose.ts'
import type { JointPositions, Vector } from './types.ts'

const unitScale = new Vector3(1, 1, 1)

export function forwardKinematics(angles: JointPositions, config: RobotConfig = robotConfig) {
  const world = new Matrix4()
  const local = new Matrix4()
  const positions = {} as Record<typeof armJoints[number], Vector>
  for (const id of armJoints) {
    const joint = config.joints[id]
    local.compose(new Vector3(...joint.pivot), jointQuaternion(joint, angles[id]), unitScale)
    world.multiply(local)
    positions[id] = toRobotics(new Vector3().setFromMatrixPosition(world))
  }
  const tool = new Vector3(...config.model.nodes.tcp.pivot).applyMatrix4(world)
  const orientation = new Quaternion().setFromRotationMatrix(world)
  const approach = new Vector3(...config.model.approach).normalize().applyQuaternion(orientation)

  return { ...positions, tcp: toRobotics(tool), approach: toRobotics(approach),
    orientation: roboticsOrientation(orientation).toArray() }
}
