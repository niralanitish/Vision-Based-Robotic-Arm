import { SimulationController } from '../simulationController.ts'
import { jointIds } from '../types.ts'
import type { ExecutionRecord, ExecutionSource } from './executionRecord.ts'
import { stepTarget, totalCycles, validateTask, type AutomationTask } from './tasks.ts'

export type ExecutionStatus = 'Idle' | 'Recording' | 'Ready' | 'Running' | 'Paused' | 'Completed' | 'Stopped' | 'Failed'
export interface ExecutionState {
  status: ExecutionStatus
  recording: 'off' | 'recording' | 'paused'
  task: AutomationTask | null
  step: number
  phase: 'movement' | 'delay' | null
  completedSteps: number
  cycles: number
  cycle: number
  elapsedMs: number
  delayMs: number
  stepProgress: number
  cycleMs: number
  cancellations: number
  errors: number
  log: readonly string[]
}

export class TaskExecutor {
  private readonly robot: SimulationController
  private readonly clock: () => number
  private readonly listeners = new Set<() => void>()
  private readonly lifecycle = new Set<(record: ExecutionRecord) => void>()
  private record?: ExecutionRecord
  private origin?: { source: ExecutionSource; taskId?: string }
  private owner?: symbol
  private lastTick = 0
  private moveDistance = 0
  private state: ExecutionState = {
    status: 'Idle', recording: 'off', task: null, step: 0, phase: null, completedSteps: 0, cycles: 0,
    cycle: 0, elapsedMs: 0, delayMs: 0, stepProgress: 0, cycleMs: 0, cancellations: 0, errors: 0, log: [],
  }

  constructor(robot: SimulationController, clock: () => number = () => performance.now()) {
    this.robot = robot
    this.clock = clock
  }

  getSnapshot = () => this.state
  getActiveExecutionId = () => this.owner ? this.record?.id : undefined

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  onLifecycle(listener: (record: ExecutionRecord) => void) {
    this.lifecycle.add(listener)
    return () => { this.lifecycle.delete(listener) }
  }

  private update(change: Partial<ExecutionState>, message?: string) {
    this.state = { ...this.state, ...change, log: message ? [message, ...this.state.log].slice(0, 80) : this.state.log }
    this.listeners.forEach((listener) => listener())
  }

  recording(mode: ExecutionState['recording']) {
    if (this.owner || mode === this.state.recording || (mode === 'paused' && this.state.recording !== 'recording')) return false
    this.update({ recording: mode, status: mode === 'off' ? 'Ready' : 'Recording' },
      mode === 'off' ? 'Recording stopped' : mode === 'paused' ? 'Recording paused' : 'Recording enabled')
    return true
  }

  play(input: AutomationTask, origin: { source: ExecutionSource; taskId?: string } = { source: 'Teach & Repeat' }) {
    if (this.owner || this.state.recording !== 'off') return false
    let task: AutomationTask
    try { task = validateTask(input, this.robot.config) }
    catch (error) {
      this.update({ task: null, phase: null, status: 'Failed', errors: this.state.errors + 1 }, String(error))
      return false
    }

    const owner = Symbol('automation')
    if (!this.robot.claim(owner, (reason) => this.finish('Stopped', reason))) return false
    this.owner = owner
    this.origin = origin
    this.record = {
      id: crypto.randomUUID(), taskId: origin.taskId ?? null, taskName: task.name, snapshot: task,
      mode: 'simulation', source: origin.source, startedAt: new Date().toISOString(), endedAt: null,
      requestedCycles: totalCycles(task.repeat), completedCycles: 0, completedSteps: 0, durationMs: 0,
      status: 'running', cancellationReason: null, error: null,
    }
    this.lastTick = this.clock()
    this.update({ status: 'Running', task, step: 0, phase: null, completedSteps: 0, cycles: 0,
      cycle: 1, elapsedMs: 0, delayMs: 0, stepProgress: 0, cycleMs: 0 }, 'Started ' + task.name)
    const record = this.record
    this.lifecycle.forEach((listener) => listener(record))
    this.startStep()
    return true
  }

