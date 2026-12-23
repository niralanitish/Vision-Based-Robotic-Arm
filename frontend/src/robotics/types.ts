export const jointIds = ['base', 'shoulder', 'elbow', 'wrist', 'gripper'] as const

export type JointId = typeof jointIds[number]
export type JointPositions = Readonly<Record<JointId, number>>
export type Vector = readonly [number, number, number]

export interface JointConfig {
  label: string
  /** Joint center relative to its parent in millimeters. */
  pivot: Vector
  axis: Vector
  direction: 1 | -1
  rotationOffsetDeg: number
  /** Provisional servo-angle offset for a future calibrated adapter. */
  servoOffsetDeg: number
  servoDirection: 1 | -1
  servoCalibrationLimits: readonly [number, number] | null
  limits: readonly [number, number]
}

export interface RobotCommand {
  targets: Partial<JointPositions>
  context?: CommandContext
  owner?: symbol
  speed?: number
}

export type CommandResult = { ok: true } | { ok: false; reason: string }

export interface RobotController {
  command(command: RobotCommand): CommandResult
  setSpeed(speed: number): CommandResult
  home(source?: CommandSource): CommandResult
  stop(source?: CommandSource): void
}

export interface RobotState {
  commanded: JointPositions
  current: JointPositions
  target: JointPositions
  speed: number
  running: boolean
  demo: boolean
  jogging: JointId | null
  source: CommandSource | null
  stopped: boolean
  lastError: string | null
  history: readonly CommandEvent[]
}
export type CommandSource = 'Manual' | 'Simulator' | 'Teach & Repeat' | 'AI' | 'Autonomous'
export type CommandKind = 'Joint target' | 'Cartesian target' | 'Fine adjustment' | 'Jog' | 'Custom pose' | 'Home' | 'Open gripper' | 'Close gripper' | 'Stop' | 'Speed' | 'Demonstration' | 'Task step'

export interface CommandContext {
  source: CommandSource
  kind: CommandKind
  requestId?: string
}

export interface CommandEvent extends CommandContext {
  id: number
  time: number
  requested: string
  status: 'Accepted' | 'Completed' | 'Cancelled' | 'Rejected'
  detail?: string
}
