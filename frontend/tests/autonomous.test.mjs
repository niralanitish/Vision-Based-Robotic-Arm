import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AutonomousController, forMode } from '../src/robotics/autonomous/controller.ts'
import { defaultBoxes, defaults, heldCenter, observation, planCycle, validateConfiguration } from '../src/robotics/autonomous/planning.ts'
import { SimulationController } from '../src/robotics/simulationController.ts'
import { ConveyorController, stopSimulation } from '../src/robotics/conveyor/controller.ts'
import { TaskExecutor } from '../src/robotics/automation/executor.ts'
import { CommandDispatcher } from '../src/robotics/commands/dispatcher.ts'
import { interpretDeterministic } from '../src/robotics/commands/parser.ts'

function setup() {
  let time = 0
  const robot = new SimulationController(), belt = new ConveyorController()
  const control = new AutonomousController(robot, belt, () => false, () => time)
  control.connect()
  const state = control.getSnapshot
  async function tick() { await Promise.resolve(); time += 20; robot.advance(.02); belt.advance(.02) }
  async function until(check) {
    for (let i=0; i<3600 && !check(); i++) await tick()
    assert.ok(check(), JSON.stringify({ status: state().status, phase: state().phase, failure: state().failure }))
  }
  return { robot, belt, control, state, tick, until }
}
const finished = (state) => ['Completed', 'Failed'].includes(state().status)

test('mixed queue completes three independently validated cycles with distinct identities and measured durations', async () => {
  const { control, state, until, belt } = setup()
  control.loadDemo()
  const ids = belt.getSnapshot().objects.map((object) => object.id)
  assert.equal(state().metrics.cycles, 0)
  control.start(control.request('queued'))
  await until(() => finished(state))
  assert.equal(state().status, 'Completed')
  assert.deepEqual(state().placements.map(({item,destination}) => [item.id,destination.id]), ids.map((id,i) => [id,'ABC'[i]]))
  assert.equal(state().metrics.grasps, 3)
  assert.equal(state().metrics.placements, 3)
  assert.equal(state().metrics.cycles, 3)
  assert.equal(state().metrics.failedGrasps, 0)
  assert.deepEqual(state().metrics.byDestination, { A: 1, B: 1, C: 1, Reject: 0 })
  assert.ok(state().metrics.cycleTimes.every((duration) => duration > 5 && duration < 9))
  assert.equal(belt.getSnapshot().objects.length, 0)
})

test('rules use the object-associated sensor state and never treat missing signal as confirmed passage', () => {
  const { belt } = setup()
  belt.add('metal'); belt.command({type:'start'}); belt.advance(20)
  const conveyor = belt.getSnapshot(), item = conveyor.objects[0]
  const metal = forMode(defaults,'metal')
  assert.equal(observation(item,conveyor,metal,0).destination,'A')
  assert.equal(observation({ ...item, metal:'passed without signal' },conveyor,metal,0).destination,'B')
  assert.equal(observation({ ...item, metal:'unobserved' },conveyor,metal,0).destination,'Reject')
  assert.equal(observation({ ...item, id:'another' },conveyor,metal,0).destination,null)
  assert.equal(observation(item,conveyor,forMode(defaults,'colour'),0).destination,'A')
  assert.equal(observation(item,conveyor,forMode(defaults,'category'),0).destination,'A')
})

test('planning refuses undersized objects and intersecting/invalid geometry', async () => {
  const { control, state, until, belt, robot } = setup()
  assert.throws(() => validateConfiguration(defaults, defaultBoxes.map((box) => ({...box,position:[0,0,0]}))), /dimensions|overlap/)
  belt.add('bottle')
  const initial = robot.getSnapshot().current
  control.start(control.request('one'))
  await until(() => finished(state))
  assert.match(state().failure,/jaw/)
  assert.equal(state().metrics.planningFailures,1)
  assert.equal(state().metrics.ikFailures,0)
  assert.equal(state().metrics.cycles,0)
  assert.equal(state().metrics.grasps,0)
  assert.ok(belt.getSnapshot().readyId)
  assert.equal(robot.getSnapshot().current, initial)
  const other = setup()
  other.belt.add('metal')
  other.belt.command({type:'start'})
  other.belt.advance(20)
  const station = other.belt.getSnapshot()
  const obstruction = {...defaultBoxes[0],position:[0,-141,51],dimensions:[30,30,10]}
  assert.throws(() => planCycle(station.objects[0],station,defaultBoxes[1],[obstruction],other.robot.config.home), /interference/)
})