  private startStep() {
    const { task, step: index, cycle } = this.state
    if (!task || !this.owner) return
    const step = task.steps[index]
    const message = 'Cycle ' + cycle + ' · ' + step.name
    if (step.type === 'Wait') {
      this.update({ phase: 'delay', delayMs: step.delayMs, stepProgress: 0 }, message)
      return
    }
    const { current } = this.robot.getSnapshot()
    const target = stepTarget(step, current, this.robot.config)
    this.moveDistance = Math.max(...jointIds.map((id) => Math.abs(target[id] - current[id])))
    const result = this.robot.command({
      owner: this.owner,
      targets: target,
      context: { source: 'Teach & Repeat', kind: 'Task step' },
      speed: step.speed,
    })
    if (!result.ok) {
      this.finish('Failed', result.reason)
      return
    }
    this.update({ phase: 'movement', delayMs: 0, stepProgress: 0 }, message)
  }

  tick() {
    if (this.state.status !== 'Running' || !this.owner || !this.state.task) return
    const now = this.clock()
    const delta = Math.max(0, now - this.lastTick)
    this.lastTick = now
    const { task, elapsedMs, phase, step, delayMs, cycles } = this.state
    if (phase === 'movement') {
      const robot = this.robot.getSnapshot()
      if (robot.running) {
        const remaining = Math.max(...jointIds.map((id) => Math.abs(robot.target[id] - robot.current[id])))
        this.update({ elapsedMs: elapsedMs + delta, stepProgress: this.moveDistance ? 1 - remaining / this.moveDistance : 1 })
        return
      }
      const delay = task.steps[step].delayMs
      if (delay > 0) {
        this.update({ elapsedMs: elapsedMs + delta, phase: 'delay', delayMs: delay, stepProgress: 0 })
        return
      }
    } else if (phase === 'delay' && delayMs > delta) {
      this.update({ elapsedMs: elapsedMs + delta, delayMs: delayMs - delta,
        stepProgress: 1 - (delayMs - delta) / task.steps[step].delayMs })
      return
    }

    const completedSteps = this.state.completedSteps + 1
    if (step + 1 < task.steps.length) {
      this.update({ elapsedMs: elapsedMs + delta, step: step + 1, completedSteps })
    } else {
      const nextCycle = cycles + 1
      this.update({ elapsedMs: elapsedMs + delta, cycles: nextCycle, cycleMs: elapsedMs + delta,
        completedSteps, stepProgress: 1 }, 'Completed cycle ' + nextCycle)
      if (nextCycle === totalCycles(task.repeat)) {
        this.finish('Completed', 'Task completed')
        return
      }
      this.update({ step: 0, cycle: nextCycle + 1 })
    }
    this.startStep()
  }

  pause() {
    if (this.state.status !== 'Running') return
    this.tick()
    if (!this.owner || this.state.status !== 'Running') return
    if (this.state.phase === 'movement') this.robot.suspend(this.owner, true)
    this.update({ status: 'Paused' }, 'Playback paused')
  }

  resume() {
    if (!this.owner || this.state.status !== 'Paused') return
    this.lastTick = this.clock()
    if (this.state.phase === 'movement') this.robot.suspend(this.owner, false)
    this.update({ status: 'Running' }, 'Playback resumed')
  }

  stop() {
    if (this.owner) this.robot.stop('Teach & Repeat')
  }

  restart() {
    const task = this.state.task
    if (!task || this.state.recording !== 'off') return false
    this.stop()
    return this.play(task, this.origin)
  }

  private finish(status: 'Completed' | 'Stopped' | 'Failed', reason: string) {
    if (this.owner) this.robot.release(this.owner)
    this.owner = undefined
    this.update({ status, delayMs: 0,
      cancellations: this.state.cancellations + (status === 'Stopped' ? 1 : 0),
      errors: this.state.errors + (status === 'Failed' ? 1 : 0),
    }, reason)
    if (this.record) {
      const record: ExecutionRecord = {
        ...this.record,
        endedAt: new Date(Math.max(Date.now(), Date.parse(this.record.startedAt))).toISOString(),
        completedSteps: this.state.completedSteps, completedCycles: this.state.cycles,
        durationMs: Math.round(this.state.elapsedMs),
        status: status === 'Completed' ? 'completed' : status === 'Failed' ? 'failed'
          : reason.startsWith('Superseded') ? 'cancelled' : 'stopped',
        cancellationReason: status === 'Stopped' ? reason : null, error: status === 'Failed' ? reason : null,
      }
      this.record = undefined
      this.lifecycle.forEach((listener) => listener(record))
    }
  }
}
