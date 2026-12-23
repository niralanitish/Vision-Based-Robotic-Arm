import { useEffect, useRef, useState } from 'react'
import { type CameraOptions, type Roi, type VisionFrame, type VisionStatus, vision } from '../../api/vision'
import { Badge, Panel } from '../Panel'
import '../../vision.css'

export const time = (value?: string) => value ? new Date(value).toLocaleTimeString() : '—'
export const measure = (value: number | null | undefined, unit = '') => value == null ? '—' : value.toFixed(1) + unit

export function useVisionStatus(interval: number) {
  const [status, setStatus] = useState<VisionStatus>()
  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function tick() {
      try {
        const result = await vision.status(controller.signal)
        if (!controller.signal.aborted) setStatus(result)
      } catch {
        if (!controller.signal.aborted) setStatus(undefined)
      }
      if (!controller.signal.aborted) timer = setTimeout(tick, interval)
    }
    void tick()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [interval])
  return status
}

export function Preview({ url, frame, roi, boxes = true, centers = true, grid = false, download = false }: {
  url?: string; frame?: VisionFrame | null; roi?: Roi | null; boxes?: boolean; centers?: boolean; grid?: boolean; download?: boolean
}) {
  const image = useRef<HTMLImageElement>(null)
  const layer = useRef<SVGSVGElement>(null)
  const [loaded, setLoaded] = useState('')
  const objectUrl = useRef<string>(undefined)
  const [sample, setSample] = useState<{ frame: VisionFrame; url: string }>()
  const binary = !!frame && frame.source !== 'image'
  useEffect(() => {
    if (!url || !frame || !binary) return
    const controller = new AbortController()
    void (async () => {
      try {
        const response = await fetch(url, { signal: controller.signal, cache: 'no-store' })
        if (!response.ok) return
        const blob = await response.blob()
        if (controller.signal.aborted) return
        const next = URL.createObjectURL(blob)
        if (objectUrl.current) URL.revokeObjectURL(objectUrl.current)
        objectUrl.current = next
        setSample({ frame, url: next })
      } catch { /* The next bounded frame replaces a missed sample. */ }
    })()
    return () => controller.abort()
  }, [binary, frame?.id, url])
  useEffect(() => () => {
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current)
  }, [])
  const matchingSample = sample?.frame.session_id === frame?.session_id ? sample : undefined
  const displayed = binary ? matchingSample?.frame : frame
  const imageUrl = binary ? matchingSample?.url : url
  const width = displayed?.width ?? 0
  const height = displayed?.height ?? 0
  const labelSize = Math.max(12, width * .024)

  async function save() {
    if (!image.current || !layer.current || !loaded || loaded !== imageUrl) return
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) return
    context.drawImage(image.current, 0, 0, width, height)
    const svg = layer.current.cloneNode(true) as SVGSVGElement
    svg.setAttribute('width', String(width))
    svg.setAttribute('height', String(height))
    const overlay = new Image()
    const svgUrl = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }))
    try {
      overlay.src = svgUrl
      await overlay.decode()
      context.drawImage(overlay, 0, 0)
      canvas.toBlob((blob) => {
        if (!blob) return
        const link = document.createElement('a')
        link.href = URL.createObjectURL(blob)
        link.download = 'vision-annotated.png'
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 1000)
      }, 'image/png')
    } finally {
      URL.revokeObjectURL(svgUrl)
    }
  }

  if (!url) return <div className="vision-empty">No preview available</div>
  return <>
    <div className="vision-preview">
      {imageUrl && <img ref={image} src={imageUrl} alt="Physical vision input" onLoad={() => setLoaded(imageUrl)} />}
      {displayed && imageUrl && loaded === imageUrl && <svg ref={layer} xmlns="http://www.w3.org/2000/svg" viewBox={'0 0 ' + width + ' ' + height} aria-hidden="true">
        {grid && [.25, .5, .75].map((ratio) => <g key={ratio} stroke="#ffffff" opacity=".45" strokeWidth="1">
          <path d={`M ${ratio * width} 0 V ${height} M 0 ${ratio * height} H ${width}`} />
          <text x={ratio * width + 3} y={labelSize} fill="#fff" stroke="none" fontSize={labelSize * .8}>{Math.round(ratio * width)}</text>
          <text x="4" y={ratio * height - 3} fill="#fff" stroke="none" fontSize={labelSize * .8}>{Math.round(ratio * height)}</text>
        </g>)}
        {roi && <rect x={roi.x * width} y={roi.y * height} width={roi.width * width} height={roi.height * height} fill="none" stroke="#ffd34d" strokeWidth={width * .004} strokeDasharray="7 5" />}
        {displayed.detections.map((item) => <g key={item.id}>
          {boxes && <>
            <rect x={item.box[0]} y={item.box[1]} width={item.width} height={item.height} fill="none" stroke="#48edbe" strokeWidth={width * .004} />
            <text x={item.box[0] + 3} y={Math.max(labelSize, item.box[1] - 3)} fill="#9affda" stroke="#081713" strokeWidth="2" paintOrder="stroke" fontSize={labelSize} fontFamily="sans-serif">
              {item.label} {Math.round(item.confidence * 100)}%{item.track_id == null ? '' : ' #' + item.track_id}
            </text>
          </>}
          {centers && <circle cx={item.center[0]} cy={item.center[1]} r={width * .006} fill="#48edbe" stroke="#081713" />}
        </g>)}
      </svg>}
    </div>
    {download && <button className="button" type="button" disabled={!loaded || loaded !== imageUrl} onClick={() => void save()}>Download annotated image</button>}
  </>
}

