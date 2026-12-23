import commandSchema from '../../../../robot_arm_reference/command_schema.json' with { type: 'json' }

export const conveyorConfig = {
  length: 240, width: 54, height: 33, distance: 141, direction: 1,
  speed: commandSchema.conveyorSpeed,
  entry: 0, station: 120, approach: 25, spacing: 9, capacity: 8,
  placement: { minHeight: 20, maxHeight: 100, minDistance: 85, maxDistance: 220 },
  ultrasonic: { along: 50, footprint: 12, mount: 58, range: 58 },
  inductive: { along: 83, footprint: 5, mount: 28, range: 18 },
} as const

// X length, Y width, Z height, all in millimeters.
export const objectCatalog = {
  can: { name: 'Metal can', material: 'metal', color: '#b9c9d8', shape: 'cylinder', dimensions: [17, 17, 24] },
  metal: { name: 'Metal block', material: 'metal', color: '#8daaca', shape: 'box', dimensions: [19, 18, 16] },
  bottle: { name: 'Plastic bottle', material: 'plastic', color: '#45a6ef', shape: 'bottle', dimensions: [14, 14, 26] },
  plastic: { name: 'Plastic block', material: 'plastic', color: '#f1a34b', shape: 'box', dimensions: [20, 16, 13] },
  paper: { name: 'Paper box', material: 'paper', color: '#dfc58e', shape: 'box', dimensions: [22, 19, 18] },
  wood: { name: 'Wooden block', material: 'wood', color: '#b98859', shape: 'box', dimensions: [21, 19, 12] },
} as const
export type ObjectKind = keyof typeof objectCatalog
