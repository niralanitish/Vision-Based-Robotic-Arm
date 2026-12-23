import assert from 'node:assert/strict'
import { test } from 'node:test'
import { robotConfig } from '../src/robotics/config.ts'
import { solveIk, inLimits } from '../src/robotics/inverseKinematics.ts'
import { forwardKinematics } from '../src/robotics/kinematics.ts'
import { heldStationTarget, previewTrajectory, startCartesian, stationPoint } from '../src/robotics/cartesian.ts'
import { ConveyorController, stopSimulation } from '../src/robotics/conveyor/controller.ts'
import { SimulationController } from '../src/robotics/simulationController.ts'
import { TaskExecutor } from '../src/robotics/automation/executor.ts'
import { CommandDispatcher } from '../src/robotics/commands/dispatcher.ts'
import { interpretDeterministic } from '../src/robotics/commands/parser.ts'
import { validateActions } from '../src/robotics/commands/commands.ts'
import { calibrateVirtual, defaultVirtualSetup, fitHomography, mapVirtual } from '../src/robotics/calibration/virtualCalibration.ts'

const neutral = { base: 0, shoulder: 0, elbow: 0, wrist: 0, gripper: 17 }
const nearlyEqual = (a, b, eps = 1e-8) => a.forEach((value, i) => assert.ok(Math.abs(value-b[i]) < eps, a + ' vs ' + b))

test('IK reconstructs independently derived physical-model endpoints and a bounded workspace edge', () => {
  // From the vertical 41 + 51 + 60 + 49 mm stack, 3 mm longitudinal TCP offset and 60 degree elbow pitch.
  const bent = [0, -(109 * Math.sqrt(3) / 2 + 1.5), 92 + 54.5 - 3 * Math.sqrt(3) / 2]
  const poses = [[0, -3, 201], bent, forwardKinematics({ base: 85, shoulder: 48, elbow: 60, wrist: 80, gripper: 5 }).tcp]
  for (const target of poses) {
    const result = solveIk({ target, tolerance: .25 }, { ...robotConfig.home, gripper: 17 })
    assert.equal(result.reachable, true, JSON.stringify(result))
    assert.ok(result.positionError <= .25)
    assert.equal(result.angles.gripper, 17)
    assert.ok(inLimits(result.angles, robotConfig))
  }
})

test('IK validates finite inputs, keeps a nearest unsolved candidate and bounds iterations', () => {
  for (const target of [[300, 0, 150], [0, 0, -100], [0, 0, 240]]) {
    const result = solveIk({ target }, robotConfig.home)
    assert.equal(result.reachable, false)
    assert.ok(result.angles && inLimits(result.angles, robotConfig))
    assert.ok(result.iterations <= 144)
    assert.ok(result.positionError > 20)
  }
  assert.equal(solveIk({ target: [0, Infinity, NaN] }, neutral).angles, null)
  assert.equal(solveIk({ target: [0, 0, 1], maxIterations: 385 }, neutral).angles, null)
  assert.ok(solveIk({ target: [0, -141, 41], maxIterations: 1 }, neutral).iterations <= 1)
})

test('position and achievable roll/approach constraints retain the reference pose when suitable', () => {
  const reference = { ...neutral, base: 40, shoulder: 28, elbow: 23, wrist: -40 }
  const { tcp, approach } = forwardKinematics(reference)
  const exact = solveIk({ target: tcp, wrist: -40, approach, approachTolerance: 1 }, reference)
  assert.deepEqual(exact.angles, reference)
  assert.ok(exact.orientationError < 1e-5)
  const recovered = solveIk({ target: tcp, wrist: -40, approach, approachTolerance: 2 }, robotConfig.home)
  assert.ok(recovered.reachable, JSON.stringify(recovered))
  assert.equal(recovered.angles.wrist, -40)
  assert.ok(recovered.orientationError < 2)
  assert.equal(solveIk({ target: tcp, wrist: 90 }, neutral).angles, null)
  assert.equal(solveIk({ target: [0, -3, 201], approach: [0, 0, -1], approachTolerance: 1 }, neutral).reachable, false)
})