test('pause freezes active arm and queued count stops without starving manual operations afterward', async () => {
  const { control, state, until, tick, robot, belt } = setup()
  control.loadDemo()
  control.start(control.request('fixed',1))
  await until(() => robot.getSnapshot().running)
  assert.equal(robot.home('Manual').ok,false)
  assert.equal(belt.command({type:'reset'}),false)
  control.pause()
  const frozen = robot.getSnapshot().current
  for(let i=0;i<30;i++) await tick()
  assert.equal(robot.getSnapshot().current,frozen)
  control.resume()
  await until(() => finished(state))
  assert.equal(state().metrics.cycles,1)
  assert.equal(belt.getSnapshot().objects.length,2)
  assert.equal(robot.home('Manual').ok,true)
})

test('global stop preserves attached identity during transfer and only explicit recovery completes placement', async () => {
  const { control, state, until, tick, robot, belt } = setup()
  control.loadDemo()
  control.start(control.request('queued'))
  await until(() => !!state().held && state().phase === 'Moving to destination')
  const object = state().held
  const before = heldCenter(object,robot.getSnapshot().current,robot.config)
  for(let i=0;i<8;i++) await tick()
  assert.notDeepEqual(heldCenter(object,robot.getSnapshot().current,robot.config),before)
  stopSimulation(robot,belt)
  const frozen = robot.getSnapshot().current
  for(let i=0;i<20;i++) await tick()
  assert.equal(state().status,'Waiting for recovery')
  assert.equal(state().held.item.id,object.item.id)
  assert.equal(robot.getSnapshot().current,frozen)
  assert.equal(robot.startDemo('Simulator').ok,false)
  assert.equal(state().metrics.cycles,0)
  control.recover()
  await until(() => finished(state))
  assert.equal(state().metrics.cycles,1)
  assert.equal(state().placements[0].item.id,object.item.id)
  assert.equal(state().held,null)
})

test('continuous starts without manufacturing an object and can stop during conveyor waiting', async () => {
  const { control, state, tick, belt } = setup()
  control.start(control.request('continuous'))
  await tick()
  assert.equal(belt.getSnapshot().objects.length,0)
  control.stop()
  await tick()
  assert.equal(state().status,'Stopped')
  assert.equal(state().metrics.cycles,0)
})

test('stopping during approach preserves the station object and allocates no successful pick', async () => {
  const { control, state, until, tick, belt, robot } = setup()
  control.loadDemo()
  control.start(control.request('one'))
  await until(() => state().phase === 'Moving to approach pose')
  stopSimulation(robot, belt)
  const id = belt.getSnapshot().readyId
  for (let i=0;i<14;i++) await tick()
  assert.equal(state().status,'Stopped')
  assert.equal(belt.getSnapshot().readyId,id)
  assert.equal(state().metrics.grasps,0)
  assert.equal(state().metrics.cycles,0)
})

test('stop during lowering does not place the object and a full zone refuses the next attempt', async () => {
  const { control, state, until, belt, robot } = setup()
  belt.add('metal'); belt.add('plastic')
  const request = control.boundedRequest('transfer',2,'A')
  control.start(request)
  await until(() => state().phase === 'Lowering object')
  stopSimulation(robot,belt)
  assert.equal(state().status,'Waiting for recovery')
  assert.equal(state().placements.length,0)
  control.recover()
  await until(() => finished(state))
  assert.equal(state().placements.length,1)
  control.start(request)
  await until(() => finished(state))
  assert.match(state().failure,/full/)
  assert.equal(state().metrics.failedPlacements,1)
  assert.equal(state().metrics.cycles,1)
  assert.equal(state().placements.length,1)
})

test('AI uses one-time confirmation and does not create an unrestricted run', async () => {
  const { control, robot, belt, state, until } = setup()
  control.loadDemo()
  const task = new TaskExecutor(robot, () => 0)
  const dispatcher = new CommandDispatcher(robot,belt,task,{list:async()=>[],get:async()=>undefined,history:async()=>'',autonomous:()=>control})
  dispatcher.watchGlobalStop()
  const proposal = interpretDeterministic('Transfer the next conveyor object to Box A.',[])
  const token = dispatcher.propose(proposal,[])
  await assert.rejects(dispatcher.execute(token),/confirmation/)
  await dispatcher.execute(token,true)
  await assert.rejects(dispatcher.execute(token,true),/unused proposal/)
  await until(()=>finished(state))
  assert.equal(state().placements[0].destination.id,'A')
  assert.equal(state().metrics.cycles,1)
})
