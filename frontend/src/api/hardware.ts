import { apiUrl } from './health'
import { jointIds, type JointId } from '../robotics/types'

export const hardwareJoints = jointIds
export type HardwareJoint = JointId
type JointValues = Record<HardwareJoint, number>
export type HardwareCommand = 'ARM_OUTPUTS' | 'DISARM_OUTPUTS' | 'MOVE_JOINT' | 'MOVE_POSE' | 'SET_SPEED' | 'HOME' |
  'OPEN_GRIPPER' | 'CLOSE_GRIPPER' | 'CONVEYOR_START' | 'CONVEYOR_STOP' | 'CONVEYOR_SET_SPEED' | 'GET_SENSOR_STATUS' | 'GET_STATUS'
export interface HardwareState {
  simulation: 'independent'; mode: 'emulator' | null; physical: 'disabled'; protocol: number; calibration: 'unverified'
  connection: 'disconnected' | 'connecting' | 'connected' | 'fault'; fault: string | null
  telemetry: null | {
    device: 'virtual_esp32'; firmware: string; armed: boolean; physical_outputs: false; calibration: string; feedback: null
    commanded: JointValues; estimated: JointValues; speed: number
    conveyor: { enabled: boolean; duty_pct: number; measured_mm_s: null }
    sensors: { source: 'emulator'; valid: boolean; distance_mm: number | null; present: boolean | null; inductive: boolean | null; observed_ms: number }
    motion: { id: string; status: string } | null; fault: string | null
  }
  logs: { at_ms: number; cmd: string; state: string; detail: string }[]
}
export interface AxisCalibration {
  physical_min: number | null; physical_max: number | null; direction: -1 | 1 | null
  zero_offset: number | null; pulse_min_us: number | null; pulse_max_us: number | null; verified_at: null
}
export interface Calibration {
  logical_limits: Record<HardwareJoint, [number, number]>
  draft: { version: 1; actuators: Record<HardwareJoint, AxisCalibration> }
  verification: 'unverified'
}

export type Fixture = 'empty' | 'object' | 'metal' | 'timeout'
export type Fault = 'disconnect' | 'timeout' | 'malformed' | 'fault'
const base = apiUrl + '/api/hardware'
export const ownerKey = 'robotics-emulator-operator'

export class HardwareApiError extends Error {
  status: number
  constructor(message: string, status: number) { super(message); this.status = status }
}

async function request<T>(path: string, signal?: AbortSignal, operation?: { body?: object; owner?: string; method?: 'POST' | 'PUT' }): Promise<T> {
  const response = await fetch(base + path, {
    cache: 'no-store', signal: signal ?? AbortSignal.timeout(3500),
    ...(operation && {
      method: operation.method ?? 'POST',
      headers: { 'X-Hardware-Action': 'console',
        ...(operation.body && { 'Content-Type': 'application/json' }),
        ...(operation.owner && { 'X-Hardware-Owner': operation.owner }),
      }, body: operation.body && JSON.stringify(operation.body),
    }),
  })
  if (response.status === 204) return undefined as T
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    const detail = typeof body?.detail === 'string' ? body.detail : body?.detail?.[0]?.msg
    throw new HardwareApiError(detail ?? 'Hardware request failed (' + response.status + ').', response.status)
  }
  return body as T
}

export const hardwareApi = {
  status: (signal?: AbortSignal) => request<HardwareState>('/status', signal),
  ports: () => request<{ ports: { device: string; description: string }[] }>('/ports'),
  calibration: () => request<Calibration>('/calibration'),
  save: (draft: Calibration['draft']) => request<Calibration>('/calibration', undefined, { body: draft, method: 'PUT' }),
  connect: (delay_ms: number) => request<{ owner: string; hardware: HardwareState }>('/connect', undefined, { body: { mode: 'emulator', delay_ms } }),
  renew: (owner: string) => request<void>('/renew', undefined, { owner }),
  disconnect: (owner: string) => request<HardwareState>('/disconnect', undefined, { owner }),
  stop: () => request<HardwareState>('/stop', undefined, {}),
  command: (owner: string, cmd: HardwareCommand, params: object = {}) =>
    request<{ id: string; status: string; detail: string; hardware: HardwareState }>('/commands', undefined, { owner, body: { cmd, params } }),
  fixture: (owner: string, scenario: Fixture) => request<HardwareState>('/emulator/fixture', undefined, { owner, body: { scenario } }),
  fault: (owner: string, kind: Fault) => request<void>('/emulator/fault', undefined, { owner, body: { kind } }),
}
