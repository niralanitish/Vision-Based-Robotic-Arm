import { apiUrl } from './health'
import type { PhysicalProfile } from '../robotics/calibration/profiles'

export interface Checkerboard { columns: number; rows: number; square_mm: number }
export interface Sample { id: string; resolution: [number, number]; corners: number; coverage: number }

async function request<T>(path: string, body: BodyInit, headers: Record<string, string>, signal: AbortSignal) {
  const response = await fetch(apiUrl + '/api/calibration/' + path, {
    method: 'POST', headers: { 'X-Vision-Action': 'console', ...headers }, body, signal,
  })
  const value = await response.json()
  if (!response.ok) throw Error(typeof value.detail === 'string' ? value.detail : 'Calibration request failed.')
  return value as T
}

export const checkerboardSample = (file: File, pattern: Checkerboard, signal: AbortSignal) =>
  request<Sample>('checkerboard', file, { 'X-Vision-Options': JSON.stringify(pattern) }, signal)

export const physicalIntrinsics = (camera: string, pattern: Checkerboard, samples: string[], signal: AbortSignal) =>
  request<PhysicalProfile>('intrinsics', JSON.stringify({ camera, ...pattern, samples }), { 'Content-Type': 'application/json' }, signal)
