import { Html } from '@react-three/drei'
import { useMemo } from 'react'
import { toScene, toRobotics, mmToMeters } from '../../robotics/coordinates'
import type { Vector } from '../../robotics/types'
import { getWorkspace, pickTarget, type PlatformSettings } from '../../robotics/workspace'

export function CoordinateAxes() {
  return <>
    <axesHelper args={[.073]} rotation={[-Math.PI / 2, 0, 0]} />
    {(['X', 'Y', 'Z'] as const).map((axis, index) =>
      <Html key={axis} position={toScene([index === 0 ? 79 : 0, index === 1 ? 79 : 0, index === 2 ? 79 : 0])}
        center style={{ pointerEvents: 'none' }}><span className="joint-tag">{axis}</span></Html>)}
  </>
}

export function WorkspaceCloud({ light }: { light: boolean }) {
  const points = useMemo(() => Float32Array.from(getWorkspace().samples.flatMap(({ tcp }) => toScene(tcp))), [])
  return <points>
    <bufferGeometry><bufferAttribute attach="attributes-position" args={[points, 3]} /></bufferGeometry>
    <pointsMaterial color={light ? '#006eab' : '#63bfff'} size={1.6} sizeAttenuation={false} transparent opacity={.42} depthWrite={false} />
  </points>
}

export function ReferencePlatform({ settings: p, onSelect }: { settings: PlatformSettings; onSelect?: (point: Vector) => void }) {
  const thickness = 4
  return <>
    <mesh position={toScene([0, -p.distance, p.height - thickness / 2])} receiveShadow onClick={onSelect && ((event) => {
      if (event.delta > 4) return
      event.stopPropagation()
      onSelect(toRobotics(event.point.clone().multiplyScalar(1 / mmToMeters)))
    })}>
      <boxGeometry args={[p.width * mmToMeters, thickness * mmToMeters, p.length * mmToMeters]} />
      <meshStandardMaterial color="#50657b" />
    </mesh>
    <mesh position={toScene(pickTarget(p))} castShadow>
      <boxGeometry args={[p.objectWidth * mmToMeters, p.objectHeight * mmToMeters, p.objectLength * mmToMeters]} />
      <meshStandardMaterial color="#a96cde" transparent opacity={.66} />
    </mesh>
    <mesh position={toScene(pickTarget(p))} renderOrder={2}>
      <sphereGeometry args={[.003, 12, 8]} />
      <meshBasicMaterial color="#ffdc7c" depthTest={false} />
    </mesh>
    <Html position={toScene([0, -p.distance, p.height + p.objectHeight + 5])} center style={{ pointerEvents: 'none' }}>
      <span className="joint-tag">Grasp target</span>
    </Html>
  </>
}
