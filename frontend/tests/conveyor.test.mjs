import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ConveyorController, observe, stopSimulation } from '../src/robotics/conveyor/controller.ts'
import { conveyorConfig as config, objectCatalog } from '../src/robotics/conveyor/config.ts'
import { detectionWindow } from '../src/robotics/conveyor/sensorSimulation.ts'
import { evaluateConveyorStation } from '../src/robotics/conveyor/reachability.ts'
import { SimulationController } from '../src/robotics/simulationController.ts'
import { TaskExecutor } from '../src/robotics/automation/executor.ts'
import { sampleTask } from '../src/robotics/automation/tasks.ts'

const snapshot = (belt) => belt.getSnapshot()
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' differs from ' + b)

test('elapsed time, speed, pause and resume govern movement', () => {
  const belt = new ConveyorController()
  belt.add('metal')
  belt.command({ type: 'start' })
  belt.advance(.5)
  const initial = objectCatalog.metal.dimensions[0] / 2
  close(snapshot(belt).objects[0].along, initial + config.speed.default / 2)
  belt.command({ type: 'pause' })
  const paused = snapshot(belt)
  belt.advance(10)
  assert.equal(snapshot(belt), paused)
  assert.equal(belt.command({ type: 'speed', speed: Infinity }), false)
  belt.command({ type: 'speed', speed: 60 })
  belt.command({ type: 'resume' })
  belt.advance(.5)
  close(snapshot(belt).objects[0].along, initial + config.speed.default / 2 + 30)
  close(snapshot(belt).operatingMs, 1000)
  belt.command({ type: 'stop' })
  const stopped = snapshot(belt)
  belt.advance(10)
  assert.equal(snapshot(belt), stopped)
})

test('capacity and insertion spacing hold across multiple object sizes', () => {
  const belt = new ConveyorController()
  assert.equal(belt.addMixed(), true)
  assert.equal(belt.add('paper'), true)
  assert.equal(belt.add('can'), true)
  assert.equal(belt.add('metal'), false)
  belt.setAutoStop(false)
  belt.command({ type: 'start' })
  belt.advance(5)
  const active = snapshot(belt).objects.filter((o) => !['Queued', 'Exited conveyor'].includes(o.phase))
  assert.ok(active.length >= 4)
  for (let i = 1; i < active.length; i++) {
    const [ahead, behind] = active.slice(i - 1, i + 1)
    const minimum = (objectCatalog[ahead.kind].dimensions[0] + objectCatalog[behind.kind].dimensions[0]) / 2 + config.spacing
    assert.ok(ahead.along - behind.along >= minimum - 1e-7)
  }
})

test('geometry yields ultrasonic distance and object-associated inductive signals', () => {
  const belt = new ConveyorController()
  belt.add('metal')
  belt.add('plastic')
  belt.setAutoStop(false)
  belt.command({ type: 'start' })
  belt.advance((config.ultrasonic.along - 9.5) / config.speed.default)
  assert.equal(snapshot(belt).ultrasonic.objectId, 'OBJ-001')
  assert.equal(snapshot(belt).ultrasonic.distance, config.ultrasonic.mount - 16)
  assert.equal(snapshot(belt).inductive.objectId, null)
  belt.advance((config.inductive.along - config.ultrasonic.along) / config.speed.default)
  assert.equal(snapshot(belt).inductive.objectId, 'OBJ-001')
  assert.equal(snapshot(belt).inductive.distance, config.inductive.mount - 16)
  assert.equal(snapshot(belt).objects.find((o) => o.id === 'OBJ-002').metal, 'unobserved')
  belt.advance(20)
  const s = snapshot(belt)
  assert.equal(s.metrics.presence, 2)
  assert.equal(s.metrics.metal, 1)
  assert.equal(s.metrics.noSignal, 1)
  assert.equal(s.metrics.exited, 2)
  assert.equal(s.objects[1].metal, 'passed without signal')
  assert.deepEqual(s.events.filter((e) => e.text === 'Inductive metal signal').map((e) => e.objectId), ['OBJ-001'])
  assert.deepEqual(s.events.filter((e) => e.text === 'Object exited ultrasonic region').map((e) => e.objectId),
    ['OBJ-002', 'OBJ-001'])
  assert.equal(observe(s.objects[1], s).cameraClassification, null)
  assert.equal(detectionWindow(s.objects[1], 'ultrasonic').gap, config.ultrasonic.mount - 13)
})

test('one large tick matches small ticks and cannot skip the picking station', () => {
  const run = (ticks) => {
    const belt = new ConveyorController()
    belt.addMixed()
    belt.command({ type: 'start' })
    ticks.forEach((seconds) => belt.advance(seconds))
    return belt
  }
  const big = run([100])
  const a = snapshot(big)
  const b = snapshot(run(Array(1000).fill(.01)))
  assert.equal(a.readyId, 'OBJ-001')
  assert.equal(a.mode, 'Station hold')
  assert.equal(a.metrics.arrived, 1)
  assert.equal(a.metrics.metal, b.metrics.metal)
  assert.equal(a.metrics.presence, b.metrics.presence)
  assert.equal(a.metrics.noSignal, b.metrics.noSignal)
  assert.deepEqual(a.events.map(({ text, objectId }) => [text, objectId]), b.events.map(({ text, objectId }) => [text, objectId]))
  close(a.travel, b.travel)
  close(a.objects.find((o) => o.id === a.readyId).along, config.station)
  assert.equal(big.command({ type: 'start' }), false)
  assert.equal(big.acknowledge(), true)
  assert.equal(snapshot(big).mode, 'Stopped')
  assert.equal(big.command({ type: 'start' }), true)
  big.advance(12)
  assert.notEqual(snapshot(big).readyId, a.readyId)
  assert.equal(big.remove(snapshot(big).readyId), true)
  assert.equal(snapshot(big).readyId, null)
  assert.equal(snapshot(big).metrics.removed, 1)
})

test('global stop cancels arm playback and prevents conveyor resumption until a fresh Start', () => {
  const robot = new SimulationController()
  const executor = new TaskExecutor(robot)
  const belt = new ConveyorController()
  const task = sampleTask()
  task.steps = [task.steps[2]]
  assert.equal(executor.play(task), true)
  belt.add('can')
  belt.command({ type: 'start' })
  belt.advance(.5)
  robot.advance(.1)
  const pose = robot.getSnapshot().current
  const position = snapshot(belt).objects[0].along
  stopSimulation(robot, belt, 'Manual')
  assert.equal(executor.getSnapshot().status, 'Stopped')
  assert.equal(belt.command({ type: 'resume' }), false)
  belt.advance(900)
  robot.advance(900)
  assert.equal(robot.getSnapshot().current, pose)
  assert.equal(snapshot(belt).objects[0].along, position)
  assert.equal(belt.command({ type: 'start' }), true)
  belt.advance(.1)
  assert.ok(snapshot(belt).objects[0].along > position)
  assert.equal(new ConveyorController().getSnapshot().mode, 'Stopped')
})

test('picking uses the existing workspace with provisional conveyor placement', () => {
  const pick = evaluateConveyorStation(config.distance, config.height, 'metal')
  assert.deepEqual(pick.target, [0, -141, 41])
  assert.ok(pick.candidateDistance < 5)
  assert.equal(evaluateConveyorStation(220, 33, 'metal').candidate, undefined)
})
