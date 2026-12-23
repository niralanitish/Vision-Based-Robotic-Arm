import { apiUrl } from './health'

const base = apiUrl + '/api/vision'
export interface Roi { x: number; y: number; width: number; height: number }
export interface VisionOptions {
  confidence: number; iou: number; size: number; tracking: boolean; colour: boolean; history: boolean; roi: Roi | null
}
export interface CameraOptions extends VisionOptions { index: number }
export interface Detection {
  id: string; class_id: number; label: string; confidence: number; box: [number, number, number, number]
  width: number; height: number; center: [number, number]; normalized: [number, number]; colour: string | null; track_id: number | null
  workspace_mapping?: { calibration_id: string; point_mm: [number, number, number]; plane_z_mm: number; rms_mm: number; source: 'synthetic' | 'physical-calibrated' } | null
}
export interface VisionFrame {
  id: string; session_id: string; source: 'camera' | 'image' | 'video'; width: number; height: number
  captured_at: string; inferred_at: string; latency_ms: number; media_time_seconds?: number | null; detections: Detection[]; unique_tracks: number
}
export interface CameraState {
  state: 'stopped' | 'starting' | 'running' | 'error' | 'stopping'; detail: string | null; resolution: [number, number] | null
  index: number | null; roi: Roi | null; frame: VisionFrame | null; fresh: boolean; age_seconds: number | null
  capture_fps: number | null; inference_fps: number | null; average_latency_ms: number | null
}
export interface VisionStatus {
  camera: CameraState
  model: { model: string; ready: boolean; weights_present: boolean; device: string | null; detail: string | null; classes: string[] }
}
export interface VideoJob {
  id: string; state: 'queued' | 'processing' | 'completed' | 'failed' | 'cancelled'; progress: number
  frames: number; counts: Record<string, number>; detail: string | null; frame: VisionFrame | null
  roi: Roi | null; tracking: boolean
}
export interface HistoryItem {
  id: string; session_id: string; label: string; track_id: number | null; source: string; model: string
  confidence: number; colour: string | null; first_seen: string; last_seen: string
}
interface Observations { state: CameraState['state']; fresh: boolean; reason: string | null; frame: VisionFrame | null }

const action = { 'X-Vision-Action': 'console' }
async function request<T>(path: string, init?: RequestInit) {
  const response = await fetch(base + path, { cache: 'no-store', ...init })
  if (!response.ok) {
    const json = await response.json().catch(() => null)
    throw Error(typeof json?.detail === 'string' ? json.detail : 'Vision request failed (' + response.status + ').')
  }
  return await response.json() as T
}

export const vision = {
  status: (signal?: AbortSignal) => request<VisionStatus>('/status', { signal }),
  config: (signal?: AbortSignal) => request<{ defaults: CameraOptions; image_mb: number; video_mb: number; video_seconds: number }>('/config', { signal }),
  start: (options: CameraOptions) => request<CameraState>('/camera/start', { method: 'POST', headers: { ...action, 'Content-Type': 'application/json' }, body: JSON.stringify(options) }),
  stop: () => request<CameraState>('/camera/stop', { method: 'POST', headers: action }),
  image: (file: File, options: VisionOptions) => request<VisionFrame>('/detect-image', { method: 'POST', headers: { ...action, 'X-Vision-Options': JSON.stringify(options) }, body: file }),
  video: (file: File, options: VisionOptions) => request<{ id: string }>('/analyze-video', { method: 'POST', headers: { ...action, 'X-Vision-Options': JSON.stringify(options) }, body: file }),
  job: (signal?: AbortSignal) => request<VideoJob | null>('/video', { signal }),
  cancel: (id: string) => request('/video/' + id + '/cancel', { method: 'POST', headers: action }),
  history: (signal?: AbortSignal) => request<HistoryItem[]>('/history', { signal }),
  frame: (source: 'camera' | 'video', id: string) => base + '/' + source + '/frames/' + id,
}

export async function readVision(statusOnly: boolean, query?: string) {
  try {
    const live = await request<Observations>('/detections', { signal: AbortSignal.timeout(3000) })
    if (statusOnly) return 'Backend-host camera: ' + live.state + (live.fresh ? ' with a fresh observation.' : '. ' + (live.reason ?? ''))
    if (!live.fresh || !live.frame) return live.reason ?? 'No fresh physical camera frame is available.'
    const label = query?.trim().toLowerCase()
    const matches = live.frame.detections.filter((item) => !label || item.label.toLowerCase() === label)
    if (!matches.length) return label ? 'No ' + label + ' detected in the latest physical camera frame.' : 'No objects detected in the latest physical camera frame.'
    const details = matches.slice(0, 10).map((item) => item.label + ' at (' + item.center.map(Math.round).join(', ') +
      ') px, ' + Math.round(item.confidence * 100) + '% confidence' + (item.colour ? ', estimated ' + item.colour : ''))
    return 'Physical camera · ' + matches.length + (label ? ' matching ' + label : ' objects') + ' · image space: ' + details.join(' | ')
  } catch {
    return 'Physical camera observations are unavailable while the vision backend cannot be reached.'
  }
}
