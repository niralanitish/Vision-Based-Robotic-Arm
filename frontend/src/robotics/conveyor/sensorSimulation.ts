import { conveyorConfig as config, objectCatalog } from './config.ts'
import type { ConveyorObject } from './types.ts'

export type Sensor = 'ultrasonic' | 'inductive'

export function detectionWindow(object: ConveyorObject, sensor: Sensor) {
  const { along, footprint, mount, range } = config[sensor]
  const [length, , height] = objectCatalog[object.kind].dimensions
  const half = (length + footprint) / 2
  const gap = mount - height
  return { enter: along - half, exit: along + half, gap, eligible: gap >= 0 && gap <= range }
}

export function nearestReading(objects: readonly ConveyorObject[], sensor: Sensor) {
  let objectId: string | null = null
  let distance: number | null = null
  for (const object of objects) {
    if (object.phase === 'Queued' || object.phase === 'Exited conveyor' || object.phase === 'Removed') continue
    if (sensor === 'inductive' && objectCatalog[object.kind].material !== 'metal') continue
    const { enter, exit, gap, eligible } = detectionWindow(object, sensor)
    if (eligible && object.along >= enter - 1e-8 && object.along < exit - 1e-8 && (distance === null || gap < distance)) {
      objectId = object.id
      distance = gap
    }
  }
  return { objectId, distance }
}
