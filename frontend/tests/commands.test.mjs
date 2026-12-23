import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SimulationController } from '../src/robotics/simulationController.ts'
import { ConveyorController, stopSimulation } from '../src/robotics/conveyor/controller.ts'
import { TaskExecutor } from '../src/robotics/automation/executor.ts'
import { newTask, newStep } from '../src/robotics/automation/tasks.ts'
import { CommandDispatcher } from '../src/robotics/commands/dispatcher.ts'
import { interpretDeterministic } from '../src/robotics/commands/parser.ts'
import { defaultSource, makeProposal, validateActions } from '../src/robotics/commands/commands.ts'

test('initial provider follows the configured preference with an offline fallback', () => {
  const providers = { preferred: 'gemini', gemini: { available: true }, ollama: { available: true } }
  assert.equal(defaultSource(providers), 'gemini')
  assert.equal(defaultSource({ ...providers, preferred: 'ollama' }), 'ollama')
  assert.equal(defaultSource({ ...providers, preferred: 'deterministic' }), 'deterministic')
  assert.equal(defaultSource({ ...providers, gemini: { available: false } }), 'deterministic')
  assert.equal(defaultSource(), 'deterministic')
})

test('camera status and observations are read-only and cannot be combined with motion', () => {
  const camera = interpretDeterministic('Is the camera running?', [])
  assert.equal(camera.confirmation, false)
  assert.equal(camera.actions[0].type, 'GET_CAMERA_STATUS')
  const observations = interpretDeterministic('What objects can you see?', [])
  assert.equal(observations.actions[0].type, 'GET_VISION_OBSERVATIONS')
  assert.throws(() => validateActions([...observations.actions, { type: 'HOME', parameters: {} }]), /Camera queries/)
  assert.equal(interpretDeterministic('Pick the bottle', []).actions[0].type, 'UNSUPPORTED_COMMAND')
})

const flush = () => new Promise((resolve) => setImmediate(resolve))
function env() {
  let time = 0
  const robot = new SimulationController()
  const belt = new ConveyorController()
  const tasks = new TaskExecutor(robot, () => time)
  const task = { ...newTask(), name: 'Object Transfer', steps: [newStep({ ...robot.config.home, base: 10 }, 50)] }
  const records = [{ task, database: true, revision: 1 }]
  const commands = new CommandDispatcher(robot, belt, tasks, {
    list: async () => records, get: async (id) => records.find((item) => item.task.id === id), history: async () => 'isolated history',
  })
  commands.watchGlobalStop()
  return { robot, belt, tasks, commands, records, tick(ms) { time += ms; robot.advance(ms / 1000); belt.advance(ms / 1000); tasks.tick() } }
}

test('deterministic validation and clarification do not need provider or backend', () => {
  assert.throws(() => interpretDeterministic('Set base to 100 degrees', []))
  assert.throws(() => interpretDeterministic('Set conveyor speed to 99 mm/s', []))
  assert.throws(() => validateActions([{ type: 'HOME', parameters: { shell: 'bad' } }]))
  assert.equal(interpretDeterministic('Pick the red object', []).actions[0].type, 'UNSUPPORTED_COMMAND')
  assert.equal(interpretDeterministic('Move it to 30 degrees', []).actions[0].type, 'CLARIFICATION_REQUIRED')
  assert.equal(interpretDeterministic('Move it to 30 degrees', [], 'base').actions[0].parameters.joint, 'base')
  assert.equal(interpretDeterministic('Execute Object Transfer five times', [{ id: '1', name: 'Object Transfer' }]).actions[0].parameters.cycles, 5)
  assert.equal(interpretDeterministic('Execute Transfer', [{ id: '1', name: 'Transfer' }, { id: '2', name: 'transfer' }]).actions[0].type, 'CLARIFICATION_REQUIRED')
})

