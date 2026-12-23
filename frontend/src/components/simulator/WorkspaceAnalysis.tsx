import { useMemo } from 'react'
import { useRobot } from '../../robotics/RobotProvider'
import { forwardKinematics } from '../../robotics/kinematics'
import { getWorkspace, pickTolerance, validatePick, type PlatformSettings } from '../../robotics/workspace'
import { Panel } from '../Panel'

const axisNames = ['X', 'Y', 'Z']
const mm = (value: number) => value.toFixed(1) + ' mm'
const vector = (values: readonly number[], digits = 2) => values.map((value) => value.toFixed(digits)).join(', ')

export function EndEffectorInfo() {
  const { state, controller } = useRobot()
  const { tcp, approach, orientation } = forwardKinematics(state.current, controller.config)
  return (
    <Panel title="End-effector information" icon="robot">
      <dl className="reading-list">
        {tcp.map((value, index) => <div key={axisNames[index]}><dt>TCP {axisNames[index]}</dt><dd data-tcp={axisNames[index]}>{mm(value)}</dd></div>)}
        <div><dt>Approach (X, Y, Z)</dt><dd>{vector(approach)}</dd></div>
        <div><dt>Orientation quaternion (X, Y, Z, W)</dt><dd>{vector(orientation, 3)}</dd></div>
      </dl>
    </Panel>
  )
}

const fields: { key: keyof PlatformSettings; label: string; min: number; max: number }[] = [
  { key: 'height', label: 'Platform height', min: 5, max: 180 },
  { key: 'distance', label: 'Center distance along −Y', min: 45, max: 215 },
  { key: 'width', label: 'Platform width', min: 20, max: 150 },
  { key: 'length', label: 'Platform length', min: 20, max: 150 },
  { key: 'objectWidth', label: 'Object width', min: 5, max: 80 },
  { key: 'objectLength', label: 'Object length', min: 5, max: 80 },
  { key: 'objectHeight', label: 'Object height', min: 5, max: 80 },
]

export function WorkspaceAnalysis({ platform, setPlatform }: {
  platform: PlatformSettings
  setPlatform: (platform: PlatformSettings) => void
}) {
  const workspace = useMemo(getWorkspace, [])
  const result = useMemo(() => validatePick(workspace.samples, platform), [platform, workspace])
  const { min, max, maxReach } = workspace

  return (
    <div className="analysis-grid">
      <Panel title="Workspace analysis" icon="chart">
        <dl className="reading-list">
          <div><dt>Sampled joint configurations</dt><dd>{workspace.samples.length.toLocaleString()}</dd></div>
          <div><dt>Maximum horizontal reach</dt><dd>{mm(maxReach)}</dd></div>
          {axisNames.map((axis, i) => <div key={axis}><dt>{axis === 'Z' ? 'Z (reachable height)' : axis + ' bounds'}</dt>
            <dd>{mm(min[i])} to {mm(max[i])}</dd></div>)}
        </dl>
        <p className="analysis-note">Sampled kinematics only. Workspace points can include physically obstructed poses.</p>
      </Panel>
      <Panel title="Reference platform settings" icon="conveyor">
        <div className="platform-settings">
          <p className="simulation-note">Dimensions in mm. Enable Reference platform above to see the picking surface.</p>
          {fields.map(({ key, label, min, max }) => (
            <label key={key} htmlFor={'platform-' + key}>
              <span>{label} <strong>{platform[key]} mm</strong></span>
              <input id={'platform-' + key} type="range" min={min} max={max} value={platform[key]}
                onChange={(event) => setPlatform({ ...platform, [key]: event.target.valueAsNumber })} />
            </label>
          ))}
        </div>
      </Panel>
      <Panel title="Picking position validation" icon="check">
        <div className="pick-summary">
          <strong role="status">{result.status}</strong>
          <p>Grasp target (X, Y, Z) {vector(result.target, 1)} mm</p>
          {result.closest && <p>Closest sampled TCP {vector(result.closest.tcp, 1)} mm · {mm(result.closestDistance)} away</p>}
          {result.candidate && <p>Pose meeting the approach and pivot clearance checks is {mm(result.candidateDistance)} from the target.</p>}
          {!result.fits && <p>The reference object footprint exceeds the platform. Increase the platform size or reduce the object size.</p>}
          {!result.candidate && result.suggested && <div>
            <p>Sampled placement {result.suggested.distance} mm from the base along −Y, {result.suggested.height} mm above the ground.</p>
            <div className="simulation-actions">
              <button type="button" onClick={() => {
                if (result.suggested) setPlatform({ ...platform, ...result.suggested })
              }}>Apply sampled placement</button>
            </div>
          </div>}
          <p className="analysis-note">Screened within {pickTolerance.distance} mm with downward approach and basic elbow/wrist clearance. Physical grasp feasibility requires hardware validation.</p>
        </div>
      </Panel>
    </div>
  )
}
