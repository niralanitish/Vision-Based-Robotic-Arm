import model from '../../../robot_arm_reference/robot_model.json' with { type: 'json' }
import type { JointConfig, JointId, JointPositions, Vector } from './types.ts'
import constraints from '../../../robot_arm_reference/controller_constraints.json' with { type: 'json' }

export const armJoints = ['base', 'shoulder', 'elbow', 'wrist'] as const
export const poseNodeIds = [...armJoints, 'leftJaw', 'rightJaw', 'tcp'] as const
export type PoseNodeId = typeof poseNodeIds[number]
export interface ModelNode {
  name: string
  parent: string
  pivot: Vector
  exportedAngle: number
}

export interface RobotConfig {
  joints: Readonly<Record<JointId, JointConfig>>
  home: JointPositions
  speed: { default: number; min: number; max: number }
  demo: readonly JointPositions[]
  model: {
    nodes: Readonly<Record<PoseNodeId, ModelNode>>
    dimensions: typeof model.dimensions_mm
    approach: Vector
  }
}

function vector(values: number[]): Vector {
  if (values.length !== 3 || !values.every(Number.isFinite)) throw new Error('Invalid robot model vector')
  return [values[0], values[1], values[2]]
}

function actuator(id: JointId) {
  const entry = model.actuators.find((item) => item.name === id)
  if (!entry) throw new Error('Missing actuator: ' + id)
  return entry
}

function joint(id: JointId): JointConfig {
  const entry = actuator(id)
  const control = constraints.joints[id]
  return {
    label: control.label,
    limits: [control.limits[0], control.limits[1]],
    pivot: vector(entry.local_translation_mm ?? [0, model.dimensions_mm.jaw_pivot_above_wrist, 0]),
    axis: vector(entry.local_axis),
    direction: 1,
    rotationOffsetDeg: 0,
    servoOffsetDeg: 90,
    servoDirection: 1,
    servoCalibrationLimits: null,
  }
}

function armNode(id: typeof armJoints[number]): ModelNode {
  const { node, parent, local_translation_mm, exported_angle_deg } = actuator(id)
  if (!node || !local_translation_mm || exported_angle_deg === undefined) throw new Error('Incomplete arm metadata')
  return { name: node, parent, pivot: vector(local_translation_mm), exportedAngle: exported_angle_deg }
}

function jaw(index: number): ModelNode {
  const { nodes, parent, local_translations_mm, exported_angles_deg } = actuator('gripper')
  if (!nodes || !local_translations_mm || !exported_angles_deg) throw new Error('Incomplete jaw metadata')
  return { name: nodes[index], parent, pivot: vector(local_translations_mm[index]), exportedAngle: exported_angles_deg[index] }
}

const nodes = {
  base: armNode('base'), shoulder: armNode('shoulder'), elbow: armNode('elbow'), wrist: armNode('wrist'),
  leftJaw: jaw(0), rightJaw: jaw(1),
  tcp: { name: model.tcp.node, parent: model.tcp.parent, pivot: vector(model.tcp.local_translation_mm), exportedAngle: 0 },
}

export const robotConfig: RobotConfig = {
  joints: { base: joint('base'), shoulder: joint('shoulder'), elbow: joint('elbow'), wrist: joint('wrist'), gripper: joint('gripper') },
  home: { base: nodes.base.exportedAngle, shoulder: nodes.shoulder.exportedAngle, elbow: nodes.elbow.exportedAngle,
    wrist: nodes.wrist.exportedAngle, gripper: nodes.leftJaw.exportedAngle },
  speed: constraints.speed,
  demo: [
    { base: -45, shoulder: 30, elbow: -47, wrist: 30, gripper: 37 },
    { base: -45, shoulder: 39, elbow: -20, wrist: 30, gripper: 0 },
    { base: 45, shoulder: 15, elbow: -40, wrist: -35, gripper: 0 },
    { base: 45, shoulder: 35, elbow: -15, wrist: -35, gripper: 37 },
  ],
  model: { nodes, dimensions: model.dimensions_mm, approach: vector(model.tcp.approach_axis_local) },
}
