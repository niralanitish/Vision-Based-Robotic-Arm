import { useSyncExternalStore } from 'react'
import { useRobot } from '../../robotics/RobotProvider'
import { getLatestIk, pointText, subscribeToIk } from '../../robotics/cartesian'
import { forwardKinematics } from '../../robotics/kinematics'
import { loadPhysical, loadVirtual } from '../../robotics/calibration/profiles'
import { useConveyor } from '../../robotics/conveyor/ConveyorProvider'
import { Badge, Panel } from '../Panel'

export function CartesianSummary() {
  const { controller, state } = useRobot()
  const { state: conveyor } = useConveyor()
  const latest = useSyncExternalStore(subscribeToIk, getLatestIk)
  let virtualStatus = 'No saved profile'
  let physicalStatus = 'Robot extrinsics pending'
  try {
    const profile = loadVirtual()
    if (profile) virtualStatus = profile.valid && profile.setup.distance === conveyor.distance && profile.setup.height === conveyor.height
      ? 'Saved virtual profile valid' : 'Profile needs recalibration'
  } catch { virtualStatus = 'Saved profile invalid' }
  try {
    if (loadPhysical()?.valid) physicalStatus = 'Uploaded-image intrinsics saved · robot extrinsics pending'
  } catch { physicalStatus = 'Saved intrinsics invalid · robot extrinsics pending' }
  return <Panel title="Cartesian and Calibration" icon="cross" extra={<Badge tone="accent">Simulation only</Badge>}>
    <dl className="reading-list">
      <div><dt>Current TCP (mm)</dt><dd>{pointText(forwardKinematics(state.current, controller.config).tcp)}</dd></div>
      <div><dt>Latest IK</dt><dd>{latest ? latest.reachable ? 'Converged' : 'Unsolved' : 'No result this session'}</dd></div>
      <div><dt>Simulated position residual</dt><dd>{latest?.positionError == null ? '—' : latest.positionError.toFixed(3) + ' mm'}</dd></div>
      <div><dt>Virtual calibration</dt><dd>{virtualStatus}</dd></div>
      <div><dt>Physical calibration</dt><dd>{physicalStatus}</dd></div>
    </dl>
    <div className="panel-footer"><a href="#simulator">Cartesian Control</a><a href="#live-camera">Camera Calibration</a></div>
  </Panel>
}
