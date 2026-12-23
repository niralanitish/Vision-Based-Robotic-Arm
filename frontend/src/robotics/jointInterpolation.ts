import { jointIds, type JointPositions } from './types.ts'

export const jointDistance = (from: JointPositions, to: JointPositions) =>
  Math.max(...jointIds.map((id) => Math.abs(to[id] - from[id])))

export function advanceJoints(from: JointPositions, to: JointPositions, budget: number): JointPositions {
  const pose = { ...from }
  for (const id of jointIds) {
    const change = to[id] - from[id]
    pose[id] = Math.abs(change) <= budget ? to[id] : from[id] + Math.sign(change) * budget
  }
  return pose
}
