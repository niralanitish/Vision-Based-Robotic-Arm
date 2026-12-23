import { useState, useSyncExternalStore } from 'react'
import { Badge, Panel } from '../Panel'
import { JointControls } from '../simulator/JointControls'
import { SimulationViewport } from '../simulator/SimulationPreview'
import { EndEffectorInfo } from '../simulator/WorkspaceAnalysis'
import type { CartesianDrawing } from '../simulator/RobotScene'
import { useRobot } from '../../robotics/RobotProvider'
import { useConveyor } from '../../robotics/conveyor/ConveyorProvider'
import { useExecution } from '../../robotics/automation/AutomationProvider'
import { useCommandProgress, useCommands } from '../../robotics/commands/CommandProvider'
import { heldStationTarget, pointText, previewTrajectory, solveCartesian, startCartesian, stationPoint } from '../../robotics/cartesian'
import { armJoints } from '../../robotics/config'
import { maxCoordinate, type IkRequest, type IkResult } from '../../robotics/inverseKinematics'
import { forwardKinematics } from '../../robotics/kinematics'
import type { JointPositions, Vector } from '../../robotics/types'
import type { PlatformSettings } from '../../robotics/workspace'
import { pendingSynthetic, subscribeSynthetic } from '../../robotics/calibration/syntheticTarget'

const preferencesKey = 'robotic-arm-ik-preferences-v1'

function preferences() {
  try {
    const stored = JSON.parse(localStorage.getItem(preferencesKey) ?? 'null')
    if (stored?.version === 1 && Number.isFinite(stored.tolerance) && stored.tolerance >= .05 && stored.tolerance <= 5 &&
        Number.isInteger(stored.maxIterations) && stored.maxIterations >= 1 && stored.maxIterations <= 384) return stored as { tolerance: number; maxIterations: number }
  } catch { /* Defaults are available without browser storage. */ }
  return { tolerance: 1, maxIterations: 144 }
}

type Solved = { request: IkRequest; result: IkResult; start: JointPositions; speed: number; epoch: number; station?: string }
const displayPoint = ([x, y, z]: Vector): Vector => [Number(x.toFixed(2)), Number(y.toFixed(2)), Number(z.toFixed(2))]

