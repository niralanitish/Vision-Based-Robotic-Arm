import { useEffect, useState } from 'react'
import { Badge, Panel } from '../components/Panel'
import { CalibrationDraft, HardwareSummary, useHardwareStatus } from '../components/hardware/HardwarePanels'
import { HardwareApiError, hardwareApi, hardwareJoints, ownerKey, type Fault, type Fixture, type HardwareCommand, type HardwareJoint } from '../api/hardware'
import '../hardware.css'

function storedOwner() { try { return sessionStorage.getItem(ownerKey) ?? '' } catch { return '' } }

export function HardwareSettingsPage() {
  const [hardware, setHardware] = useHardwareStatus(900)
  const [owner, setOwner] = useState(storedOwner)
  const [mode, setMode] = useState<'simulation' | 'emulator'>(owner ? 'emulator' : 'simulation')
  const [delay, setDelay] = useState(0)
  const [ports, setPorts] = useState<{ device: string; description: string }[]>()
  const [speed, setSpeed] = useState(65)
  const [duty, setDuty] = useState(40)
  const [joint, setJoint] = useState<HardwareJoint>('base')
  const [angle, setAngle] = useState(10)
  const [pose, setPose] = useState<Record<HardwareJoint, number>>()
  const [fixture, setFixture] = useState<Fixture>('empty')
  const [fault, setFault] = useState<Fault>('malformed')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const device = hardware?.telemetry
  const owned = !!owner && hardware?.connection === 'connected'
  const controllable = mode === 'emulator' && owned && !busy
  const armed = controllable && !!device?.armed

  function persistOwner(value: string) {
    setOwner(value)
    try { if (value) sessionStorage.setItem(ownerKey, value); else sessionStorage.removeItem(ownerKey) } catch { /* In-memory lease still works. */ }
  }
  useEffect(() => {
    if (!owner || hardware?.connection !== 'connected' || mode !== 'emulator') return
    const renew = () => { void hardwareApi.renew(owner).catch(() => undefined) }
    renew()
    const id = setInterval(renew, 4000)
    return () => clearInterval(id)
  }, [owner, hardware?.connection, mode])

  async function action(work: () => Promise<void>) {
    setMessage('')
    setBusy(true)
    try { await work() }
    catch (error) {
      setMessage((error as Error).message)
      if (error instanceof HardwareApiError && error.status === 403) persistOwner('')
    }
    finally { setBusy(false) }
  }

  function issue(cmd: HardwareCommand, params: object = {}) {
    void action(async () => {
      const reply = await hardwareApi.command(owner, cmd, params)
      setHardware(reply.hardware)
      setMessage(reply.status + (reply.detail ? ' · ' + reply.detail : ''))
    })
  }

  return <div className="hardware-workspace">
    <div className="dashboard-grid">
      <Panel title="Hardware Configuration" icon="settings" extra={<Badge tone="accent">Phase 12.1</Badge>}>
        <div className="teach-form">
          <label>Test mode<select value={mode} disabled={busy || !!hardware?.mode} onChange={(event) => setMode(event.target.value as typeof mode)}>
            <option value="simulation">Simulation only</option><option value="emulator">Virtual ESP32 emulator</option>
            <option value="physical" disabled>Physical hardware · verification required</option>
          </select></label>
          <p className="simulation-note">The emulator is a separate backend test device. Manual Control, Teach & Repeat and autonomous sorting still use the browser simulation.</p>
          <p>Connection type {hardware?.mode ? 'In-process virtual serial protocol' : 'None'}</p>
          <label>Injected round-trip delay (ms)<input type="number" min="0" max="1000" value={Number.isFinite(delay) ? delay : ''} disabled={busy || !!hardware?.mode}
            onChange={(event) => setDelay(event.target.valueAsNumber)} /></label>
          <div className="simulation-actions">
            <button type="button" disabled={busy || mode !== 'emulator' || !!hardware?.mode || !hardware} onClick={() => void action(async () => {
              const connected = await hardwareApi.connect(delay)
              persistOwner(connected.owner)
              setHardware(connected.hardware)
              setMessage('Virtual ESP32 connected and unarmed.')
            })}>Connect emulator</button>
            <button type="button" disabled={busy || !owner || !hardware?.mode} onClick={() => void action(async () => {
              setHardware(await hardwareApi.disconnect(owner)); persistOwner(''); setPose(undefined); setMessage('Emulator disconnected.')
            })}>Disconnect emulator</button>
            <button type="button" className="simulation-stop" disabled={busy || !hardware?.mode} onClick={() => void action(async () => {
              setHardware(await hardwareApi.stop()); setMessage('Emulator Software Stop sent.')
            })}>Software Stop</button>
          </div>
          <div className="simulation-actions"><button type="button" disabled={busy} onClick={() => void action(async () => {
            setPorts((await hardwareApi.ports()).ports)
          })}>Discover host serial ports</button></div>
          <p className="simulation-note">Port discovery lists OS devices without opening them. Physical USB Serial and Wi-Fi device commands are unavailable.</p>
          {ports && <ul>{ports.length ? ports.map((port) => <li key={port.device}>{port.device} · {port.description}</li>) : <li>No serial ports reported by the host.</li>}</ul>}
          {hardware?.fault && <p className="manual-feedback" role="status">Connection fault · {hardware.fault}</p>}
          {message && <p role="status">{message}</p>}
        </div>
      </Panel>
      <HardwareSummary hardware={hardware} />
    </div>
    <Panel title="Emulator controls" icon="manual" extra={<Badge tone="accent">{device?.armed ? 'Virtual outputs armed' : 'Unarmed'}</Badge>}>
      <div className="teach-form">
        <div className="simulation-actions">
          <button type="button" disabled={!controllable || device?.armed} onClick={() => issue('ARM_OUTPUTS', { confirm: true })}>Arm virtual outputs</button>
          <button type="button" disabled={!armed} onClick={() => issue('DISARM_OUTPUTS')}>Disarm virtual outputs</button>
          <button type="button" disabled={!armed} onClick={() => issue('HOME')}>Virtual Home</button>
          <button type="button" disabled={!armed} onClick={() => issue('OPEN_GRIPPER')}>Open virtual gripper</button>
          <button type="button" disabled={!armed} onClick={() => issue('CLOSE_GRIPPER')}>Close virtual gripper</button>
        </div>
        <div className="hardware-fields">
          <label>Actuator<select value={joint} onChange={(event) => setJoint(event.target.value as HardwareJoint)}>
            {hardwareJoints.map((id) => <option key={id} value={id}>{id}</option>)}</select></label>
          <label>Logical target (°)<input type="number" step="any" value={Number.isFinite(angle) ? angle : ''} onChange={(event) => setAngle(event.target.valueAsNumber)} /></label>
          <label>Logical speed (°/s)<input type="number" value={Number.isFinite(speed) ? speed : ''} onChange={(event) => setSpeed(event.target.valueAsNumber)} /></label>
        </div>
        <div className="simulation-actions">
          <button type="button" disabled={!armed || !Number.isFinite(angle)} onClick={() => issue('MOVE_JOINT', { joint, angle })}>Move virtual joint</button>
          <button type="button" disabled={!armed || !Number.isFinite(speed)} onClick={() => issue('SET_SPEED', { speed })}>Set virtual speed</button>
          <button type="button" disabled={!device} onClick={() => setPose(device?.commanded)}>Load commanded pose</button>
        </div>
        {pose && <div className="hardware-fields">{hardwareJoints.map((id) => <label key={id}>{id} pose (°)<input type="number" step="any"
          value={Number.isFinite(pose[id]) ? pose[id] : ''} onChange={(event) => setPose({ ...pose, [id]: event.target.valueAsNumber })} /></label>)}</div>}
        {pose && <div className="simulation-actions"><button type="button" disabled={!armed || Object.values(pose).some((v) => !Number.isFinite(v))}
          onClick={() => issue('MOVE_POSE', pose)}>Move virtual pose</button></div>}
        <dl className="reading-list">
          <div><dt>Movement result</dt><dd>{device?.motion?.status.replaceAll('_', ' ') ?? '—'}</dd></div>
          <div><dt>Measured feedback</dt><dd>Unavailable</dd></div>
          {device && hardwareJoints.map((id) => <div key={id}><dt>{id}</dt><dd>Commanded {device.commanded[id].toFixed(1)}° · estimated {device.estimated[id].toFixed(1)}°</dd></div>)}
        </dl>
      </div>
    </Panel>
    <div className="dashboard-grid">
      <Panel title="Virtual conveyor and sensor tests" icon="conveyor">
        <div className="teach-form">
          <p className="simulation-note">Duty is a virtual percentage. Belt speed and physical sensor signals are unavailable.</p>
          <p className="simulation-note">Physical configuration pending for the motor driver, ultrasonic interface and threshold, and inductive input polarity and debounce.</p>
          <label>Virtual motor duty (%)<input type="number" min="0" max="100" value={Number.isFinite(duty) ? duty : ''} onChange={(event) => setDuty(event.target.valueAsNumber)} /></label>
          <div className="simulation-actions">
            <button type="button" disabled={!armed || !Number.isFinite(duty)} onClick={() => issue('CONVEYOR_SET_SPEED', { duty })}>Set virtual duty</button>
            <button type="button" disabled={!armed} onClick={() => issue('CONVEYOR_START')}>Start virtual conveyor</button>
            <button type="button" disabled={!controllable} onClick={() => issue('CONVEYOR_STOP')}>Stop virtual conveyor</button>
          </div>
          <p>{device?.conveyor.enabled ? 'Running' : 'Stopped'} · {device?.conveyor.duty_pct ?? '—'}% duty</p>
          <label>Emulator sensor fixture<select value={fixture} onChange={(event) => setFixture(event.target.value as Fixture)}>
            <option value="empty">Clear station</option><option value="object">Object present</option><option value="metal">Metal signal</option><option value="timeout">Invalid reading</option>
          </select></label>
          <div className="simulation-actions"><button type="button" disabled={!controllable} onClick={() => void action(async () => {
            setHardware(await hardwareApi.fixture(owner, fixture))
          })}>Apply emulator fixture</button></div>
        </div>
      </Panel>
      <Panel title="Communication diagnostics" icon="clock">
        <div className="teach-form">
          <label>Emulator fault injection<select value={fault} onChange={(event) => setFault(event.target.value as Fault)}>
            <option value="malformed">Malformed response</option><option value="timeout">Response timeout</option>
            <option value="disconnect">Transport loss</option><option value="fault">Device fault</option>
          </select></label>
          <div className="simulation-actions"><button type="button" disabled={!controllable} onClick={() => void action(async () => {
            await hardwareApi.fault(owner, fault); setMessage('Fault scheduled for the next emulator exchange.')
          })}>Inject emulator fault</button></div>
          <ol className="hardware-log">{hardware?.logs.map((entry, index) => <li key={entry.at_ms + '-' + index}>
            <strong>{entry.cmd}</strong> · {entry.state}{entry.detail && ' · ' + entry.detail}</li>)}</ol>
        </div>
      </Panel>
    </div>
    <CalibrationDraft />
  </div>
}
