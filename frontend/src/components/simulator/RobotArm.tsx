import { Html, useGLTF } from '@react-three/drei'
import { createPortal, useThree } from '@react-three/fiber'
import { Fragment, useLayoutEffect, useMemo } from 'react'
import { Mesh } from 'three'
import { armJoints } from '../../robotics/config'
import { bindModelRig } from '../../robotics/modelRig'
import type { SimulationController } from '../../robotics/simulationController'

const modelUrl = import.meta.env.BASE_URL + 'models/yellow_robotic_arm.glb'

export function RobotArm({ controller, labels, tcp }: { controller: SimulationController; labels: boolean; tcp: boolean }) {
  const { scene } = useGLTF(modelUrl)
  const rig = useMemo(() => {
    const instance = scene.clone(true)
    instance.traverse((node) => {
      if (node instanceof Mesh) node.castShadow = true
    })
    return { instance, ...bindModelRig(instance, controller.config) }
  }, [scene, controller])
  const invalidate = useThree((state) => state.invalidate)

  useLayoutEffect(() => {
    function update() {
      rig.apply(controller.getSnapshot().current)
      invalidate()
    }
    update()
    return controller.subscribe(update)
  }, [controller, invalidate, rig])

  return (
    <>
      <primitive object={rig.instance} dispose={null} />
      {labels && armJoints.map((id, index) => <Fragment key={id}>{createPortal(
        <Html position={[index % 2 === 0 ? -.039 : .039, 0, .008]} center style={{ pointerEvents: 'none' }}>
          <span className="joint-tag">{controller.config.joints[id].label}</span>
        </Html>, rig.nodes[id],
      )}</Fragment>)}
      {labels && createPortal(<Html position={[.034, .014, 0]} center style={{ pointerEvents: 'none' }}>
        <span className="joint-tag">Gripper</span>
      </Html>, rig.nodes.tcp)}
      {tcp && createPortal(
        <>
          <mesh><sphereGeometry args={[.003, 12, 8]} /><meshBasicMaterial color="#16e3b5" depthTest={false} /></mesh>
          <axesHelper args={[.018]} rotation={[-Math.PI / 2, 0, 0]} />
          <Html position={[0, .014, 0]} center style={{ pointerEvents: 'none' }}><span className="joint-tag">TCP</span></Html>
        </>, rig.nodes.tcp,
      )}
    </>
  )
}