export function VisionPerformance({ status, frame }: { status?: VisionStatus; frame?: VisionFrame | null }) {
  const camera = status?.camera
  const live = frame?.source === 'camera' && camera?.fresh
  return <Panel title="Performance" icon="chart">
    <dl className="reading-list">
      <div><dt>Capture FPS</dt><dd>{measure(live ? camera.capture_fps : null)}</dd></div>
      <div><dt>Inference FPS</dt><dd>{measure(live ? camera.inference_fps : null)}</dd></div>
      <div><dt>{live ? 'Average inference latency' : 'Frame inference latency'}</dt><dd>{measure(live ? camera.average_latency_ms : frame?.latency_ms, ' ms')}</dd></div>
      <div><dt>Live frame age</dt><dd>{measure(live ? camera.age_seconds : null, ' s')}</dd></div>
      <div><dt>Inference device</dt><dd>{status?.model.device ?? '—'}</dd></div>
      <div><dt>YOLO model</dt><dd>{status?.model.model ?? '—'}</dd></div>
      <div><dt>Objects in frame</dt><dd>{frame?.detections.length ?? '—'}</dd></div>
      <div><dt>Track IDs created this session</dt><dd>{frame?.unique_tracks ?? '—'}</dd></div>
    </dl>
  </Panel>
}

export function DetectionList({ frame }: { frame?: VisionFrame | null }) {
  return <Panel title="Object observations" icon="camera">
    <p className="simulation-note">{frame ? frame.width + ' × ' + frame.height + ' px · observed ' + time(frame.captured_at) + ' · inference ' + time(frame.inferred_at) : 'No current frame'}{frame?.media_time_seconds != null && ' · video offset ' + measure(frame.media_time_seconds, ' s')} · Image-space coordinates</p>
    {frame?.detections.length ? <div className="vision-table"><table>
      <thead><tr><th>Class</th><th>Confidence</th><th>Track</th><th>Estimated colour</th><th>Box (px)</th><th>Center (px)</th><th>Normalized X, Y</th></tr></thead>
      <tbody>{frame.detections.map((item) => <tr key={item.id}>
        <td>{item.label}</td><td>{measure(item.confidence * 100, '%')}</td><td>{item.track_id ?? '—'}</td><td>{item.colour ?? '—'}</td>
        <td>{item.box.map(Math.round).join(', ')}</td><td>{item.center.map(Math.round).join(', ')}</td><td>{item.normalized.map((x) => x.toFixed(3)).join(', ')}</td>
      </tr>)}</tbody>
    </table></div> : <p>{frame ? 'No detections matched the current settings.' : 'Start the camera or analyze a file to see detections.'}</p>}
  </Panel>
}

