import { Canvas } from '@react-three/fiber'
import { Component, Suspense, useCallback, useState, type ReactNode } from 'react'
import { useRobotController } from '../../robotics/RobotProvider'
import { defaultPlatform, type PlatformSettings } from '../../robotics/workspace'
import type { Vector } from '../../robotics/types'
import type { ConveyorController } from '../../robotics/conveyor/controller'
import { ConveyorModel } from '../conveyor/ConveyorModel'
import { AutomationScene } from '../autonomous/AutomationScene'
import type { AutonomousController } from '../../robotics/autonomous/controller'
import { ArmPreview } from '../ArmPreview'
import { RobotScene, type CameraRequest, type CameraView, type CartesianDrawing } from './RobotScene'

const views: CameraView[] = ['Front', 'Side', 'Top']
let webglAvailable: boolean | undefined

function supportsWebGL() {
  if (webglAvailable !== undefined) return webglAvailable
  const canvas = document.createElement('canvas')
  try {
    const gl = canvas.getContext('webgl2')
    webglAvailable = Boolean(gl)
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
  } catch {
    webglAvailable = false
  }
  return webglAvailable
}

function ViewportFallback() {
  return <div className="viewport-fallback"><p role="status">3D view unavailable. Showing a static schematic.</p><ArmPreview /></div>
}

class ViewportBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    return this.state.failed ? <ViewportFallback /> : this.props.children
  }
}

export interface ViewportProps { preview?: boolean; manual?: boolean; theme: 'dark' | 'light'; platform?: PlatformSettings; previewTcp?: Vector; conveyor?: ConveyorController; cartesian?: CartesianDrawing; autonomous?: AutonomousController }

export default function SimulatorViewport({ preview = false, manual = false, theme, platform = defaultPlatform, previewTcp, conveyor, cartesian, autonomous }: ViewportProps) {
  const controller = useRobotController()
  const [available, setAvailable] = useState(supportsWebGL)
  const [grid, setGrid] = useState(true)
  const [axes, setAxes] = useState(!preview)
  const [labels, setLabels] = useState(!preview)
  const [tcp, setTcp] = useState(false)
  const [workspace, setWorkspace] = useState(false)
  const [showPlatform, setShowPlatform] = useState(false)
  const [placeTarget, setPlaceTarget] = useState(false)
  const [regions, setRegions] = useState(!!autonomous)
  const [view, setView] = useState<CameraRequest>({ view: 'Perspective', revision: 0 })
  const onContextLost = useCallback(() => setAvailable(false), [])

  function selectView(next: CameraView) {
    setView((previous) => ({ view: next, revision: previous.revision + 1 }))
  }

  if (!available) return <ViewportFallback />

  return (
    <ViewportBoundary>
      <div className="viewport-content">
        {!preview && <div className="viewport-toolbar" aria-label="Camera and display options">
          <div className="view-buttons" aria-label="Camera views">
            {views.map((name) => <button type="button" key={name} onClick={() => selectView(name)}>{name}</button>)}
            <button type="button" onClick={() => selectView('Perspective')}>Reset camera</button>
          </div>
          <div className="view-toggles">
            <label><input type="checkbox" checked={grid} onChange={(event) => setGrid(event.target.checked)} /> Grid</label>
            <label><input type="checkbox" checked={axes} onChange={(event) => setAxes(event.target.checked)} /> Axes</label>
            <label><input type="checkbox" checked={labels} onChange={(event) => setLabels(event.target.checked)} /> Joint labels</label>
            <label><input type="checkbox" checked={tcp || !!cartesian?.target} disabled={!!cartesian?.target} onChange={(event) => setTcp(event.target.checked)} /> TCP marker</label>
            {!manual && <label><input type="checkbox" checked={workspace} onChange={(event) => setWorkspace(event.target.checked)} /> Reachable workspace</label>}
            {!manual && !conveyor && <label><input type="checkbox" checked={showPlatform} onChange={(event) => setShowPlatform(event.target.checked)} /> Reference platform</label>}
            {cartesian?.select && <label><input type="checkbox" checked={placeTarget} onChange={(event) => setPlaceTarget(event.target.checked)} /> Place target X/Y on platform</label>}
            {conveyor && <label><input type="checkbox" checked={regions} onChange={(event) => setRegions(event.target.checked)} /> Sensor regions</label>}
          </div>
        </div>}
        <div className={`simulator-canvas${preview ? ' simulator-preview' : ''}`} role="region" aria-label="Interactive robotic arm viewport">
          <Canvas shadows frameloop="demand" dpr={[1, preview ? 1.25 : 1.5]} camera={{ fov: 38, near: 0.002, far: 5 }}
            fallback={<ViewportFallback />}>
            <Suspense fallback={null}>
              <RobotScene controller={controller} cameraRequest={view} light={theme === 'light'}
                grid={grid} axes={axes} labels={labels} tcp={tcp || !!cartesian?.target} workspace={workspace}
                platform={(showPlatform || placeTarget) && !conveyor ? platform : undefined} previewTcp={previewTcp}
                cartesian={cartesian && { ...cartesian, select: placeTarget ? cartesian.select : undefined }}
                conveyorScene={!!conveyor} extra={<>{conveyor && <ConveyorModel controller={conveyor} regions={regions} />}
                  {autonomous && <AutomationScene controller={autonomous} />}</>}
                onContextLost={onContextLost} />
            </Suspense>
          </Canvas>
        </div>
        {!preview && <p className="viewport-help">Drag to orbit, scroll or pinch to zoom, and right-drag or use two fingers to pan.</p>}
      </div>
    </ViewportBoundary>
  )
}
