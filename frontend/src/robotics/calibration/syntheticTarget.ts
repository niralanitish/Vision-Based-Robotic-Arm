import type { Vector } from '../types.ts'

interface SyntheticTarget { point: Vector; distance: number; height: number; profileId: string }
let selected: SyntheticTarget | undefined
const listeners = new Set<() => void>()

export const pendingSynthetic = () => selected
export const subscribeSynthetic = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export function stageSynthetic(target?: SyntheticTarget) {
  selected = target
  listeners.forEach((listener) => listener())
}
