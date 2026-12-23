import { getWorkspace, validatePick } from '../workspace.ts'
import { conveyorConfig as config, objectCatalog, type ObjectKind } from './config.ts'

export function evaluateConveyorStation(distance: number, height: number, reference: ObjectKind) {
  const [objectWidth, objectLength, objectHeight] = objectCatalog[reference].dimensions
  // The shared validator measures its width along X and its length along Y.
  return validatePick(getWorkspace().samples, {
    distance, height, width: config.length, length: config.width, objectWidth, objectLength, objectHeight,
  })
}