test('confirmation binds a one-use proposal and stale or cancelled tokens cannot move', async () => {
  const { commands, robot } = env()
  const proposal = interpretDeterministic('Set base to 45 degrees', [])
  const first = commands.propose(proposal, [])
  await assert.rejects(commands.execute(first), /confirmation/i)
  assert.equal(robot.getSnapshot().current.base, 0)
  commands.cancel()
  await assert.rejects(commands.execute(first, true), /unused proposal/)
  const second = commands.propose(proposal, [])
  robot.setSpeed(90, 'Manual')
  await assert.rejects(commands.execute(second, true), /changed/)
  assert.equal(robot.getSnapshot().current.base, 0)
})

test('serial movements wait for controller completion and are not executed twice', async () => {
  const { commands, robot, tick } = env()
  const proposal = interpretDeterministic('Open gripper, rotate base to 45 degrees, then close gripper', [])
  const token = commands.propose(proposal, [])
  const result = commands.execute(token, true)
  await assert.rejects(commands.execute(token, true), /unused proposal/)
  await flush()
  assert.equal(robot.getSnapshot().target.gripper, 37)
  assert.equal(robot.getSnapshot().target.base, 0)
  tick(900)
  await flush()
  assert.equal(robot.getSnapshot().target.base, 45)
  tick(900)
  await flush()
  assert.equal(robot.getSnapshot().target.gripper, 0)
  tick(900)
  assert.equal((await result).length, 3)
  assert.equal(commands.getSnapshot().status, 'Completed')
})

test('manual interruption and global stop cancel subsequent actions', async () => {
  const { commands, belt, robot } = env()
  const proposal = interpretDeterministic('Set base to 45 degrees, then start conveyor', [])
  const running = commands.execute(commands.propose(proposal, []), true)
  await flush()
  robot.command({ targets: { base: 2 }, context: { source: 'Manual', kind: 'Joint target' } })
  assert.match((await running).at(-1), /interrupted/)
  assert.equal(belt.getSnapshot().mode, 'Stopped')
  robot.stop()
  const active = commands.execute(commands.propose(proposal, []), true)
  await flush()
  stopSimulation(robot, belt)
  await active
  assert.equal(commands.getSnapshot().status, 'Cancelled')
  assert.equal(robot.getSnapshot().running, false)
  assert.equal(belt.getSnapshot().globalStopped, true)
  const stale = commands.propose(proposal, [])
  stopSimulation(robot, belt)
  await assert.rejects(commands.execute(stale, true), /unused proposal/)
})

test('saved tasks revalidate before any movement and report actual shared executor completion', async () => {
  const { commands, robot, tasks, records, tick } = env()
  const proposal = interpretDeterministic('Execute Object Transfer', records.map(({ task }) => task))
  const token = commands.propose(proposal, records)
  records[0].revision++
  assert.match((await commands.execute(token, true))[0], /changed/)
  assert.equal(robot.getSnapshot().running, false)
  let source
  tasks.onLifecycle((event) => { source = event.source })
  const active = commands.execute(commands.propose(proposal, records), true)
  await flush()
  tick(1200)
  assert.match((await active)[0], /completed 1 cycle/)
  assert.equal(source, 'AI Control')
})

test('read-only responses reflect state and do not require confirmation', async () => {
  const { commands, belt } = env()
  belt.command({ type: 'start' })
  const proposal = makeProposal([{ type: 'GET_CONVEYOR_STATUS', parameters: {} }], 'deterministic', '')
  assert.equal(proposal.confirmation, false)
  assert.match((await commands.execute(commands.propose(proposal, [])))[0], /running/)
})

test('confirmed pause and resume control an AI-owned task without opening a second sequence', async () => {
  const { commands, records, robot, tasks, tick } = env()
  const start = interpretDeterministic('Execute Object Transfer', records.map(({ task }) => task))
  const running = commands.execute(commands.propose(start, records), true)
  await flush()
  const pause = commands.propose(interpretDeterministic('Pause task', []), [])
  assert.match((await commands.execute(pause, true))[0], /Paused/)
  tick(700)
  assert.equal(robot.getSnapshot().current.base, 0)
  assert.equal(tasks.getSnapshot().status, 'Paused')
  const resume = commands.propose(interpretDeterministic('Resume task', []), [])
  assert.match((await commands.execute(resume, true))[0], /Running/)
  tick(700)
  assert.match((await running)[0], /completed 1 cycle/)
})
