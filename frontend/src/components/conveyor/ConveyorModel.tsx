import { Html } from '@react-three/drei'
import { memo, useSyncExternalStore } from 'react'
import { toScene } from '../../robotics/coordinates'
import type { Vector } from '../../robotics/types'
import { conveyorConfig as config, objectCatalog } from '../../robotics/conveyor/config'
import { observe, type ConveyorController } from '../../robotics/conveyor/controller'
import type { ConveyorObject } from '../../robotics/conveyor/types'

function Box({ position, size, color }: { position: Vector; size: Vector; color: string }) {
  return <mesh position={toScene(position)} castShadow receiveShadow>
    <boxGeometry args={[size[0] / 1000, size[2] / 1000, size[1] / 1000]} />
    <meshStandardMaterial color={color} />
  </mesh>
}

const ConveyorFrame = memo(function ConveyorFrame({ height, regions }: { height: number; regions: boolean }) {
  return <>
    <Box position={[0, 0, height - 3]} size={[config.length, config.width, 5]} color="#394652" />
    <Box position={[0, 0, height - 10]} size={[config.length - 7, config.width - 4, 4]} color="#243644" />
    {[-1, 1].map((side) => <group key={side}>
      <Box position={[0, side * (config.width / 2 + 2), height - 5]} size={[config.length + 8, 4, 13]} color="#70899c" />
      {[-1, 1].map((end) => <group key={end}>
        <Box position={[end * 98, side * 22, (height - 10) / 2]} size={[9, 9, height - 10]} color="#668297" />
        <Box position={[end * 98, side * 22, 2]} size={[18, 14, 4]} color="#476275" />
      </group>)}
    </group>)}
    <Box position={[110, 34, height - 7]} size={[22, 16, 16]} color="#257786" />
    <Box position={[114, 30, height - 5]} size={[12, 8, 13]} color="#a7b2bf" />
    {([-1, 1] as const).map((side) => <group key={side} position={toScene([side * 117, 0, height - 5])} rotation={[Math.PI / 2, 0, 0]}>
      <mesh castShadow><cylinderGeometry args={[.004, .004, .053, 16]} /><meshStandardMaterial color="#a2afbb" /></mesh>
    </group>)}
    {(['ultrasonic', 'inductive'] as const).map((sensor) => {
      const { along, footprint, mount, range } = config[sensor]
      const x = (along - config.station) * config.direction
      const tint = sensor === 'ultrasonic' ? '#48c8ff' : '#fdad52'
      return <group key={sensor}>
        <Box position={[x, 26, height + mount / 2]} size={[4, 4, mount]} color="#829bad" />
        <Box position={[x, 13, height + mount]} size={[5, 28, 3]} color="#829bad" />
        <Box position={[x, 0, height + mount + 2]} size={[sensor === 'ultrasonic' ? 13 : 7, 8, 4]} color={tint} />
        <Html position={toScene([x, 0, height + mount + 11])} center style={{ pointerEvents: 'none' }}>
          <span className="joint-tag">{sensor === 'ultrasonic' ? 'Ultrasonic' : 'Inductive'}</span>
        </Html>
        {regions && <mesh position={toScene([x, 0, height + mount - range / 2])}>
          <boxGeometry args={[footprint / 1000, range / 1000, .009]} />
          <meshBasicMaterial color={tint} transparent opacity={.22} depthWrite={false} />
        </mesh>}
      </group>
    })}
    <Box position={[0, 0, height + .12]} size={[1.6, config.width - 3, .24]} color="#f9cf58" />
    {[[-110, 'Entry'], [0, 'Picking station'], [110, 'Exit']].map(([x, label]) =>
      <Html key={label} position={toScene([Number(x), -34, height + 7])} center style={{ pointerEvents: 'none' }}>
        <span className="joint-tag">{label}</span>
      </Html>)}
  </>
})

function ObjectMesh({ object, height }: { object: ConveyorObject; height: number }) {
  const { dimensions: [x, y, z], color, shape, material } = objectCatalog[object.kind]
  const center = observe(object, { distance: 0, height }).position
  return <group position={toScene(center)}>
    <mesh castShadow position={[0, shape === 'bottle' ? -.0015 : 0, 0]}>
      {shape === 'box' ? <boxGeometry args={[x / 1000, z / 1000, y / 1000]} />
        : <cylinderGeometry args={[x / 2000 * (shape === 'bottle' ? .72 : 1), x / 2000, (z - (shape === 'bottle' ? 3 : 0)) / 1000, 16]} />}
      <meshStandardMaterial color={color} metalness={material === 'metal' ? .35 : .05} roughness={.45} />
    </mesh>
    {shape === 'bottle' && <mesh position={[0, (z - 3) / 2000, 0]}>
      <cylinderGeometry args={[.0035, .0035, .003, 12]} /><meshStandardMaterial color="#244858" />
    </mesh>}
    {object.phase === 'Ready for picking' && <Html center position={[0, z / 2000 + .012, 0]} style={{ pointerEvents: 'none' }}>
      <span className="joint-tag">{object.id} ready</span>
    </Html>}
  </group>
}

export function ConveyorModel({ controller, regions }: { controller: ConveyorController; regions: boolean }) {
  const s = useSyncExternalStore(controller.subscribe, controller.getSnapshot)
  const pitch = 12
  return <group position={toScene([0, -s.distance, 0])}>
    <ConveyorFrame height={s.height} regions={regions} />
    {Array.from({ length: config.length / pitch }, (_, index) => {
      const x = ((index * pitch + s.travel) % config.length - config.station) * config.direction
      return <mesh key={index} position={toScene([x, 0, s.height + .1])}>
        <boxGeometry args={[.00065, .0002, .049]} /><meshStandardMaterial color="#64717a" />
      </mesh>
    })}
    {s.objects.filter((o) => !['Queued', 'Removed', 'Exited conveyor'].includes(o.phase))
      .map((item) => <ObjectMesh key={item.id} object={item} height={s.height} />)}
  </group>
}
