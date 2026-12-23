import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SimulationController } from '../src/robotics/simulationController.ts'
import { TaskExecutor } from '../src/robotics/automation/executor.ts'
import { estimateDuration, newStep, newTask, sampleTask, validateStep, validateTask } from '../src/robotics/automation/tasks.ts'
import { localTaskRepository, parseTask } from '../src/robotics/automation/repository.ts'

function rig() {
  const robot = new SimulationController()
  let now = 0
  const runner = new TaskExecutor(robot, () => now)
  const advance = (ms) => { robot.advance(ms / 1000); now += ms; runner.tick() }
  const step = (base, delayMs = 0) => ({ ...newStep({ ...robot.config.home, base }, 40), delayMs })
  const draft = (...steps) => ({ ...newTask(), steps })
  const command = (base) => robot.command({ targets: { base }, context: { source: 'Manual', kind: 'Joint target' } })
  return { robot, runner, advance, step, draft, command }
}

test('sequence waits for genuine movement, then a delay, with deterministic fixed repeats', () => {
  const { robot, runner, advance, step, draft } = rig()
  const task = { ...draft(step(40, 200), step(0)), repeat: { mode: 'fixed', count: 2 } }
  assert.equal(estimateDuration(task, robot.config.home), 4400)
  assert.equal(runner.play(task), true)
  assert.equal(runner.play(task), false)
  task.steps[0].pose.base = -40
  advance(500)
  assert.equal(robot.getSnapshot().current.base, 20)
  assert.equal(runner.getSnapshot().completedSteps, 0)
  advance(500)
  assert.equal(runner.getSnapshot().phase, 'delay')
  advance(199)
  assert.equal(robot.getSnapshot().target.base, 40)
  advance(1)
  assert.equal(robot.getSnapshot().target.base, 0)
  advance(1000)
  assert.equal(runner.getSnapshot().cycles, 1)
  assert.equal(runner.getSnapshot().cycle, 2)
  advance(1000)
  advance(200)
  advance(1000)
  assert.equal(runner.getSnapshot().cycles, 2)
  assert.equal(runner.getSnapshot().completedSteps, 4)
  assert.equal(runner.getSnapshot().elapsedMs, 4400)
  assert.equal(runner.getSnapshot().status, 'Completed')
})

test('pause preserves both motion and delay and excludes paused time', () => {
  const { robot, runner, advance, step, draft } = rig()
  runner.play(draft(step(40, 100)))
  advance(200)
  runner.pause()
  advance(5000)
  assert.equal(robot.getSnapshot().current.base, 8)
  runner.resume()
  advance(800)
  advance(40)
  runner.pause()
  assert.equal(runner.getSnapshot().delayMs, 60)
  advance(5000)
  assert.equal(runner.getSnapshot().delayMs, 60)
  runner.resume()
  advance(60)
  assert.equal(runner.getSnapshot().elapsedMs, 1100)
  assert.equal(runner.getSnapshot().status, 'Completed')
})

test('valid manual moves preempt playback or pauses while rejected commands preserve ownership', () => {
  const { robot, runner, advance, command, step, draft } = rig()
  runner.play(draft(step(40, 200), step(60)))
  advance(1000)
  assert.equal(command(1e9).ok, false)
  assert.equal(runner.getSnapshot().status, 'Running')
  runner.pause()
  assert.equal(command(-10).ok, true)
  assert.equal(runner.getSnapshot().status, 'Stopped')
  runner.resume()
  advance(5000)
  assert.equal(robot.getSnapshot().current.base, -10)
  assert.equal(runner.getSnapshot().cycles, 0)
  assert.equal(runner.getSnapshot().cancellations, 1)
})

test('continuous loops and pending delays stop immediately via simulation stop', () => {
  const { robot, runner, advance, step, draft } = rig()
  const task = { ...draft({ ...step(0, 20), type: 'Wait' }), repeat: { mode: 'continuous' } }
  runner.play(task)
  for (let i = 0; i < 100; i++) advance(20)
  assert.equal(runner.getSnapshot().cycles, 100)
  assert.ok(runner.getSnapshot().log.length <= 80)
  robot.stop('Manual')
  runner.resume()
  advance(10000)
  assert.equal(runner.getSnapshot().cycles, 100)
  assert.equal(runner.getSnapshot().status, 'Stopped')
  assert.equal(runner.play(draft()), false)
  assert.equal(runner.getSnapshot().status, 'Failed')
})

test('recording completion events contain actual poses and omit cancelled/rejected motion', () => {
  const { robot, runner, advance, command, step, draft } = rig()
  const completed = []
  robot.onCompleted((event) => { if (event.context.source === 'Manual') completed.push(event) })
  runner.recording('recording')
  assert.equal(runner.play(draft(step(40))), false)
  command(40)
  advance(100)
  command(10)
  advance(1000)
  command(400)
  const token = Symbol('jog')
  robot.startJog('base', 1, token)
  advance(200)
  robot.releaseJog(token, 'Jog released', true)
  assert.deepEqual(completed.map(({ context }) => context.kind), ['Joint target', 'Jog'])
  assert.equal(completed[0].pose.base, 10)
  assert.equal(completed[1].pose.base, 23)
  runner.recording('off')
  runner.play(draft(step(0)))
  advance(1000)
  assert.equal(completed.length, 2)
})

test('versioned storage and import validate bounds and preserve corrupt data', () => {
  const task = sampleTask()
  assert.deepEqual(parseTask(JSON.stringify(task)).steps, validateTask(task).steps)
  assert.throws(() => validateTask({ ...task, schemaVersion: 2 }), /schema/)
  assert.throws(() => validateTask({ ...task, repeat: { mode: 'fixed', count: 101 } }), /count/)
  for (const patch of [{ type: 'Sensor' }, { delayMs: -1 }, { speed: Infinity }, { pose: { base: 1 } }, { pose: { ...task.steps[0].pose, base: 100 } }]) {
    assert.throws(() => validateStep({ ...task.steps[0], ...patch }))
  }
  assert.throws(() => parseTask(' '.repeat(256001)), /256/)
  let raw = null
  const repo = localTaskRepository(() => ({ getItem: () => raw, setItem: (_, value) => { raw = value } }))
  repo.save(task)
  assert.equal(repo.list().tasks[0].id, task.id)
  repo.save({ ...task, name: 'Renamed' })
  assert.equal(repo.list().tasks.length, 1)
  assert.equal(repo.list().tasks[0].name, 'Renamed')
  repo.delete(task.id)
  assert.equal(repo.list().tasks.length, 0)
  raw = 'damaged'
  assert.ok(repo.list().warning)
  assert.throws(() => repo.save(task))
  assert.equal(raw, 'damaged')
})
