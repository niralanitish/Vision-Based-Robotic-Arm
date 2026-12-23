import { robotConfig, type RobotConfig } from '../config.ts'
import { jointIds, type JointPositions } from '../types.ts'
import constraints from '../../../../robot_arm_reference/controller_constraints.json' with { type: 'json' }

export const stepTypes = ['Move to pose', 'Open gripper', 'Close gripper', 'Wait', 'Home'] as const
export type StepType = typeof stepTypes[number]
export type Repeat = { mode: 'single' | 'continuous' } | { mode: 'fixed'; count: number }
export interface TaskStep {
  id: string
  name: string
  type: StepType
  pose: JointPositions
  speed: number
  delayMs: number
  description?: string
}
export interface AutomationTask {
  schemaVersion: 1
  id: string
  name: string
  description: string
  category?: string
  createdAt: string
  updatedAt: string
  steps: TaskStep[]
  defaultSpeed: number
  repeat: Repeat
}

export const taskLimits = constraints.taskLimits
const id = () => crypto.randomUUID()

function invalid(reason: string): never { throw new Error(reason) }
function object(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) invalid('Expected an object.')
  return value as Record<string, unknown>
}
function valueText(value: unknown, label: string, max: number, optional = false): string {
  if (typeof value !== 'string' || value.length > max || (!optional && !value.trim())) invalid(label + ' is invalid.')
  return value.trim()
}
function identifier(value: unknown, label: string) {
  const id = valueText(value, label, 100)
  if (/[\/\\?#]/.test(id) || id === '.' || id === '..') invalid(label + ' must be safe to use in URLs.')
  return id
}
function number(value: unknown, label: string, min: number, max: number, integer = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    invalid(label + ' must be ' + min + '–' + max + (integer ? ' (whole number).' : '.'))
  }
  return value
}
export function validateStep(input: unknown, config: RobotConfig = robotConfig): TaskStep {
  const step = object(input)
  const type = step.type as StepType
  if (!constraints.stepTypes.includes(type)) invalid('Unknown step type.')
  const values = object(step.pose)
  if (Object.keys(values).length !== jointIds.length) invalid('Enter all five joint positions.')
  const pose = Object.fromEntries(jointIds.map((joint) => [joint, number(values[joint], config.joints[joint].label, ...config.joints[joint].limits)])) as JointPositions
  return {
    id: identifier(step.id, 'Step ID'), name: valueText(step.name, 'Step name', taskLimits.name), type, pose,
    speed: number(step.speed, 'Step speed', config.speed.min, config.speed.max),
    delayMs: number(step.delayMs, 'Delay in milliseconds', 0, taskLimits.delayMs, true),
    description: step.description === undefined ? undefined : valueText(step.description, 'Step description', taskLimits.description, true),
  }
}
export function validateTask(input: unknown, config: RobotConfig = robotConfig): AutomationTask {
  const task = object(input)
  if (task.schemaVersion !== 1) invalid('Unsupported task schema version.')
  if (!Array.isArray(task.steps) || !task.steps.length || task.steps.length > taskLimits.steps) invalid('A task needs 1–100 steps.')
  const steps = task.steps.map((step) => validateStep(step, config))
  if (new Set(steps.map((step) => step.id)).size !== steps.length) invalid('Step IDs must be unique.')
  const repeat = object(task.repeat)
  let validRepeat: Repeat
  if (repeat.mode === 'fixed') validRepeat = { mode: 'fixed', count: number(repeat.count, 'Repeat count', 1, taskLimits.repeat, true) }
  else if (repeat.mode === 'single' || repeat.mode === 'continuous') validRepeat = { mode: repeat.mode }
  else invalid('Unknown repeat mode.')
  const date = (value: unknown, label: string) => {
    const date = valueText(value, label, 40)
    if (!Number.isFinite(Date.parse(date))) invalid(label + ' is invalid.')
    return new Date(date).toISOString()
  }
  return {
    schemaVersion: 1, id: identifier(task.id, 'Task ID'), name: valueText(task.name, 'Task name', taskLimits.name),
    description: valueText(task.description, 'Task description', taskLimits.description, true),
    category: valueText(task.category ?? '', 'Category', 80, true),
    createdAt: date(task.createdAt, 'Creation timestamp'), updatedAt: date(task.updatedAt, 'Modification timestamp'),
    steps, defaultSpeed: number(task.defaultSpeed, 'Default speed', config.speed.min, config.speed.max), repeat: validRepeat,
  }
}

export function newTask(config: RobotConfig = robotConfig): AutomationTask {
  const now = new Date().toISOString()
  return { schemaVersion: 1, id: id(), name: 'Untitled task', description: '', category: '', createdAt: now, updatedAt: now,
    steps: [], defaultSpeed: config.speed.default, repeat: { mode: 'single' } }
}

export function newStep(pose: JointPositions, speed: number, type: StepType = 'Move to pose', name: string = type): TaskStep {
  return { id: id(), name, type, pose: { ...pose }, speed, delayMs: type === 'Wait' ? 500 : 0 }
}

export function stepTarget(step: TaskStep, current: JointPositions, config: RobotConfig = robotConfig): JointPositions {
  switch (step.type) {
    case 'Home': return config.home
    case 'Open gripper': return { ...current, gripper: config.joints.gripper.limits[1] }
    case 'Close gripper': return { ...current, gripper: config.joints.gripper.limits[0] }
    case 'Wait': return current
    default: return step.pose
  }
}

export function totalCycles(repeat: Repeat) {
  return repeat.mode === 'continuous' ? null : repeat.mode === 'fixed' ? repeat.count : 1
}

export function estimateDuration(task: AutomationTask, current: JointPositions, config: RobotConfig = robotConfig) {
  const cycles = totalCycles(task.repeat)
  let total = 0
  let pose = current
  for (let i = 0; i < (cycles ?? 1); i++) {
    for (const step of task.steps) {
      const target = stepTarget(step, pose, config)
      total += 1000 * Math.max(...jointIds.map((joint) => Math.abs(target[joint] - pose[joint]))) / step.speed + step.delayMs
      pose = target
    }
  }
  return total
}

export function sampleTask(config: RobotConfig = robotConfig): AutomationTask {
  const task = newTask(config)
  const make = (type: StepType, name: string, pose = config.home) => newStep(pose, task.defaultSpeed, type, name)
  return { ...task, name: 'Simulated movement demonstration',
    description: 'Joint and gripper choreography for simulation. No object is attached.',
    steps: [
      make('Home', 'Start at home'), make('Open gripper', 'Open jaws'),
      make('Move to pose', 'Approach sample location', config.demo[0]),
      make('Close gripper', 'Close jaws'), make('Move to pose', 'Lift and turn', config.demo[2]),
      make('Open gripper', 'Open at sample placement'), make('Home', 'Return home'),
    ] }
}
