import { Html } from '@react-three/drei'
import { useSyncExternalStore } from 'react'
import type { AutonomousController } from '../../robotics/autonomous/controller'
import { heldCenter, nameOf } from '../../robotics/autonomous/planning'
import { objectCatalog, type ObjectKind } from '../../robotics/conveyor/config'
import { toScene } from '../../robotics/coordinates'
import type { Vector } from '../../robotics/types'

function VirtualObject({ kind, center }: { kind: ObjectKind; center: Vector }) {
  const { dimensions: [x, y, z], color, shape } = objectCatalog[kind]
  return <mesh castShadow position={toScene(center)}>
    {shape === 'box' ? <boxGeometry args={[x/1000,z/1000,y/1000]} />
      : <cylinderGeometry args={[x/(shape === 'bottle' ? 2600 : 2000), x/2000, z/1000, 16]} />}
    <meshStandardMaterial color={color} />
  </mesh>
}

export function AutomationScene({ controller }: { controller: AutonomousController }) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot)
  const arm = useSyncExternalStore(controller.robot.subscribe, controller.robot.getSnapshot)
  return <>
    {state.boxes.map((box) => {
      const [x,y,z] = box.position, [width,length,thickness] = box.dimensions
      return <group key={box.id}>
        <mesh position={toScene([x,y,z-thickness/2])} castShadow receiveShadow>
          <boxGeometry args={[width/1000,thickness/1000,length/1000]} />
          <meshStandardMaterial color={box.id === 'Reject' ? '#c05f4e' : '#317a81'} />
        </mesh>
        <Html center position={toScene([x,y,z+23])} style={{ pointerEvents: 'none' }}><span className="joint-tag">{nameOf(box.id)}</span></Html>
      </group>
    })}
    {state.placements.map(({ item, center }) => <VirtualObject key={item.id} kind={item.kind} center={center} />)}
    {state.held && <VirtualObject kind={state.held.item.kind} center={heldCenter(state.held, arm.current, controller.robot.config)} />}
  </>
}
