import { useEffect, useState } from 'react'
import { type CameraOptions, type HistoryItem, type Roi, type VideoJob, type VisionFrame, vision } from '../api/vision'
import { Badge, Panel } from '../components/Panel'
import { CalibrationPanel } from '../components/calibration/CalibrationPanel'
import { DetectionList, Preview, time, useVisionStatus, VisionPerformance, VisionSettings } from '../components/vision/VisionPanels'

const initial: CameraOptions = { index: 0, size: 416, confidence: .35, iou: .45, colour: true, tracking: true, history: false, roi: null }
const sources = { camera: 'Live camera', image: 'Upload image', video: 'Upload video' } as const
type Source = keyof typeof sources
const activeCamera = ['starting', 'running', 'stopping']

export function LiveCameraPage() {
  const status = useVisionStatus(250)
  const camera = status?.camera
  const [source, setSource] = useState<Source>('camera')
  const [options, setOptions] = useState(initial)
  const [limits, setLimits] = useState({ image_mb: 8, video_mb: 60, video_seconds: 60 })
  const [boxes, setBoxes] = useState(true)
  const [centers, setCenters] = useState(true)
  const [grid, setGrid] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [file, setFile] = useState<File>()
  const [image, setImage] = useState<{ frame: VisionFrame; url: string; roi: Roi | null }>()
  const [job, setJob] = useState<VideoJob | null>()
  const [history, setHistory] = useState<HistoryItem[]>()

  useEffect(() => {
    const controller = new AbortController()
    void vision.config(controller.signal).then((config) => {
      setOptions((current) => current === initial ? config.defaults : current)
      setLimits(config)
    }).catch(() => undefined)
    return () => controller.abort()
  }, [])
  useEffect(() => () => { if (image) URL.revokeObjectURL(image.url) }, [image])
  useEffect(() => {
    if (source !== 'video') return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      try {
        const result = await vision.job(controller.signal)
        if (!controller.signal.aborted) setJob(result)
      } catch {
        if (!controller.signal.aborted) setJob(undefined)
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, 450)
    }
    void poll()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [source])

  const currentSource = source === 'camera' && camera?.fresh ? camera.frame : source === 'image' ? image?.frame : source === 'video' ? job?.frame : null
  const url = currentSource && (source === 'image' ? image?.url : vision.frame(source, currentSource.id))
  const roi = source === 'camera' ? camera?.roi : source === 'image' ? image?.roi : job?.roi
  const cameraActive = camera && activeCamera.includes(camera.state)
  const videoActive = job?.state === 'queued' || job?.state === 'processing'

  async function action(work: () => Promise<unknown>) {
    setBusy(true)
    setError('')
    try { await work() } catch (cause) { setError((cause as Error).message || 'Vision request did not complete.') }
    finally { setBusy(false) }
  }

  async function upload() {
    if (!file || source === 'camera') return
    if (file.size > limits[source === 'image' ? 'image_mb' : 'video_mb'] * 1024 ** 2) throw Error('This file exceeds the backend upload limit.')
    const { index: _, ...processing } = options
    if (source === 'image') {
      const frame = await vision.image(file, processing)
      setImage({ frame, url: URL.createObjectURL(file), roi: processing.roi })
    } else {
      await vision.video(file, processing)
      setJob(await vision.job())
    }
  }

  return <div className="vision-workspace">
    <p className="simulation-note">Vision runs on the backend host. A phone viewing this console sees the host camera. Observations are in image space and stay separate from the arm and conveyor simulation.</p>
    <div className="vision-actions" aria-label="Vision input source">
      {(Object.keys(sources) as Source[]).map((id) => <button key={id} type="button" className="button" disabled={busy} aria-pressed={source === id}
        onClick={() => { setSource(id); setFile(undefined); setError('') }}>{sources[id]}</button>)}
    </div>
    <div className="vision-layout">
      <Panel title={sources[source]} icon="camera" extra={<Badge tone={camera?.state === 'running' ? 'positive' : 'accent'}>Host camera {camera?.state ?? 'offline'}</Badge>}>
        {source === 'camera' ? <>
          <div className="vision-actions">
            <label>Camera index <input type="number" min="0" max="15" value={options.index} onChange={(event) => setOptions({ ...options, index: event.target.valueAsNumber })} /></label>
            <button className="button" type="button" disabled={!status || busy || !!cameraActive || !status.model.weights_present} onClick={() => void action(() => vision.start(options))}>Start camera</button>
            <button className="button" type="button" disabled={!cameraActive || busy || camera?.state === 'stopping'} onClick={() => void action(vision.stop)}>Stop camera</button>
            <button className="button" type="button" disabled={!cameraActive || busy || camera?.state === 'stopping'} onClick={() => void action(async () => {
              const stopped = await vision.stop()
              if (stopped.state === 'stopping') throw Error('Camera is still releasing. Start it again after it stops.')
              await vision.start(options)
            })}>Restart camera</button>
          </div>
          <p className="simulation-note">{camera?.resolution ? 'Actual capture resolution ' + camera.resolution.join(' × ') + ' px' : 'The camera opens only when you start it.'}</p>
        </> : <div className="vision-actions">
          <label>{source === 'image' ? 'JPEG, PNG or WebP' : 'MP4, MOV, WebM, MKV or AVI'}
            <input key={source} type="file" accept={source === 'image' ? '.jpg,.jpeg,.png,.webp' : '.mp4,.mov,.webm,.mkv,.avi'} onChange={(event) => setFile(event.target.files?.[0])} />
          </label>
          <button className="button" type="button" disabled={busy || !status || !file || (source === 'video' && !!videoActive)} onClick={() => void action(upload)}>Analyze {source}</button>
          {source === 'video' && job && videoActive && <button type="button" className="button" disabled={busy} onClick={() => void action(() => vision.cancel(job.id))}>Cancel video</button>}
        </div>}
        {source === 'video' && job && <div className="vision-job" role="status">
          <span>{job.state} · {job.frames} sampled frames</span><progress value={job.progress} max="1" aria-label="Video progress" />
          <span>{job.tracking ? 'Tracks created' : 'Detection observations'} · {Object.entries(job.counts).map(([label, count]) => label + ' ' + count).join(' · ') || 'None'}</span>
          {job.detail && <span>{job.detail}</span>}
        </div>}
        {source !== 'camera' && <p className="simulation-note">{source === 'image' ? limits.image_mb + ' MiB maximum' : limits.video_mb + ' MiB · ' + limits.video_seconds + ' seconds maximum'}</p>}
        {(error || camera?.detail || status?.model.detail) && <p className="manual-feedback" role="status">{error || camera?.detail || status?.model.detail}</p>}
        {source === 'camera' && status && !status.model.weights_present && <p className="manual-feedback">Install local model weights using the README instructions.</p>}
        <Preview key={source} url={url || undefined} frame={currentSource} roi={roi} boxes={boxes} centers={centers} grid={grid} download={source === 'image'} />
        <div className="vision-actions">
          <label><input type="checkbox" checked={boxes} onChange={(event) => setBoxes(event.target.checked)} /> Bounding boxes</label>
          <label><input type="checkbox" checked={centers} onChange={(event) => setCenters(event.target.checked)} /> Centers</label>
          <label><input type="checkbox" checked={grid} onChange={(event) => setGrid(event.target.checked)} /> Coordinate grid</label>
        </div>
      </Panel>
      <VisionSettings options={options} change={setOptions} />
    </div>
    <DetectionList frame={currentSource} />
    <CalibrationPanel />
    <div className="vision-layout">
      <VisionPerformance status={status} frame={currentSource} />
      <Panel title="Detection history" icon="clock">
        <button className="button" type="button" disabled={busy || !status} onClick={() => void action(async () => setHistory(await vision.history()))}>Refresh history</button>
        {history?.length ? <div className="vision-table"><table>
          <thead><tr><th>Object</th><th>Track</th><th>Source</th><th>Observed</th><th>Model</th><th>Confidence</th><th>Colour</th></tr></thead>
          <tbody>{history.map((event) => <tr key={event.id}><td>{event.label}</td><td>{event.track_id ?? '—'}</td><td>{event.source}</td>
            <td>{time(event.first_seen)} – {time(event.last_seen)}</td><td>{event.model}</td><td>{Math.round(event.confidence * 100)}%</td><td>{event.colour ?? '—'}</td></tr>)}</tbody>
        </table></div> : <p>History is opt-in for each session. {history && 'No saved detections.'}</p>}
      </Panel>
    </div>
    {!!status?.model.classes.length && <details className="simulation-note"><summary>Model classes and limitations</summary>
      <p>{status.model.classes.join(', ')}.</p>
      <p>Confidence is the model score. Colour is an HSV estimate affected by lighting and backgrounds. The model does not identify materials.</p>
    </details>}
  </div>
}
