import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SimulationController } from '../src/robotics/simulationController.ts'
import { jointIds } from '../src/robotics/types.ts'
import { forwardKinematics } from '../src/robotics/kinematics.ts'

const context = (kind) => ({ source: 'Manual', kind })
const command = (robot, targets, kind = 'Joint target') => robot.command({ targets, context: context(kind) })

test('all five actuators are independent and fine adjustment respects each limit', () => {
  for (const joint of jointIds) {
    const robot = new SimulationController()
    const initial = robot.getSnapshot().current
    const [, max] = robot.config.joints[joint].limits
    assert.equal(command(robot, { [joint]: max - .4 }).ok, true)
    robot.advance(5)
    assert.equal(robot.adjust(joint, 1).ok, true)
    robot.advance(1)
    assert.deepEqual(robot.getSnapshot().current, { ...initial, [joint]: max })
    assert.equal(robot.getSnapshot().history[0].status, 'Completed')
  }
})

test('custom pose validation is atomic, including when interrupting an active demo', () => {
  const robot = new SimulationController()
  robot.startDemo('Simulator')
  const before = robot.getSnapshot().target
  assert.equal(command(robot, { base: 10 }, 'Custom pose').ok, false)
  assert.equal(command(robot, { ...robot.config.home, wrist: Infinity }, 'Custom pose').ok, false)
  assert.equal(robot.getSnapshot().demo, true)
  assert.equal(robot.getSnapshot().target, before)
  const pose = { ...robot.config.home, base: 13, wrist: 24 }
  assert.equal(command(robot, pose, 'Custom pose').ok, true)
  assert.equal(robot.getSnapshot().demo, false)
  assert.equal(robot.getSnapshot().source, 'Manual')
  assert.equal(robot.getSnapshot().history.find((event) => event.kind === 'Demonstration').status, 'Cancelled')
  robot.advance(100)
  assert.deepEqual(robot.getSnapshot().current, pose)
})

test('only the owner of an active jog can release it; stale tokens cannot stop a new command', () => {
  const robot = new SimulationController()
  const first = Symbol('first')
  assert.equal(robot.startJog('shoulder', 1, first).ok, true)
  assert.equal(robot.startJog('base', 1, Symbol('other')).ok, false)
  robot.advance(.1)
  const pose = robot.getSnapshot().current
  robot.releaseJog(Symbol('other'), 'Release')
  assert.equal(robot.getSnapshot().jogging, 'shoulder')
  robot.releaseJog(first, 'Pointer cancelled')
  robot.advance(1)
  assert.deepEqual(robot.getSnapshot().current, pose)
  assert.equal(robot.getSnapshot().history.find((event) => event.kind === 'Jog' && event.status === 'Cancelled').detail, 'Pointer cancelled')
  command(robot, { base: -40 })
  robot.releaseJog(first, 'Stale release')
  robot.advance(10)
  assert.equal(robot.getSnapshot().current.base, -40)
})

test('stop cancels jog, pose and demonstration without resuming; home restores configuration', () => {
  for (const operation of [
    (robot) => robot.startJog('base', 1, Symbol()),
    (robot) => command(robot, { ...robot.config.home, base: 60 }, 'Custom pose'),
    (robot) => robot.startDemo('Simulator'),
  ]) {
    const robot = new SimulationController()
    operation(robot)
    robot.advance(.15)
    const held = robot.getSnapshot().current
    robot.stop('Manual')
    robot.advance(20)
    assert.deepEqual(robot.getSnapshot().current, held)
    assert.equal(robot.getSnapshot().running, false)
    assert.equal(robot.getSnapshot().jogging, null)
    assert.equal(robot.getSnapshot().demo, false)
    assert.equal(robot.getSnapshot().history[1].status, 'Cancelled')
    robot.home('Manual')
    robot.advance(5)
    assert.deepEqual(robot.getSnapshot().current, robot.config.home)
  }
})

test('manual interruption holds unrelated axes; the live TCP and history follow motion', () => {
  const robot = new SimulationController()
  robot.startDemo('Simulator')
  robot.advance(.1)
  const current = robot.getSnapshot().current
  const initialTcp = forwardKinematics(current).tcp
  command(robot, { base: 40 })
  assert.deepEqual(robot.getSnapshot().target, { ...current, base: 40 })
  assert.equal(robot.getSnapshot().history[0].status, 'Accepted')
  assert.equal(robot.setSpeed(100, 'Manual').ok, true)
  assert.equal(robot.getSnapshot().current, current)
  robot.advance(.25)
  assert.equal(robot.getSnapshot().current.base, current.base + 25)
  assert.notDeepEqual(forwardKinematics(robot.getSnapshot().current).tcp, initialTcp)
  robot.advance(10)
  assert.equal(robot.getSnapshot().history.find((event) => event.kind === 'Joint target').status, 'Completed')
  robot.clearHistory()
  assert.deepEqual(robot.getSnapshot().history, [])
})