test('shared controller matches the sample path and global stop invalidates a stale execution', () => {
  const arm = new SimulationController()
  const belt = new ConveyorController()
  const solution = solveIk({ target: [0, -141, 41] }, arm.getSnapshot().current)
  const old = arm.getSnapshot().current
  const speed = arm.getSnapshot().speed
  const preview = previewTrajectory(old, solution.angles, speed)
  assert.equal(arm.getSnapshot().current, old)
  assert.ok(preview.valid)
  startCartesian(arm, belt, { target: [0, -141, 41] }, old, speed)
  assert.equal(arm.getSnapshot().source, 'Simulator')
  const index = Math.floor(preview.path.length/2)
  arm.advance(preview.duration * index / (preview.path.length-1))
  nearlyEqual(forwardKinematics(arm.getSnapshot().current).tcp, preview.path[index])
  stopSimulation(arm, belt)
  assert.equal(arm.getSnapshot().running, false)
  assert.throws(() => startCartesian(arm, belt, { target: [0, -141, 41] }, old, speed), /state changed/)
})

test('a held virtual station object remains stationary through an approved Cartesian move', () => {
  const arm = new SimulationController()
  const belt = new ConveyorController()
  assert.deepEqual(stationPoint(belt.getSnapshot()), [0, -141, 41])
  belt.add('metal')
  belt.command({ type: 'start' })
  belt.advance(10)
  const held = heldStationTarget(belt.getSnapshot())
  assert.equal(held.kind, 'metal')
  assert.deepEqual(held.point, [0, -141, 41])
  startCartesian(arm, belt, { target: held.point }, arm.getSnapshot().current, arm.getSnapshot().speed, held.id)
  assert.equal(belt.acknowledge(), false)
  assert.equal(belt.setPlacement(53, 150), false)
  assert.equal(belt.remove(held.id), false)
  arm.advance(30)
  assert.deepEqual(heldStationTarget(belt.getSnapshot()), held)
  assert.equal(belt.acknowledge(), true)
})

test('four virtual references recover an independent plane center and reject uncalibrated input', () => {
  const profile = calibrateVirtual(defaultVirtualSetup)
  const mapped = mapVirtual(profile, { source: 'synthetic', resolution: [960, 640], pixel: [480, 320] })
  nearlyEqual(mapped.point, [0, -141, 33])
  assert.equal(mapped.depth, null)
  assert.ok(profile.rmsMm < 1e-8 && profile.check.length === 3)
  assert.throws(() => mapVirtual(profile, { source: 'camera', resolution: [960, 640], pixel: [480, 320] }), /synthetic/)
  assert.throws(() => mapVirtual(profile, { source: 'synthetic', resolution: [480, 320], pixel: [480, 320] }), /resolution/)
  assert.throws(() => mapVirtual(profile, { source: 'synthetic', resolution: [960, 640], pixel: [0, 0] }), /outside/)
  const degenerate = [1, 2, 3, 4].map((u) => ({ id: String(u), pixel: [u, 0], world: [u, 0, 33] }))
  assert.throws(() => fitHomography(degenerate, [960, 640], 141), /degenerate/)
})

test('Cartesian AI motion requires one-use confirmation, and camera queries cannot authorize motion', async () => {
  const arm = new SimulationController()
  const belt = new ConveyorController()
  const task = new TaskExecutor(arm, () => 0)
  const dispatcher = new CommandDispatcher(arm, belt, task, { list: async () => [], get: async () => undefined, history: async () => '' })
  dispatcher.watchGlobalStop()
  const proposal = interpretDeterministic('Move the simulated gripper to X 0, Y −141, Z 41.', [])
  assert.equal(proposal.actions[0].type, 'MOVE_CARTESIAN')
  const token = dispatcher.propose(proposal, [])
  await assert.rejects(dispatcher.execute(token), /confirmation/)
  assert.equal(arm.getSnapshot().running, false)
  const result = dispatcher.execute(token, true)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(arm.getSnapshot().source, 'AI')
  dispatcher.globalStop()
  await result
  assert.equal(arm.getSnapshot().running, false)
  await assert.rejects(dispatcher.execute(token, true), /unused proposal/)
  assert.throws(() => validateActions([{ type: 'MOVE_CARTESIAN', parameters: { x: 0, y: -141, z: 41 } },
    { type: 'GET_VISION_OBSERVATIONS', parameters: {} }]), /Camera queries/)
  assert.equal(interpretDeterministic('Pick the bottle detected by my webcam', []).actions[0].type, 'UNSUPPORTED_COMMAND')
})
