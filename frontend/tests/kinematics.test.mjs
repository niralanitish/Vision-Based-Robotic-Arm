import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { Box3, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { robotConfig } from '../src/robotics/config.ts'
import { toRobotics, toScene } from '../src/robotics/coordinates.ts'
import { forwardKinematics } from '../src/robotics/kinematics.ts'
import { bindModelRig } from '../src/robotics/modelRig.ts'
import { defaultPlatform, getWorkspace, pickTarget, validatePick } from '../src/robotics/workspace.ts'

const zero = { base: 0, shoulder: 0, elbow: 0, wrist: 0, gripper: 0 }
const near = (actual, expected, eps = 1e-7) => actual.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < eps, `${actual} versus ${expected}`))

test('coordinate conversion is right handed and converts millimeters once', () => {
  near(toScene([20, 30, 40]), [0.02, 0.04, -0.03])
  near(toRobotics(new Vector3(...toScene([20, 30, 40])).multiplyScalar(1000)), [20, 30, 40])
  const x = new Vector3(...toScene([1000, 0, 0]))
  const y = new Vector3(...toScene([0, 1000, 0]))
  near(x.cross(y).toArray(), toScene([0, 0, 1000]))
})

test('zero and analytical bent poses match hand-calculated endpoints', () => {
  const neutral = forwardKinematics(zero)
  near(neutral.shoulder, [0, 0, 41])
  near(neutral.elbow, [0, 0, 92])
  near(neutral.wrist, [0, 0, 152])
  near(neutral.tcp, [0, -3, 201])
  near(neutral.approach, [0, 0, 1])
  const pitch = forwardKinematics({ ...zero, elbow: 60 })
  near(pitch.tcp, [0, -(109 * Math.sqrt(3) / 2 + 1.5), 92 + 54.5 - 3 * Math.sqrt(3) / 2])
  near(pitch.approach, [0, -Math.sqrt(3) / 2, .5])
  const roll = forwardKinematics({ ...zero, wrist: 60 })
  near(roll.tcp, [3 * Math.sqrt(3) / 2, -1.5, 201])
  near(roll.orientation, [0, 0, .5, Math.sqrt(3) / 2])
  near(forwardKinematics({ ...zero, gripper: 37 }).tcp, neutral.tcp)
})

test('actual GLB nodes share FK, exported offsets apply once, and clones remain independent', async () => {
  const reference = await readFile(new URL('../../robot_arm_reference/yellow_robotic_arm.glb', import.meta.url))
  const deployed = await readFile(new URL('../public/models/yellow_robotic_arm.glb', import.meta.url))
  assert.deepEqual(deployed, reference)
  const { scene } = await new GLTFLoader().parseAsync(deployed.buffer.slice(deployed.byteOffset, deployed.byteOffset + deployed.byteLength), '')
  const model = scene.clone(true)
  const rig = bindModelRig(model, robotConfig)
  const untouched = bindModelRig(scene.clone(true), robotConfig)
  const fixed = model.getObjectByName('FixedBase')
  near(fixed.getWorldPosition(new Vector3()).toArray(), [0, 0, 0])
  assert.ok(Math.abs(new Box3().setFromObject(fixed).min.y) < 1e-7)
  const before = rig.nodes.shoulder.quaternion.clone()
  rig.apply(robotConfig.home)
  assert.ok(rig.nodes.shoulder.quaternion.angleTo(before) < 1e-7)
  const exportedBase = untouched.nodes.base.quaternion.clone()
  const points = (node) => toRobotics(node.getWorldPosition(new Vector3()).multiplyScalar(1000))
  for (const pose of [zero, robotConfig.home, ...robotConfig.demo,
    { base: 85, shoulder: -28, elbow: 60, wrist: 80, gripper: 37 }]) {
    rig.apply(pose)
    const fk = forwardKinematics(pose)
    for (const id of ['shoulder', 'elbow', 'wrist', 'tcp']) near(points(rig.nodes[id]), fk[id])
    const left = new Vector3(0, 1, 0).applyQuaternion(rig.nodes.leftJaw.quaternion)
    const right = new Vector3(0, 1, 0).applyQuaternion(rig.nodes.rightJaw.quaternion)
    near(left.toArray(), [-right.x, right.y, right.z])
    near(fixed.getWorldPosition(new Vector3()).toArray(), [0, 0, 0])
  }
  assert.ok(untouched.nodes.base.quaternion.angleTo(exportedBase) < 1e-7)
  assert.equal(scene.getObjectByName('Servo5_Gripper').parent.name, 'Joint_Wrist_Roll')
  assert.equal(scene.getObjectByName('Servo3_Elbow').parent.name, 'Joint_Shoulder_Pitch')
})

test('sampled workspace respects all limits and computes bounds from its points', () => {
  const { samples, min, max, maxReach } = getWorkspace()
  assert.equal(samples.length, 19 * 9 * 14 * 9)
  for (const sample of samples) {
    for (const [id, angle] of Object.entries(sample.angles)) {
      const [low, high] = robotConfig.joints[id].limits
      assert.ok(angle >= low && angle <= high)
    }
  }
  for (const i of [0, 1, 2]) {
    assert.equal(min[i], Math.min(...samples.map((s) => s.tcp[i])))
    assert.equal(max[i], Math.max(...samples.map((s) => s.tcp[i])))
  }
  assert.equal(maxReach, Math.max(...samples.map(({ tcp }) => Math.hypot(tcp[0], tcp[1]))))
})

test('picking distinguishes proximity, approach, clearance and possible re-placement', () => {
  const platform = { ...defaultPlatform, height: 40, distance: 120 }
  const target = pickTarget(platform)
  near(target, [0, -120, 48])
  const atTarget = { angles: zero, tcp: target, wrist: [0, -116, 58], elbow: [0, -80, 65], approach: [0, 0, -1] }
  assert.equal(validatePick([atTarget], platform).status, 'Reachable within sampled simulation tolerance')
  const upward = { ...atTarget, approach: [0, 0, 1] }
  assert.equal(validatePick([upward], platform).status, 'No reachable pose found')
  assert.equal(validatePick([{ ...atTarget, wrist: [0, -120, 40] }], platform).candidate, undefined)
  const displaced = validatePick([atTarget], { ...platform, distance: 175 })
  assert.equal(displaced.status, 'Requires different platform placement')
  assert.equal(displaced.closestDistance, 55)
  assert.deepEqual(displaced.suggested, { height: 40, distance: 120 })
})
