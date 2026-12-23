import { OrbitControls } from '@react-three/drei'
import { useThree } from '@react-three/fiber'
import { useEffect, useRef, type ComponentRef, type ReactNode } from 'react'
import { Vector3 } from 'three'
import type { SimulationController } from '../../robotics/simulationController'
import type { Vector } from '../../robotics/types'
import type { PlatformSettings } from '../../robotics/workspace'
import { toScene } from '../../robotics/coordinates'
import { Html, Line } from '@react-three/drei'
import { RobotArm } from './RobotArm'
import { CoordinateAxes, ReferencePlatform, WorkspaceCloud } from './WorkspaceScene'

export type CameraView = 'Perspective' | 'Front' | 'Side' | 'Top'
export interface CameraRequest { view: CameraView; revision: number }
export interface CartesianDrawing {
  target?: Vector
  predicted?: Vector
  approach?: Vector | null
  path?: readonly Vector[]
  select?: (point: Vector) => void
}

const views: Record<CameraView, Vector> = {
  Perspective: [.7, .31, 1],
  Front: [0, 0, 1],
  Side: [1, 0, 0],
  Top: [0, 1, .001],
}

interface SceneProps {
  controller: SimulationController
  cameraRequest: CameraRequest
  light: boolean
  grid: boolean
  axes: boolean
  labels: boolean
  tcp: boolean
  workspace: boolean
  platform?: PlatformSettings
  previewTcp?: Vector
  cartesian?: CartesianDrawing
  extra?: ReactNode
  conveyorScene?: boolean
  onContextLost: () => void
}

export function RobotScene({ controller, cameraRequest, light, grid, axes, labels, tcp, workspace, platform, previewTcp, cartesian, extra, conveyorScene, onContextLost }: SceneProps) {
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null)
  const { camera, gl, invalidate, size } = useThree()
  const centerHeight = controller.config.model.dimensions.exported_home_height_approx / 2000
  const [focusX, focusY, focusZ] = cartesian?.path && cartesian.predicted ? cartesian.predicted : [0, 0, 0]

  useEffect(() => {
    const target = new Vector3(0, conveyorScene ? .078 : centerHeight, conveyorScene ? .085 : 0)
    const focus = new Vector3(...toScene([focusX, focusY, focusZ]))
    const extent = focus.length()
    if (extent > 0) target.lerp(focus, .38)
    const distance = ((conveyorScene ? .56 : .36) + extent * .65) * Math.max(1, .67 * size.height / Math.max(size.width, 1))
    camera.position.copy(new Vector3(...views[cameraRequest.view]).normalize().multiplyScalar(distance).add(target))
    controls.current?.target.copy(target)
    controls.current?.update()
    invalidate()
  }, [camera, cameraRequest, centerHeight, conveyorScene, focusX, focusY, focusZ, invalidate, size.width, size.height])

  useEffect(() => {
    gl.domElement.addEventListener('webglcontextlost', onContextLost)
    return () => gl.domElement.removeEventListener('webglcontextlost', onContextLost)
  }, [gl, onContextLost])

  return (
    <>
      <color attach="background" args={[light ? '#e8f0f8' : '#111d2d']} />
      <hemisphereLight args={['#f5f8ff', '#526178', 1.65]} />
      <directionalLight position={[.18, .38, .23]} intensity={2.1} color="#fff4dc" castShadow
        shadow-mapSize={[1024, 1024]} shadow-camera-left={-.28} shadow-camera-right={.28}
        shadow-camera-bottom={-.28} shadow-camera-top={.28} shadow-camera-near={.01}
        shadow-camera-far={1.2} shadow-normalBias={.0005} />
      <directionalLight position={[-.22, .2, -.28]} intensity={1.15} color="#aad1ff" />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -.0002, 0]} receiveShadow>
        <planeGeometry args={[2, 2]} />
        <meshStandardMaterial color={light ? '#cedce9' : '#1c2b40'} roughness={0.9} />
      </mesh>
      {grid && <gridHelper args={[.64, 32, light ? '#718ca5' : '#6384a2', light ? '#a6bbce' : '#354b62']} />}
      {axes && <CoordinateAxes />}
      {workspace && <WorkspaceCloud light={light} />}
      {platform && <ReferencePlatform settings={platform} onSelect={cartesian?.select} />}
      {extra}
      {cartesian?.target && <CartesianMarker point={cartesian.target} colour="#ff915b" label="Target TCP" outline />}
      {cartesian?.predicted && <CartesianMarker point={cartesian.predicted} colour="#cc9eff" label="Solved TCP" offset={-.013} />}
      {cartesian?.path && cartesian.path.length > 1 && <Line points={cartesian.path.map(toScene)} color="#cc9eff" lineWidth={2} />}
      {cartesian?.target && cartesian.approach && cartesian.approach.every(Number.isFinite) && Math.hypot(...cartesian.approach) > 0 &&
        <arrowHelper args={[new Vector3(...toScene(cartesian.approach)).normalize(), new Vector3(...toScene(cartesian.target)), .035, '#ff915b', .008, .004]} />}
      {previewTcp && <group position={toScene(previewTcp)}>
        <mesh renderOrder={2}><sphereGeometry args={[.004, 12, 8]} /><meshBasicMaterial color="#ffbf63" depthTest={false} /></mesh>
        <Html position={[0, .012, 0]} center style={{ pointerEvents: 'none' }}><span className="joint-tag">Step target</span></Html>
      </group>}
      <RobotArm controller={controller} labels={labels} tcp={tcp} />
      <OrbitControls ref={controls} makeDefault enableDamping minDistance={.1} maxDistance={1.4} />
    </>
  )
}

function CartesianMarker({ point, colour, label, offset = .013, outline = false }: { point: Vector; colour: string; label: string; offset?: number; outline?: boolean }) {
  return <group position={toScene(point)}>
    <mesh renderOrder={3}><sphereGeometry args={[outline ? .005 : .0034, 12, 8]} /><meshBasicMaterial color={colour} depthTest={false} wireframe={outline} /></mesh>
    <Html position={[0, offset, 0]} center style={{ pointerEvents: 'none' }}><span className="joint-tag" style={{ borderColor: colour }}>{label}</span></Html>
  </group>
}
