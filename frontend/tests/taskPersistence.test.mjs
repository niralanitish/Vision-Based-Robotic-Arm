import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SimulationController } from '../src/robotics/simulationController.ts'
import { TaskExecutor } from '../src/robotics/automation/executor.ts'
import { ExecutionOutbox } from '../src/robotics/automation/outbox.ts'
import { inspectBrowserTasks } from '../src/robotics/automation/repository.ts'
import { newTask, newStep, sampleTask } from '../src/robotics/automation/tasks.ts'

function storage() {
  const values = new Map()
  return {
    get length() { return values.size },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  }
}

function execution() {
  const robot = new SimulationController()
  let time = 0
  const executor = new TaskExecutor(robot, () => time)
  const trace = []
  executor.onLifecycle((record) => trace.push(record))
  const task = { ...newTask(), steps: [newStep({ ...robot.config.home, base: 15 }, 30)] }
  return { robot, executor, trace, task, advance(ms) { time += ms; robot.advance(ms / 1000); executor.tick() } }
}

test('lifecycle captures an immutable simulation snapshot, accurate counters and source', () => {
  const { executor, task, trace, advance } = execution()
  assert.equal(executor.play(task, { source: 'Task Library', taskId: task.id }), true)
  task.name = 'changed editor name'
  task.steps[0].pose.base = -20
  advance(500)
  assert.deepEqual(trace.map(({ status }) => status), ['running', 'completed'])
  assert.equal(trace[0].id, trace[1].id)
  assert.equal(trace[1].taskId, task.id)
  assert.equal(trace[1].source, 'Task Library')
  assert.equal(trace[1].snapshot.steps[0].pose.base, 15)
  assert.equal(trace[1].snapshot.name, 'Untitled task')
  assert.equal(trace[1].completedSteps, 1)
  assert.equal(trace[1].completedCycles, 1)
  assert.equal(trace[1].durationMs, 500)
  assert.equal(trace[1].mode, 'simulation')
})

test('valid manual interruption and explicit stop persist distinct terminal statuses', () => {
  const { robot, executor, task, trace, advance } = execution()
  executor.play(task)
  advance(100)
  robot.command({ targets: { base: -5 }, context: { source: 'Manual', kind: 'Joint target' } })
  assert.equal(trace.at(-1).status, 'cancelled')
  assert.equal(trace.at(-1).completedCycles, 0)
  executor.play(task)
  executor.stop()
  assert.equal(trace.at(-1).status, 'stopped')
  assert.notEqual(trace[0].id, trace.at(-1).id)
})

test('pending records survive browser reload and retry the same terminal ID', async () => {
  const { executor, task, trace, advance } = execution()
  executor.play(task)
  advance(500)
  const local = storage()
  const queue = new ExecutionOutbox(() => local, async () => { throw Error('offline') }, () => {})
  queue.enqueue(trace[0])
  queue.enqueue(trace[1])
  await queue.flush()
  assert.equal(queue.snapshot().pending, 1)
  const saved = []
  const reloaded = new ExecutionOutbox(() => local, async (record) => saved.push(record), () => {})
  await reloaded.flush()
  await reloaded.flush()
  assert.deepEqual(saved, [JSON.parse(JSON.stringify(trace[1]))])
  assert.equal(local.length, 0)
})

test('a terminal update arriving during a start write survives until acknowledgement', async () => {
  const { executor, task, trace, advance } = execution()
  executor.play(task)
  advance(500)
  const local = storage()
  const written = []
  let unblock
  const pending = new Promise((resolve) => { unblock = resolve })
  const queue = new ExecutionOutbox(() => local, async (record) => {
    written.push(record.status)
    if (record.status === 'running') await pending
  }, () => {})
  queue.enqueue(trace[0])
  const flush = queue.flush()
  queue.enqueue(trace[1])
  unblock()
  await flush
  assert.deepEqual(written, ['running', 'completed'])
  assert.equal(queue.snapshot().pending, 0)
})

test('legacy migration scan preserves backups and separates invalid entries', () => {
  const local = storage()
  const task = sampleTask()
  delete task.category
  const raw = JSON.stringify({ schemaVersion: 1, tasks: [task, { ...task, schemaVersion: 9 }] })
  local.setItem('robot-arm.tasks.v1', raw)
  const scan = inspectBrowserTasks(() => local)
  assert.equal(scan.total, 2)
  assert.equal(scan.failed, 1)
  assert.equal(scan.tasks[0].id, task.id)
  assert.equal(local.getItem('robot-arm.tasks.v1'), raw)
})
