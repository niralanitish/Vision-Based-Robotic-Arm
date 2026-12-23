import { useState } from 'react'
import { CommandHistory, CustomPosePanel, ManualQuickControls, RobotStatus } from '../components/manual/ManualPanels'
import { ManualJointControls } from '../components/manual/ManualJointControls'
import { useJog } from '../components/manual/useJog'
import { Badge, Panel } from '../components/Panel'
import { SimulationViewport } from '../components/simulator/SimulationPreview'
import { EndEffectorInfo } from '../components/simulator/WorkspaceAnalysis'
import { useRobotController } from '../robotics/RobotProvider'
import { jointIds, type JointId } from '../robotics/types'
import { useSimulationStop } from '../robotics/conveyor/ConveyorProvider'

export function ManualControlPage({ theme, backend }: { theme: 'dark' | 'light'; backend: string }) {
  const controller = useRobotController()
  const jog = useJog()
  const stopAll = useSimulationStop()
  const [shortcuts, setShortcuts] = useState(false)
  const [selectedJoint, setSelectedJoint] = useState<JointId>('base')

  function stop() {
    stopAll('Manual')
    jog.release(null, 'Simulation stopped')
  }

  return <div className="manual-workspace" onKeyDownCapture={(event) => {
    if (event.key !== 'Escape' || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return
    event.preventDefault()
    stop()
  }}>
    <ManualQuickControls stop={stop} />
    <div className="simulator-layout">
      <div className="simulator-column">
        <Panel title="Arm workspace" icon="cube" extra={<Badge tone="accent">Simulation only</Badge>}>
          <SimulationViewport theme={theme} manual />
        </Panel>
        <RobotStatus backend={backend} />
        <EndEffectorInfo />
      </div>
      <div className="simulator-column">
        <ManualJointControls jog={jog} />
        <Panel title="Keyboard shortcuts" icon="manual">
          <div className="manual-panel">
            <label><input type="checkbox" checked={shortcuts} onChange={(event) => {
              setShortcuts(event.target.checked)
              if (!event.target.checked) jog.release(null, 'Keyboard jogging disabled')
            }} /> Enable keyboard jogging</label>
            <label>Jog joint <select value={selectedJoint} onChange={(event) => setSelectedJoint(event.target.value as JointId)}>
              {jointIds.map((id) => <option key={id} value={id}>{controller.config.joints[id].label}</option>)}
            </select></label>
            <p className="simulation-note">Focus the keyboard jog pad. Hold Left or Right to move the selected joint and release to hold. Escape stops motion anywhere in this workspace with focus.</p>
            <button type="button" className="jog-button" disabled={!shortcuts}
              onKeyDown={(event) => {
                if (!shortcuts || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
                    !['ArrowLeft', 'ArrowRight'].includes(event.key)) return
                event.preventDefault()
                if (!event.repeat) jog.start(event.key, selectedJoint, event.key === 'ArrowLeft' ? -1 : 1)
              }}
              onKeyUp={(event) => {
                if (['ArrowLeft', 'ArrowRight'].includes(event.key)) jog.release(event.key, 'Jog key released')
              }}
              onBlur={() => { if (jog.active?.startsWith('Arrow')) jog.release(null, 'Keyboard focus lost') }}>Keyboard jog pad</button>
          </div>
        </Panel>
      </div>
    </div>
    <div className="manual-bottom">
      <CustomPosePanel />
      <CommandHistory />
    </div>
  </div>
}
