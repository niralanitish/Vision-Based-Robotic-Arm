import { useRef, useState } from 'react'
import { checkerboardSample, physicalIntrinsics, type Checkerboard, type Sample } from '../../api/calibration'
import { useConveyor } from '../../robotics/conveyor/ConveyorProvider'
import { loadPhysical, loadVirtual, resetCalibration, saveCalibration, validatePhysical, type PhysicalProfile } from '../../robotics/calibration/profiles'
import { stageSynthetic } from '../../robotics/calibration/syntheticTarget'
import { calibrateVirtual, defaultVirtualSetup, fitIds, mapVirtual, type Pixel, type VirtualProfile } from '../../robotics/calibration/virtualCalibration'
import { pointText } from '../../robotics/cartesian'
import { Badge, Panel } from '../Panel'
import '../../cartesian.css'

const virtualPoint = ([u, v]: Pixel) => u.toFixed(1) + ', ' + v.toFixed(1)
const initialPattern = { columns: 9, rows: 6, square_mm: 25 }

export function CalibrationPanel() {
  const { state: belt } = useConveyor()
  const [mode, setMode] = useState<'virtual' | 'physical'>('virtual')
  const [virtual, setVirtual] = useState<VirtualProfile>()
  const [physical, setPhysical] = useState<PhysicalProfile>()
  const [fit, setFit] = useState(defaultVirtualSetup.fit)
  const [resolution, setResolution] = useState<Pixel>(defaultVirtualSetup.resolution)
  const [pixel, setPixel] = useState<Pixel>([480, 320])
  const [mapped, setMapped] = useState<ReturnType<typeof mapVirtual>>()
  const [pattern, setPattern] = useState<Checkerboard>(initialPattern)
  const [name, setName] = useState('')
  const [samples, setSamples] = useState<(Sample & { name: string })[]>([])
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const matchesSurface = virtual?.setup.height === belt.height && virtual.setup.distance === belt.distance
  const physicalMatches = physical?.camera === name.trim() && physical.columns === pattern.columns &&
    physical.rows === pattern.rows && physical.squareMm === pattern.square_mm
  const fitMatches = virtual?.setup.fit.join() === fit.join() && virtual.setup.resolution.join() === resolution.join()

  async function action(work: () => void | Promise<void>) {
    setMessage('')
    setBusy(true)
    try { await work() } catch (error) { setMessage((error as Error).message) }
    finally { setBusy(false) }
  }

  function setVirtualProfile(profile: VirtualProfile) {
    setVirtual(profile); setMapped(undefined); stageSynthetic()
    setResolution(profile.setup.resolution); setFit(profile.setup.fit)
    setPixel([profile.setup.resolution[0] / 2, profile.setup.resolution[1] / 2])
  }
  function setPhysicalProfile(profile: PhysicalProfile) {
    setPhysical(profile); setName(profile.camera)
    setPattern({ columns: profile.columns, rows: profile.rows, square_mm: profile.squareMm })
  }
  async function upload(files: File[]) {
    if (files.length + samples.length > 16) throw Error('Use up to 16 checkerboard images.')
    const rejected: string[] = []
    for (const image of files) {
      try {
        if (image.size > 6 * 1024 ** 2) throw Error('File exceeds 6 MiB.')
        const sample = await checkerboardSample(image, pattern, AbortSignal.timeout(30000))
        setSamples((old) => [...old, { ...sample, name: image.name }])
      } catch (error) { rejected.push(image.name + ' · ' + (error as Error).message) }
    }
    if (picker.current) picker.current.value = ''
    if (rejected.length) setMessage(rejected.join(' | '))
  }

  return <Panel title="Camera Calibration" icon="cross" extra={<Badge tone="accent">{mode === 'virtual' ? 'Synthetic workspace' : 'Robot extrinsics pending'}</Badge>}>
    <div className="teach-form">
      <div className="simulation-actions">
        <button type="button" disabled={busy} aria-pressed={mode === 'virtual'} onClick={() => { setMode('virtual'); setMessage('') }}>Virtual calibration</button>
        <button type="button" disabled={busy} aria-pressed={mode === 'physical'} onClick={() => { setMode('physical'); setMessage('') }}>Physical camera preparation</button>
      </div>
      {mode === 'virtual' ? <>
        <p className="simulation-note">Synthetic pinhole projection of a known virtual conveyor plane. The mapped point lies on the surface. Object height and depth are unavailable.</p>
        <div className="cartesian-inputs">
          <label>Synthetic image resolution<select disabled={busy} value={resolution[0]} onChange={(event) => {
            setResolution(event.target.value === '960' ? [960, 640] : [1280, 720]); setMapped(undefined); stageSynthetic()
          }}><option value="960">960 × 640</option><option value="1280">1280 × 720</option></select></label>
          <div><strong>Conveyor plane</strong><p>Y offset −{belt.distance} mm · height {belt.height} mm</p></div>
        </div>
        <fieldset className="calibration-reference"><legend>Fit references</legend>
          {fitIds.map((id) => <label key={id}><input type="checkbox" checked={fit.includes(id)} onChange={(event) => {
            setFit(event.target.checked ? [...fit, id] : fit.filter((key) => key !== id)); setMapped(undefined); stageSynthetic()
          }} /> {id}</label>)}
        </fieldset>
        <div className="simulation-actions">
          <button type="button" disabled={busy || fit.length < 4} onClick={() => void action(() => {
            setVirtualProfile(calibrateVirtual({ distance: belt.distance, height: belt.height, resolution, fit }))
          })}>Calibrate virtual plane</button>
        </div>
        {virtual && <>
          <p role="status">{virtual.valid && matchesSurface && fitMatches ? 'Virtual calibration valid' : 'Virtual calibration invalid for the current settings'} · Independent RMS {virtual.rmsMm.toExponential(3)} mm</p>
          <div className="calibration-grid">
            <svg viewBox={'0 0 ' + virtual.setup.resolution.join(' ')} className="calibration-image" aria-label="Synthetic calibration image"
              onClick={(event) => {
                const transform = event.currentTarget.getScreenCTM()
                if (!transform) return
                const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(transform.inverse())
                setPixel([Math.round(point.x * 10) / 10, Math.round(point.y * 10) / 10]); setMapped(undefined); stageSynthetic()
              }}>
              {[...virtual.fit, ...virtual.check.map(({ point }) => point)].map((point) => <g key={point.id}>
                <circle cx={point.pixel[0]} cy={point.pixel[1]} r="7" fill={virtual.fit.includes(point) ? '#55c7ff' : '#ffb969'} />
                <text x={point.pixel[0] + 9} y={point.pixel[1] - 9} fill="currentColor" fontSize="20">{point.id}</text>
              </g>)}
              <circle cx={pixel[0]} cy={pixel[1]} r="10" fill="none" stroke="#d89dff" strokeWidth="3" />
            </svg>
            <div>
              <div className="cartesian-inputs">
                {(['U', 'V'] as const).map((axis, i) => <label key={axis}>Pixel {axis}<input type="number" step="any"
                  value={Number.isFinite(pixel[i]) ? pixel[i] : ''} onChange={(event) => {
                    setPixel(i === 0 ? [event.target.valueAsNumber, pixel[1]] : [pixel[0], event.target.valueAsNumber]); setMapped(undefined); stageSynthetic()
                  }} /></label>)}
              </div>
              <div className="simulation-actions"><button type="button" disabled={busy || !matchesSurface || !fitMatches} onClick={() => void action(() => {
                setMapped(undefined); stageSynthetic()
                setMapped(mapVirtual(virtual, { source: 'synthetic', resolution, pixel }))
              })}>Map synthetic pixel</button></div>
              {mapped && matchesSurface && <div>
                <p>Plane point ({pointText(mapped.point)}) mm · object depth unknown</p>
                <button type="button" className="calibration-button" onClick={() => {
                  stageSynthetic({ point: mapped.point, profileId: mapped.profileId, distance: belt.distance, height: belt.height })
                  setMessage('Synthetic plane target is available in 3D Simulator. Select it there to solve IK.')
                }}>Send target to Simulator</button>
              </div>}
            </div>
          </div>
          <details><summary>Point correspondences and transformation</summary>
            <div className="vision-table"><table>
              <thead><tr><th>Point</th><th>Pixel U, V</th><th>Robot X, Y, Z (mm)</th><th>Independent error (mm)</th></tr></thead>
              <tbody>{[...virtual.fit.map((point) => ({ point, residual: null })), ...virtual.check].map(({ point, residual }) =>
                <tr key={point.id}><td>{point.id}</td><td>{virtualPoint(point.pixel)}</td><td>{pointText(point.world)}</td><td>{residual?.toExponential(3) ?? 'Fit point'}</td></tr>)}</tbody>
            </table></div>
            <p>Camera eye ({pointText(virtual.eye)}) mm · looking at ({pointText(virtual.lookAt)}) mm</p>
            <p className="calibration-matrix">K {virtual.intrinsics.map((n) => n.toFixed(2)).join(', ')}</p>
            <p className="calibration-matrix">H {virtual.matrix.map((n) => n.toPrecision(6)).join(', ')}</p>
          </details>
        </>}
      </> : <>
        <p className="simulation-note">Upload six to sixteen distinct images of a measured checkerboard from one physical camera at the same resolution, focus and zoom. Vary position, distance and tilt. The app estimates intrinsics from the uploads and keeps robot extrinsics pending.</p>
        <div className="cartesian-inputs">
          <label>Camera and lens identifier<input value={name} maxLength={100} disabled={busy} onChange={(event) => { setName(event.target.value); setSamples([]) }} /></label>
          {([['columns', 'Inner corner columns'], ['rows', 'Inner corner rows'], ['square_mm', 'Measured square size (mm)']] as const).map(([key, label]) =>
            <label key={key}>{label}<input type="number" step={key === 'square_mm' ? 'any' : '1'} value={Number.isFinite(pattern[key]) ? pattern[key] : ''} disabled={busy}
              onChange={(event) => { setPattern({ ...pattern, [key]: event.target.valueAsNumber }); setSamples([]) }} /></label>)}
        </div>
        <label>Checkerboard image files<input type="file" multiple accept=".jpg,.jpeg,.png,.webp" ref={picker} disabled={busy}
          onChange={(event) => { const files = Array.from(event.target.files ?? []); if (files.length) void action(() => upload(files)) }} /></label>
        {!!samples.length && <details><summary>{samples.length} accepted checkerboard views</summary>
          <ul>{samples.map((sample) => <li key={sample.id}>{sample.name} · {sample.resolution.join(' × ')} · {sample.corners} corners · {(sample.coverage * 100).toFixed(1)}% coverage
            <button type="button" className="calibration-button" disabled={busy} onClick={() => setSamples(samples.filter((item) => item.id !== sample.id))}>Remove view</button></li>)}</ul>
        </details>}
        <div className="simulation-actions"><button type="button" disabled={busy || samples.length < 6 || !name.trim()} onClick={() => void action(async () => {
          setPhysical(undefined)
          setPhysicalProfile(validatePhysical(await physicalIntrinsics(name.trim(), pattern, samples.map(({ id }) => id), AbortSignal.timeout(30000))))
        })}>Estimate physical intrinsics</button></div>
        {physical && <div>
          <p role="status">{physical.valid && physicalMatches ? 'Physical intrinsics estimated and quality checks passed for the supplied images' : 'Physical intrinsics invalid for the current settings or quality checks'} · Robot extrinsics pending</p>
          <p>{physical.camera} · {physical.resolution.join(' × ')} px · RMS {physical.rmsPx.toFixed(3)} px</p>
          <details><summary>Camera matrix, distortion and per-view errors</summary>
            <p className="calibration-matrix">K {physical.matrix.flat().map((n) => n.toFixed(4)).join(', ')}</p>
            <p className="calibration-matrix">Distortion {physical.distortion.map((n) => n.toPrecision(5)).join(', ')}</p>
            <p>Reprojection error (px) {physical.viewErrorsPx.map((n) => n.toFixed(3)).join(', ')}</p>
          </details>
        </div>}
      </>}
      <div className="simulation-actions">
        <button type="button" disabled={busy || (mode === 'virtual' ? !virtual?.valid || !matchesSurface || !fitMatches : !physical?.valid || !physicalMatches)}
          onClick={() => void action(() => {
            const profile = mode === 'virtual' ? virtual : physical
            if (profile) { saveCalibration(profile); setMessage('Calibration saved in this browser.') }
          })}>Save calibration</button>
        <button type="button" disabled={busy} onClick={() => void action(() => {
          if (mode === 'virtual') {
            const saved = loadVirtual()
            if (!saved) throw Error('No saved virtual calibration.')
            setVirtualProfile(saved)
          } else {
            const saved = loadPhysical()
            if (!saved) throw Error('No saved physical intrinsics.')
            setPhysicalProfile(saved)
          }
        })}>Load calibration</button>
        <button type="button" disabled={busy} onClick={() => void action(() => {
          resetCalibration(mode)
          if (mode === 'virtual') { setVirtual(undefined); setMapped(undefined); stageSynthetic() }
          else { setPhysical(undefined); setSamples([]) }
          setMessage('Calibration cleared.')
        })}>Reset calibration</button>
      </div>
      {message && <p role="status" className="simulation-note">{message}</p>}
    </div>
  </Panel>
}