export function VisionSettings({ options, change }: { options: CameraOptions; change: (options: CameraOptions) => void }) {
  const initial = { x: .1, y: .1, width: .8, height: .8 }
  return <Panel title="Detection settings" icon="settings">
    <div className="vision-fields">
      <label>Confidence threshold <input type="number" min=".05" max=".95" step=".05" value={options.confidence} onChange={(event) => change({ ...options, confidence: event.target.valueAsNumber })} /></label>
      <label>IoU threshold <input type="number" min=".05" max=".95" step=".05" value={options.iou} onChange={(event) => change({ ...options, iou: event.target.valueAsNumber })} /></label>
      <label>Inference image size <input type="number" min="256" max="960" step="32" value={options.size} onChange={(event) => change({ ...options, size: event.target.valueAsNumber })} /></label>
      <label><input type="checkbox" checked={options.tracking} onChange={(event) => change({ ...options, tracking: event.target.checked })} /> Session tracking</label>
      <label><input type="checkbox" checked={options.colour} onChange={(event) => change({ ...options, colour: event.target.checked })} /> Estimate colour</label>
      <label><input type="checkbox" checked={options.history} onChange={(event) => change({ ...options, history: event.target.checked })} /> Save detection history</label>
      <label><input type="checkbox" checked={!!options.roi} onChange={(event) => change({ ...options, roi: event.target.checked ? initial : null })} /> Filter to a region of interest</label>
      {options.roi && <fieldset>
        <legend>Region (% of image)</legend>
        {(['x', 'y', 'width', 'height'] as const).map((key) => <label key={key}>{key} <input aria-label={'ROI ' + key} type="number" min="0" max="100" step="1" value={Math.round(options.roi![key] * 100)}
          onChange={(event) => { if (options.roi) change({ ...options, roi: { ...options.roi, [key]: Number(event.target.value) / 100 } }) }} /></label>)}
        <button className="button" type="button" onClick={() => change({ ...options, roi: initial })}>Reset region</button>
      </fieldset>}
    </div>
    <p className="simulation-note">Settings apply on start or upload. The region filters detected centers after inference. Tracking history saves first and last observations, with no video recording.</p>
  </Panel>
}

export function DashboardVision() {
  const status = useVisionStatus(1000)
  const [preview, setPreview] = useState(false)
  const frame = status?.camera.fresh ? status.camera.frame : null
  return <Panel title="Live Camera" icon="camera" extra={<Badge dot tone={frame ? 'positive' : 'accent'}>{status?.camera.state ?? 'Offline'}</Badge>}>
    {preview && frame && <Preview url={vision.frame('camera', frame.id)} frame={frame} roi={status?.camera.roi} />}
    <dl className="reading-list">
      <div><dt>YOLO</dt><dd>{status?.model.ready ? 'Ready' : status?.model.weights_present ? 'Weights available' : 'Unavailable'}</dd></div>
      <div><dt>Detected objects</dt><dd>{frame?.detections.length ?? '—'}</dd></div>
      <div><dt>Recent classes</dt><dd>{frame ? [...new Set(frame.detections.map((item) => item.label))].join(', ') || 'None' : '—'}</dd></div>
      <div><dt>Inference FPS</dt><dd>{measure(frame ? status?.camera.inference_fps : null)}</dd></div>
      <div><dt>Latest frame</dt><dd>{time(frame?.captured_at)}</dd></div>
    </dl>
    <div className="panel-footer"><a href="#live-camera">Open vision workspace</a>{frame && <button type="button" className="button" onClick={() => setPreview(!preview)}>{preview ? 'Hide preview' : 'Show preview'}</button>}</div>
  </Panel>
}

export function CameraActiveNotice() {
  const status = useVisionStatus(1000)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const state = status?.camera.state
  if (!state || state === 'stopped' || state === 'error') return null
  return <div className="panel-footer" role="status">
    <span>Backend-host camera {state}{error && ' · ' + error}</span>
    <button type="button" className="button" disabled={busy || state === 'stopping'} onClick={() => {
      setBusy(true)
      setError('')
      void vision.stop().catch((cause: Error) => setError(cause.message)).finally(() => setBusy(false))
    }}>Stop camera</button>
  </div>
}