export function CartesianWorkspace({ theme, platform }: { theme: 'dark' | 'light'; platform: PlatformSettings }) {
  const { controller, state } = useRobot()
  const { controller: belt, state: conveyor } = useConveyor()
  const { execution } = useExecution()
  const { engine } = useCommands()
  const { stopEpoch, status: commandStatus } = useCommandProgress()
  const tcp = forwardKinematics(state.current, controller.config).tcp
  const [settings, setSettings] = useState(preferences)
  const [target, setTarget] = useState<Vector | null>(null)
  const [wrist, setWrist] = useState('')
  const [approach, setApproach] = useState<Vector | null>(null)
  const [approachTolerance, setApproachTolerance] = useState(10)
  const [solved, setSolved] = useState<Solved>()
  const [showPath, setShowPath] = useState(false)
  const [station, setStation] = useState<string>()
  const [placement, setPlacement] = useState<{ height: number; distance: number }>()
  const [source, setSource] = useState('Numeric robot coordinates')
  const [message, setMessage] = useState('')
  const synthetic = useSyncExternalStore(subscribeSynthetic, pendingSynthetic)
  const currentStation = heldStationTarget(conveyor)
  const placementCurrent = !placement || (placement.height === conveyor.height && placement.distance === conveyor.distance)
  const positionBlocked = state.running || execution.status === 'Paused' || execution.status === 'Running' ||
    execution.recording !== 'off' || commandStatus === 'Running' || commandStatus === 'Accepted'
  const active = solved?.epoch === stopEpoch ? solved : undefined
  const current = active?.start === state.current && active?.speed === state.speed
  const trajectory = active?.result.angles && showPath
    ? previewTrajectory(active.start, active.result.angles, active.speed, controller.config) : undefined
  const drawing: CartesianDrawing = {
    target: target?.every((value) => Number.isFinite(value) && Math.abs(value) <= maxCoordinate) ? target : undefined,
    predicted: active?.result.tcp ?? undefined, approach,
    path: trajectory?.path,
    select: ([x, y]) => update([Math.round(x * 100) / 100, Math.round(y * 100) / 100, target?.[2] ?? platform.height], 'Reference platform X/Y'),
  }

  function invalidate() { setSolved(undefined); setShowPath(false); setMessage('') }
  function update(point: Vector | null, provenance = 'Numeric robot coordinates', held?: string, followsPlacement = false) {
    setTarget(point); setSource(provenance); setStation(held); invalidate()
    const { height, distance } = belt.getSnapshot()
    setPlacement(followsPlacement ? { height, distance } : undefined)
  }
  function solve() {
    if (!target || !placementCurrent) return
    const request = { target, ...settings, wrist: wrist.trim() ? Number(wrist) : undefined, approach: approach ?? undefined, approachTolerance }
    const { current: start, speed } = controller.getSnapshot()
    const result = solveCartesian(request, start, controller.config)
    setSolved({ request, result, start, speed, station, epoch: stopEpoch })
    setShowPath(false)
    setMessage(result.reason ?? 'Validated endpoint. Preview the trajectory before executing.')
    if (result.angles) try { localStorage.setItem(preferencesKey, JSON.stringify({ ...settings, version: 1 })) } catch { /* Session settings still apply. */ }
  }
  function execute() {
    if (!active || !trajectory?.valid || !current || positionBlocked || !placementCurrent) return
    try {
      startCartesian(controller, belt, active.request, active.start, active.speed, active.station)
      setMessage('Positioning approved. The simulation controller is executing the joint path.')
      setSolved(undefined)
      setShowPath(false)
    } catch (error) { setMessage((error as Error).message) }
  }
  function inputValue(value: number) { return Number.isFinite(value) ? value : '' }

  return <div className="cartesian-workspace">
    <div className="simulator-layout">
      <div className="simulator-column">
        <Panel title="Arm workspace" icon="cube" extra={<Badge tone="accent">Simulation only</Badge>}>
          <SimulationViewport theme={theme} platform={platform} cartesian={drawing} />
        </Panel>
        <EndEffectorInfo />
      </div>
      <Panel title="Cartesian Control" icon="cross" extra={<Badge tone="accent">Robot millimeters</Badge>}>
        <div className="teach-form">
          <p className="simulation-note">Current TCP ({pointText(tcp)}) mm. X and Y are horizontal, Z is height.</p>
          <div className="cartesian-inputs">
            {(['X', 'Y', 'Z'] as const).map((axis, i) => <label key={axis}>Target {axis} (mm)
              <input type="number" step="any" min={-maxCoordinate} max={maxCoordinate} value={inputValue(target?.[i] ?? NaN)}
                onChange={(event) => {
                  const values: [number, number, number] = target ? [...target] : tcp.map((v) => Math.round(v * 100) / 100) as [number, number, number]
                  values[i] = event.target.valueAsNumber
                  update(values)
                }} />
            </label>)}
          </div>
          {target && <p className="simulation-note">{source}</p>}
          <div className="simulation-actions">
            <button type="button" onClick={() => update(displayPoint(tcp))}>Use current TCP</button>
            <button type="button" onClick={() => update(stationPoint(conveyor), 'Virtual conveyor reference block center', undefined, true)}>Use station reference</button>
            <button type="button" disabled={!currentStation} onClick={() => {
              if (currentStation) update(currentStation.point, 'Held virtual object ' + currentStation.kind + ' · ' + currentStation.id, currentStation.id, true)
            }}>Use held virtual object</button>
            {synthetic && <button type="button" disabled={conveyor.distance !== synthetic.distance || conveyor.height !== synthetic.height}
              onClick={() => update(displayPoint(synthetic.point), 'Synthetic calibration · virtual conveyor surface', undefined, true)}>Use synthetic calibration target</button>}
          </div>
          <div className="cartesian-inputs">
            <label>Position tolerance (mm)<input type="number" step=".05" min=".05" max="5" value={inputValue(settings.tolerance)}
              onChange={(event) => { setSettings({ ...settings, tolerance: event.target.valueAsNumber }); invalidate() }} /></label>
            <label>Iteration limit<input type="number" min="1" max="384" value={inputValue(settings.maxIterations)}
              onChange={(event) => { setSettings({ ...settings, maxIterations: event.target.valueAsNumber }); invalidate() }} /></label>
            <label>Optional wrist roll (°)<input type="number" step="any" min={controller.config.joints.wrist.limits[0]} max={controller.config.joints.wrist.limits[1]}
              value={wrist} placeholder="Free" onChange={(event) => { setWrist(event.target.value); invalidate() }} /></label>
          </div>
          <label className="cartesian-check"><input type="checkbox" checked={!!approach} onChange={(event) => {
            setApproach(event.target.checked ? [0, 0, -1] : null); invalidate()
          }} /> Require approximate approach direction</label>
          {approach && <div className="cartesian-inputs">
            {(['X', 'Y', 'Z'] as const).map((axis, i) => <label key={axis}>Approach {axis}<input type="number" step="any" value={inputValue(approach[i])}
              onChange={(event) => {
                const next: [number, number, number] = [...approach]
                next[i] = event.target.valueAsNumber
                setApproach(next); invalidate()
              }} /></label>)}
            <label>Approach tolerance (°)<input type="number" min="1" max="90" value={inputValue(approachTolerance)}
              onChange={(event) => { setApproachTolerance(event.target.valueAsNumber); invalidate() }} /></label>
          </div>}
          <div className="simulation-actions">
            <button type="button" disabled={!target || !placementCurrent} onClick={solve}>Solve IK</button>
            <button type="button" disabled={!active?.result.reachable || !current || !placementCurrent} onClick={() => {
              setShowPath(true); setMessage('Trajectory preview generated. Review validation before executing.')
            }}>Preview Solution</button>
            <button type="button" disabled={!trajectory?.valid || !current || positionBlocked || !placementCurrent} onClick={execute}>Execute Movement</button>
            <button type="button" onClick={() => update(null)}>Clear Target</button>
            <button type="button" disabled={positionBlocked} onClick={() => { invalidate(); controller.home('Simulator') }}>Home</button>
            <button type="button" className="simulation-stop" onClick={() => { engine.globalStop(); invalidate(); setMessage('Global Simulation Stop applied.') }}>Global Simulation Stop</button>
          </div>
          <div role="status">{message && <p className="simulation-note">{message}</p>}
          {active && <dl className="reading-list">
            <div><dt>Solver</dt><dd>{active.result.converged ? 'Converged' : 'Unsolved'} · {active.result.iterations} iterations</dd></div>
            <div><dt>Reachability</dt><dd>{active.result.reachable ? 'Within position and orientation tolerances' : 'No validated endpoint'}</dd></div>
            <div><dt>Joint limits</dt><dd>{active.result.limitsValid ? 'Within configuration' : 'No valid candidate'}</dd></div>
            <div><dt>{active.result.reachable ? 'Predicted TCP' : 'Nearest candidate TCP'}</dt><dd>{active.result.tcp ? pointText(active.result.tcp) + ' mm' : '—'}</dd></div>
            <div><dt>Position residual</dt><dd>{active.result.positionError?.toFixed(3) ?? '—'} mm</dd></div>
            <div><dt>Approach error</dt><dd>{active.result.orientationError === null ? 'Unconstrained' : active.result.orientationError.toFixed(2) + '°'}</dd></div>
            {active.result.angles && <div><dt>Candidate angles</dt><dd>{armJoints.map((id) => id + ' ' + active.result.angles![id].toFixed(1) + '°').join(' · ')}</dd></div>}
          </dl>}
          {active && !current && <p>Arm pose or speed changed. Solve again before execution.</p>}
          {!placementCurrent && <p>Conveyor placement changed. Choose a new target or recalibrate the synthetic plane.</p>}
          {trajectory && <div className="cartesian-trajectory">
            <p>Estimated duration {trajectory.duration.toFixed(2)} s · {trajectory.path.length} TCP samples</p>
            <p>Trajectory validation {trajectory.valid ? 'passed the joint limits and sampled ground-plane check' : 'failed'}.{trajectory.clearanceWarning && ' A sampled point goes below the ground plane.'}</p>
            <details><summary>Initial and target joints</summary>
              {armJoints.map((id) => <p key={id}>{id} {trajectory.from[id].toFixed(2)}° → {trajectory.to[id].toFixed(2)}°</p>)}
            </details>
            <p className="simulation-note">Joint-space preview. Full link and obstacle collision checking is pending.</p>
          </div>}</div>
        </div>
      </Panel>
    </div>
    <JointControls />
  </div>
}
