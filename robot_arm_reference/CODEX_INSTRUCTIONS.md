# Yellow robotic arm — Phase 3.1 reference package

This package supplies a genuine glTF 2.0 binary 3D model (`yellow_robotic_arm.glb`) with separately articulated, named joint nodes, not a flat image. It is a procedural approximation of the yellow educational robotic arm in the supplied reference. The original product photo takes priority over the AI-generated engineering view. All dimensions and motion axes are provisional; the engineering view's four-servo assembly list is inconsistent with the five-actuator prototype assumption.

## Files
- `yellow_robotic_arm.glb`: colored, hierarchical 3D geometry, meter units, Y-up. No animation clips; drive its joints using the existing controller.
- `robot_model.json`: exact exported transform/pivot definitions, units, coordinate mapping, and TCP reference.
- `build_model.py`: reproducible geometry source (Python, numpy, trimesh, shapely).
- `reference_product.webp`, `reference_engineering.webp`: visual references.
- `preview.png`: illustrative render of the exported geometry.

## Integration task for Codex
1. Inspect current Phase 3 simulator, robotics/config.ts, pose transforms, tests and shared controller. Preserve working UI and application behavior. Copy GLB into a public model-assets directory; use Drei `useGLTF` or Three.js GLTFLoader. Clone the scene per viewport with independent Object3D transforms while sharing the existing controller state. Cache geometry/materials; do not duplicate state or add a second simulation loop.
2. Use the supplied GLB as the primary editable visual reference. Compare against photos; improve mesh detail only as needed. Preserve the fixed pedestal, rotating base, open-frame yellow links, five blue servo housings, wrist plate and coupled gripper jaws. Avoid switching to a generic six-axis robot.
3. Resolve nodes by exact names in robot_model.json. Apply local joint rotations using quaternions around the specified local axis. Exported initial transforms already contain the angles listed in the metadata; either set absolute local joint rotation or apply a delta from the exported angle, NOT both. Keep translations unchanged unless deliberately revising the matching configuration. Gripper left/right nodes rotate in opposite directions under one actuator. The exported jaw opening is illustrative, not a calibrated limit.
4. Keep one authoritative configuration for dimensions, axes, offsets, home and provisional limits. Reconcile the existing simulator's dimensions and sign conventions with this model instead of silently overwriting them. If the model and existing controller differ, explain and test the mapping. Use glTF meters, robotics millimeters, and the right-handed conversion (X,Y,Z)=(x,-z,y) with a factor of 1000. Do not scale the model twice.
5. Compute forward kinematics from the exact same joint chain and local offsets used by rendering. TCP_Grasp_Reference is an approximate fixed grasp point, not verified contact. Compare analytical FK to rendered node world positions across several poses. Keep workspace sampling, platform placement and picking validation explicitly provisional and distinguish position reach from grasp feasibility.
6. Improve camera framing, origin at fixed base ground center, readable labels, accessible Home/Stop, TCP display, sampled workspace and adjustable conveyor reference platform as required by the existing Phase 3.1 prompt. Do not arbitrarily expand joint limits or change axes. Do not implement hardware, inverse kinematics, complete conveyor simulation or Phase 4 yet.
7. Run all existing and new tests, verify both dashboard and simulator share the pose, check WebGL fallback, themes, and mobile layout. Report files changed, transform convention, model assumptions, test results and limitations. Stop at Phase 3.1.

## Joint hierarchy
```
RobotRoot (ground origin)
  FixedBase
  Joint_Base_Yaw (Y)
    Joint_Shoulder_Pitch (X)
      Joint_Elbow_Pitch (X)
        Joint_Wrist_Roll (local Y)
          Joint_Gripper_Left  (local Z, +a)
          Joint_Gripper_Right (local Z, -a)
          TCP_Grasp_Reference
```
The fixed pedestal must not rotate. Four spatial positioning/orientation axes and one coupled gripper actuator are assumed. Wrist roll and all physical dimensions must be measured once the kit arrives. The GLB contains no servo calibration, verified collision volumes, real payload behavior, or physical grasp guarantees. It is not suitable as manufacturing CAD or a printable mechanical replacement kit.
