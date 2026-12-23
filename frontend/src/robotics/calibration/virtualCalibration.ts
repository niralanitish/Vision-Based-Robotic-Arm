import { Vector3 } from 'three'
import { conveyorConfig } from '../conveyor/config.ts'
import { solveLinear } from '../linearSystem.ts'
import type { Vector } from '../types.ts'

export type Pixel = readonly [number, number]
type Matrix = readonly number[]
export interface Reference { id: string; pixel: Pixel; world: Vector }
export interface VirtualSetup { distance: number; height: number; resolution: Pixel; fit: string[] }
export interface VirtualProfile {
  version: 1; id: string; kind: 'virtual'; source: 'synthetic'; reference: 'robot-base'
  createdAt: string; method: 'planar-homography'; valid: boolean
  setup: VirtualSetup; matrix: Matrix; intrinsics: Matrix; eye: Vector; lookAt: Vector
  fit: Reference[]; check: { point: Reference; residual: number }[]; rmsMm: number
}

const fractions = [[-.46, -.42], [.46, -.42], [.46, .42], [-.46, .42], [-.26, -.14], [.25, .14],
  [-.16, .16], [.17, -.20], [.01, .025]] as const
export const fitIds = ['R1', 'R2', 'R3', 'R4', 'R5', 'R6']
export const defaultVirtualSetup: VirtualSetup = {
  distance: conveyorConfig.distance, height: conveyorConfig.height, resolution: [960, 640], fit: fitIds.slice(0, 4),
}

function project(matrix: Matrix, [u, v]: Pixel): Pixel {
  const w = matrix[6] * u + matrix[7] * v + matrix[8]
  if (!Number.isFinite(w) || Math.abs(w) < 1e-9) throw Error('Pixel maps to the plane horizon.')
  return [(matrix[0] * u + matrix[1] * v + matrix[2]) / w, (matrix[3] * u + matrix[4] * v + matrix[5]) / w]
}

export function fitHomography(points: Reference[], [width, height]: Pixel, distance: number): Matrix {
  if (points.length < 4 || points.some(({ pixel, world }) => [...pixel, ...world].some((value) => !Number.isFinite(value)))) {
    throw Error('At least four finite, non-collinear planar point pairs are required.')
  }
  const origin = [width / 2, height / 2]
  const imageScale = Math.max(width, height)
  const worldScale = conveyorConfig.length
  const rows: number[][] = []
  const values: number[] = []
  for (const { pixel: [u, v], world: [x, y] } of points) {
    const a = (u - origin[0]) / imageScale
    const b = (v - origin[1]) / imageScale
    const c = x / worldScale
    const d = (y + distance) / worldScale
    rows.push([a, b, 1, 0, 0, 0, -a * c, -b * c], [0, 0, 0, a, b, 1, -a * d, -b * d])
    values.push(c, d)
  }
  const columns = Array.from({ length: 8 }, (_, i) => rows.map((row) => row[i]))
  const dot = (a: number[], b: number[]) => a.reduce((sum, value, i) => sum + value * b[i], 0)
  const coefficients = solveLinear(columns.map((col) => columns.map((other) => dot(col, other))),
    columns.map((col) => dot(col, values)))
  if (!coefficients) throw Error('Reference geometry is degenerate.')
  const [a, b, c, d, e, f, g, h] = coefficients
  if (Math.abs(a * (e - f * h) - b * (d - f * g) + c * (d * h - e * g)) < 1e-9) {
    throw Error('Reference geometry does not define an invertible transform.')
  }
  const scaleRow = (x: number, y: number, z: number) => [x / imageScale, y / imageScale,
    z - (x * origin[0] + y * origin[1]) / imageScale]
  return [...scaleRow(a * worldScale, b * worldScale, c * worldScale),
    ...scaleRow(d * worldScale - g * distance, e * worldScale - h * distance, f * worldScale - distance),
    ...scaleRow(g, h, 1)]
}

export function calibrateVirtual(setup: VirtualSetup, id: string = globalThis.crypto.randomUUID(), createdAt = new Date().toISOString()): VirtualProfile {
  const { distance, height, resolution, fit } = setup
  const [width, pixelsHigh] = resolution
  if (!Number.isInteger(width) || !Number.isInteger(pixelsHigh) || width < 320 || width > 1920 ||
      pixelsHigh < 240 || pixelsHigh > 1080 || !Number.isFinite(distance) || !Number.isFinite(height) ||
      distance < conveyorConfig.placement.minDistance || distance > conveyorConfig.placement.maxDistance ||
      height < conveyorConfig.placement.minHeight || height > conveyorConfig.placement.maxHeight ||
      !Array.isArray(fit) || new Set(fit).size !== fit.length || fit.some((key) => !fitIds.includes(key))) {
    throw Error('Invalid virtual calibration configuration.')
  }
  const eye: Vector = [70, -distance + 62, height + 290]
  const lookAt: Vector = [0, -distance, height]
  const forward = new Vector3(...lookAt).sub(new Vector3(...eye)).normalize()
  const right = forward.clone().cross(new Vector3(0, 0, 1)).normalize()
  const down = forward.clone().cross(right)
  const focal = Math.min(width, pixelsHigh) * 1.2
  const intrinsics = [focal, 0, width / 2, 0, focal, pixelsHigh / 2, 0, 0, 1]
  const points = fractions.map(([a, b], i): Reference => {
    const world: Vector = [a * conveyorConfig.length, -distance + b * conveyorConfig.width, height]
    const relative = new Vector3(...world).sub(new Vector3(...eye))
    const depth = forward.dot(relative)
    const pixel: Pixel = [width / 2 + focal * right.dot(relative) / depth, pixelsHigh / 2 + focal * down.dot(relative) / depth]
    return { id: 'R' + (i + 1), pixel, world }
  })
  const fitting = points.filter((point) => fit.includes(point.id))
  const matrix = fitHomography(fitting, resolution, distance)
  const check = points.slice(fitIds.length).map((point) => ({
    point, residual: Math.hypot(...project(matrix, point.pixel).map((axis, i) => axis - point.world[i])),
  }))
  const rmsMm = Math.hypot(...check.map(({ residual }) => residual)) / Math.sqrt(check.length)
  return { version: 1, id, kind: 'virtual', source: 'synthetic', reference: 'robot-base', createdAt,
    method: 'planar-homography', valid: rmsMm <= .05, setup, matrix, intrinsics, eye, lookAt, fit: fitting, check, rmsMm }
}

export function mapVirtual(profile: VirtualProfile, input: { source: string; resolution: Pixel; pixel: Pixel }) {
  if (profile.kind !== 'virtual' || !profile.valid || input.source !== 'synthetic') throw Error('This profile accepts synthetic images only.')
  const [width, height] = profile.setup.resolution
  const [u, v] = input.pixel
  if (width !== input.resolution[0] || height !== input.resolution[1]) throw Error('Image resolution does not match calibration.')
  if (![u, v].every(Number.isFinite) || u < 0 || u >= width || v < 0 || v >= height) throw Error('Pixel lies outside the image.')
  const [x, y] = project(profile.matrix, input.pixel)
  if (Math.abs(x) > conveyorConfig.length / 2 || Math.abs(y + profile.setup.distance) > conveyorConfig.width / 2) {
    throw Error('Pixel maps outside the calibrated virtual conveyor surface.')
  }
  return { point: [x, y, profile.setup.height] as Vector, profileId: profile.id,
    source: 'synthetic' as const, depth: null, errorMm: profile.rmsMm }
}
