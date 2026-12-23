import { Vector3, type Object3D } from 'three'
import { armJoints, poseNodeIds, type PoseNodeId, type RobotConfig } from './config.ts'
import { mmToMeters } from './coordinates.ts'
import { jointQuaternion } from './pose.ts'
import type { JointPositions } from './types.ts'

export function bindModelRig(scene: Object3D, config: RobotConfig) {
  const nodes = {} as Record<PoseNodeId, Object3D>
  for (const id of poseNodeIds) {
    const spec = config.model.nodes[id]
    const node = scene.getObjectByName(spec.name)
    const pivot = (armJoints as readonly string[]).includes(id) ? config.joints[id as typeof armJoints[number]].pivot : spec.pivot
    if (!node || node.parent?.name !== spec.parent) {
      throw new Error('Robot model hierarchy or pivot differs from configuration: ' + spec.name)
    }
    const scenePivot = new Vector3(...pivot).multiplyScalar(mmToMeters)
    if (id === 'tcp') node.position.copy(scenePivot)
    else if (node.position.distanceTo(scenePivot) > 1e-6) {
      throw new Error('Robot model pivot differs from configuration: ' + spec.name)
    }
    nodes[id] = node
  }

  function apply(positions: JointPositions) {
    for (const id of armJoints) {
      nodes[id].quaternion.copy(jointQuaternion(config.joints[id], positions[id]))
    }
    nodes.leftJaw.quaternion.copy(jointQuaternion(config.joints.gripper, positions.gripper))
    nodes.rightJaw.quaternion.copy(jointQuaternion(config.joints.gripper, positions.gripper, -1))
  }

  return { nodes, apply }
}
