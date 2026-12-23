import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Object3D, Vector3 } from 'three'
import { robotConfig } from '../src/robotics/config.ts'
import { jointQuaternion } from '../src/robotics/pose.ts'
import { SimulationController } from '../src/robotics/simulationController.ts'

test('home, current, and target begin at the configured pose', () => {
  const controller = new SimulationController()
  const { commanded, current, target, running } = controller.getSnapshot()
  assert.deepEqual(commanded, robotConfig.home)
  assert.deepEqual(current, commanded)
  assert.deepEqual(target, commanded)
  assert.equal(running, false)
})

test('invalid and out-of-limit commands reject atomically', () => {
  const controller = new SimulationController()
  const before = controller.getSnapshot()
  for (const targets of [{}, { missing: 0 }, { base: NaN }, { base: Infinity }, { base: '3' },
    { shoulder: 15, elbow: 1000 }, { gripper: -1 }]) {
    assert.equal(controller.command({ targets }).ok, false)
    assert.equal(controller.getSnapshot(), before)
  }
  assert.equal(controller.setSpeed(Infinity).ok, false)
  assert.equal(controller.setSpeed(1).ok, false)
  assert.equal(controller.getSnapshot(), before)
})

test('elapsed-time motion respects configured speed and reaches the exact targets', () => {
  const first = new SimulationController()
  const second = new SimulationController()
  for (const controller of [first, second]) {
    assert.equal(controller.setSpeed(40).ok, true)
    assert.equal(controller.command({ targets: { base: 40, shoulder: 34, gripper: 0 } }).ok, true)
    assert.equal(controller.getSnapshot().current.base, 0)
    assert.equal(controller.getSnapshot().target.base, 40)
  }
  first.advance(0.5)
  for (let index = 0; index < 10; index++) second.advance(0.05)
  assert.deepEqual(first.getSnapshot(), second.getSnapshot())
  assert.equal(first.getSnapshot().current.base, 20)
  assert.equal(first.getSnapshot().current.shoulder, 34)
  first.advance(0.5)
  assert.deepEqual(first.getSnapshot().current, first.getSnapshot().target)
  assert.equal(first.getSnapshot().running, false)
})

test('stop holds the intermediate pose until a valid movement command', () => {
  const controller = new SimulationController()
  controller.command({ targets: { base: 80, wrist: -50 } })
  controller.advance(0.2)
  controller.stop()
  const stopped = controller.getSnapshot()
  assert.equal(stopped.commanded.base, 80)
  assert.deepEqual(stopped.target, stopped.current)
  assert.equal(stopped.running, false)
  assert.equal(controller.command({ targets: { base: 100 } }).ok, false)
  controller.advance(10)
  assert.equal(controller.getSnapshot(), stopped)
  assert.equal(controller.home().ok, true)
  controller.advance(5)
  assert.deepEqual(controller.getSnapshot().current, robotConfig.home)
})

test('demo progresses through targets, returns home, and can be interrupted', () => {
  const controller = new SimulationController()
  assert.equal(controller.startDemo().ok, true)
  assert.deepEqual(controller.getSnapshot().target, robotConfig.demo[0])
  controller.advance(20)
  assert.deepEqual(controller.getSnapshot().current, robotConfig.home)
  assert.equal(controller.getSnapshot().demo, false)
  assert.equal(controller.startDemo().ok, true)
  controller.advance(0.3)
  controller.stop()
  const stopped = controller.getSnapshot()
  controller.advance(30)
  assert.equal(controller.getSnapshot(), stopped)
  controller.startDemo()
  controller.command({ targets: { wrist: 15 } })
  assert.equal(controller.getSnapshot().demo, false)
})

test('accumulated demo time matches fixed small timesteps', () => {
  const first = new SimulationController()
  const second = new SimulationController()
  first.startDemo()
  second.startDemo()
  first.advance(2.3)
  for (let index = 0; index < 23; index++) second.advance(0.1)
  for (const id of Object.keys(robotConfig.joints)) {
    assert.ok(Math.abs(first.getSnapshot().current[id] - second.getSnapshot().current[id]) < 1e-8)
  }
  assert.deepEqual(first.getSnapshot().target, second.getSnapshot().target)
})

test('axis and offsets are configurable and paired jaws counter-rotate', () => {
  const joint = { ...robotConfig.joints.gripper, direction: -1, rotationOffsetDeg: 5 }
  const left = new Vector3(0, 1, 0).applyQuaternion(jointQuaternion(joint, 35))
  const right = new Vector3(0, 1, 0).applyQuaternion(jointQuaternion(joint, 35, -1))
  assert.ok(Math.abs(left.x - 0.5) < 1e-8)
  assert.ok(Math.abs(left.x + right.x) < 1e-8)
  assert.ok(Math.abs(left.y - right.y) < 1e-8)
  const wrist = jointQuaternion(robotConfig.joints.wrist, 90)
  assert.ok(new Vector3(1, 0, 0).applyQuaternion(wrist).distanceTo(new Vector3(0, 0, -1)) < 1e-8)
})

test('configured pivots preserve downstream positions under parent rotations', () => {
  const { joints } = robotConfig
  const root = new Object3D()
  let parent = root
  const rig = Object.fromEntries(['base', 'shoulder', 'elbow', 'wrist', 'gripper'].map((id) => {
    const node = new Object3D()
    node.position.set(...joints[id].pivot)
    parent.add(node)
    parent = node
    return [id, node]
  }))
  const location = (id) => rig[id].getWorldPosition(new Vector3())
  const gripper = location('gripper')
  const shoulder = location('shoulder')
  rig.shoulder.quaternion.copy(jointQuaternion(joints.shoulder, 25))
  assert.deepEqual(location('shoulder'), shoulder)
  assert.ok(location('gripper').distanceTo(gripper) > 20)
  const newGripper = location('gripper')
  rig.elbow.quaternion.copy(jointQuaternion(joints.elbow, -32))
  assert.ok(location('gripper').distanceTo(newGripper) > 15)
  const newShoulder = location('shoulder')
  rig.base.quaternion.copy(jointQuaternion(joints.base, 45))
  assert.deepEqual(location('shoulder'), newShoulder)
  assert.notEqual(location('gripper').x, 0)
})
