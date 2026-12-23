import { useEffect, useState } from 'react'
import { hardwareApi, hardwareJoints, type AxisCalibration, type Calibration, type HardwareState } from '../../api/hardware'
import { Badge, Panel } from '../Panel'

export function useHardwareStatus(interval: number) {
  const [hardware, setHardware] = useState<HardwareState>()
  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      try { const status = await hardwareApi.status(controller.signal); if (!controller.signal.aborted) setHardware(status) }
      catch { if (!controller.signal.aborted) setHardware(undefined) }
      if (!controller.signal.aborted) timer = setTimeout(poll, interval)
    }
    void poll()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [interval])
  return [hardware, setHardware] as const
}

export function HardwareSummary({ hardware, dashboard = false }: { hardware?: HardwareState; dashboard?: boolean }) {
  const sensors = hardware?.telemetry?.sensors
  return <Panel title="Hardware and emulator" icon="plug" extra={<Badge tone={hardware?.connection === 'connected' ? 'positive' : 'accent'}>{hardware?.connection === 'connected' ? 'Emulator connected' : 'Physical disconnected'}</Badge>}>
    <dl className="reading-list">
      <div><dt>Frontend simulation</dt><dd>Available offline</dd></div>
      <div><dt>Virtual ESP32 emulator</dt><dd>{hardware?.connection ?? 'Backend unavailable'}</dd></div>
      <div><dt>Protocol / firmware</dt><dd>{hardware ? 'v' + hardware.protocol + ' / ' + (hardware.telemetry?.firmware ?? '—') : '—'}</dd></div>
      <div><dt>Physical ESP32</dt><dd>Disconnected · arming unavailable</dd></div>
      <div><dt>Physical calibration</dt><dd>Pending bench verification</dd></div>
      <div><dt>Emulator distance</dt><dd>{sensors?.distance_mm == null ? 'Unavailable' : sensors.distance_mm + ' mm'}</dd></div>
      <div><dt>Emulator object presence</dt><dd>{sensors?.present == null ? '—' : sensors.present ? 'Present' : 'Clear'}</dd></div>
      <div><dt>Emulator inductive state</dt><dd>{sensors?.inductive == null ? '—' : sensors.inductive ? 'Active' : 'Inactive'}</dd></div>
    </dl>
    {dashboard && <div className="panel-footer"><a href="#settings">Open Hardware Configuration</a></div>}
  </Panel>
}

export function DashboardHardware() {
  const [hardware] = useHardwareStatus(2000)
  return <HardwareSummary hardware={hardware} dashboard />
}

const calibrationFields = [
  ['physical_min', 'Physical minimum (°)'], ['physical_max', 'Physical maximum (°)'], ['zero_offset', 'Zero offset (°)'],
  ['pulse_min_us', 'Minimum pulse (µs)'], ['pulse_max_us', 'Maximum pulse (µs)'],
] as const

export function CalibrationDraft() {
  const [profile, setProfile] = useState<Calibration>()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [axis, setAxis] = useState<(typeof hardwareJoints)[number]>('base')
  const entry = profile?.draft.actuators[axis]

  async function load(save = false) {
    setBusy(true)
    setMessage('')
    try {
      const result = save && profile ? await hardwareApi.save(profile.draft) : await hardwareApi.calibration()
      setProfile(result)
      setMessage(save ? 'Unverified draft saved for this backend session.' : 'Calibration draft loaded.')
    } catch (error) { setMessage((error as Error).message) }
    finally { setBusy(false) }
  }

  function change(changes: Partial<AxisCalibration>) {
    if (!profile || !entry) return
    setProfile({ ...profile, draft: { ...profile.draft, actuators: { ...profile.draft.actuators, [axis]: { ...entry, ...changes } } } })
  }

  return <Panel title="Physical servo calibration draft" icon="settings" extra={<Badge tone="accent">Unverified</Badge>}>
    <div className="teach-form">
      <p className="simulation-note">Enter measured values during future bench work. Draft values are never sent to an output driver. Verification timestamp remains unset.</p>
      <div className="simulation-actions">
        <button type="button" disabled={busy} onClick={() => void load()}>Load draft and joint limits</button>
        <button type="button" disabled={busy || !profile} onClick={() => void load(true)}>Save unverified draft</button>
      </div>
      {profile && entry && <>
        <label>Calibration actuator<select value={axis} onChange={(event) => setAxis(event.target.value as typeof axis)}>
          {hardwareJoints.map((id) => <option key={id} value={id}>{id}</option>)}</select></label>
        <p>Logical limits {profile.logical_limits[axis].join(' to ')}° · Verification pending</p>
        <div className="hardware-fields">
          {calibrationFields.map(([field, label]) => <label key={field}>{label}<input type="number" step={field.startsWith('pulse') ? '1' : 'any'}
            disabled={busy} value={entry[field] ?? ''} onChange={(event) => change({ [field]: Number.isFinite(event.target.valueAsNumber) ? event.target.valueAsNumber : null })} /></label>)}
          <label>Direction<select value={entry.direction ?? ''} disabled={busy}
            onChange={(event) => change({ direction: event.target.value === '' ? null : event.target.value === '1' ? 1 : -1 })}>
            <option value="">Unspecified</option><option value="1">Positive</option><option value="-1">Negative</option></select></label>
        </div>
      </>}
      {message && <p role="status">{message}</p>}
    </div>
  </Panel>
}
