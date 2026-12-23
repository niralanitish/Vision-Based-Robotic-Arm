import { calibrateVirtual, type VirtualProfile } from './virtualCalibration.ts'

export interface PhysicalProfile {
  version: 1; id: string; kind: 'physical-intrinsics'; source: 'uploaded-checkerboard'; reference: 'checkerboard'
  method: 'opencv-pinhole'; createdAt: string; valid: boolean; extrinsics: null
  camera: string; resolution: [number, number]; columns: number; rows: number; squareMm: number
  matrix: number[][]; distortion: number[]; rmsPx: number; viewErrorsPx: number[]
}

const virtualKey = 'robotic-arm-calibration-virtual-v1'
const physicalKey = 'robotic-arm-calibration-physical-v1'

export function validatePhysical(value: PhysicalProfile) {
  if (value?.version !== 1 || value.kind !== 'physical-intrinsics' || value.source !== 'uploaded-checkerboard' ||
      value.method !== 'opencv-pinhole' || value.reference !== 'checkerboard' || value.extrinsics !== null ||
      typeof value.valid !== 'boolean' || typeof value.id !== 'string' || typeof value.camera !== 'string' ||
      !Number.isFinite(Date.parse(value.createdAt)) || value.resolution?.length !== 2 ||
      !value.resolution.every((size) => Number.isInteger(size) && size >= 160 && size <= 6000) ||
      !Number.isInteger(value.columns) || value.columns < 3 || value.columns > 15 ||
      !Number.isInteger(value.rows) || value.rows < 3 || value.rows > 15 ||
      !Number.isFinite(value.squareMm) || value.squareMm < 1 || value.squareMm > 100 ||
      value.matrix?.length !== 3 || !value.matrix.every((row) => row.length === 3 && row.every(Number.isFinite)) ||
      value.matrix[0][0] <= 0 || value.matrix[1][1] <= 0 ||
      value.distortion?.length !== 5 || !value.distortion.every(Number.isFinite) ||
      !Number.isFinite(value.rmsPx) || value.rmsPx < 0 || value.viewErrorsPx?.length < 6 ||
      !value.viewErrorsPx?.every((error) => Number.isFinite(error) && error >= 0)) {
    throw Error('Invalid physical intrinsics profile.')
  }
  return value
}

export function loadVirtual() {
  const raw = localStorage.getItem(virtualKey)
  if (!raw) return null
  const saved: VirtualProfile = JSON.parse(raw)
  if (saved.version !== 1 || saved.kind !== 'virtual' || saved.source !== 'synthetic' ||
      typeof saved.id !== 'string' || !Number.isFinite(Date.parse(saved.createdAt))) throw Error('Invalid virtual profile.')
  return calibrateVirtual(saved.setup, saved.id, saved.createdAt)
}

export function loadPhysical() {
  const raw = localStorage.getItem(physicalKey)
  return raw ? validatePhysical(JSON.parse(raw)) : null
}

export function saveCalibration(profile: VirtualProfile | PhysicalProfile) {
  if (!profile.valid) throw Error('Only a valid calibration can be saved.')
  if (profile.kind === 'physical-intrinsics') validatePhysical(profile)
  localStorage.setItem(profile.kind === 'virtual' ? virtualKey : physicalKey, JSON.stringify(profile))
}

export function resetCalibration(type: 'virtual' | 'physical') {
  localStorage.removeItem(type === 'virtual' ? virtualKey : physicalKey)
}
