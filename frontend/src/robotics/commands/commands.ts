import schema from '../../../../robot_arm_reference/command_schema.json' with { type: 'json' }
import { robotConfig } from '../config.ts'
import { jointIds, type JointId, type JointPositions } from '../types.ts'

export const commandSchema = schema
export type ActionType = keyof typeof schema.actions
export type Source = 'deterministic' | 'ollama' | 'gemini'
export interface CartesianParameters { x: number; y: number; z: number }
export type AutomationParameters = { mode?: 'metal' | 'colour' | 'category' | 'waste' | 'transfer' | 'custom'; cycles: number; destination?: 'A' | 'B' | 'C' | 'Reject' }
export const providerName: Record<Source, string> = { deterministic: 'Deterministic rules', ollama: 'Local Ollama', gemini: 'Gemini AI' }

export function defaultSource(providers?: { preferred: Source; gemini: { available: boolean }; ollama: { available: boolean } }): Source {
  if (providers && providers.preferred !== 'deterministic' && providers[providers.preferred].available) return providers.preferred
  return 'deterministic'
}
type Params<T extends ActionType> = T extends 'MOVE_JOINT' ? { joint: JointId; angle: number }
  : T extends 'MOVE_POSE' ? { pose: JointPositions }
  : T extends 'MOVE_CARTESIAN' | 'SOLVE_CARTESIAN' ? CartesianParameters
  : T extends 'START_AUTONOMOUS' ? AutomationParameters
  : T extends 'SET_ROBOT_SPEED' | 'SET_CONVEYOR_SPEED' ? { speed: number }
  : T extends 'EXECUTE_TASK' ? { taskId: string; cycles?: number }
  : T extends 'REPEAT_PREVIOUS_TASK' ? { cycles?: number }
  : T extends 'FIND_TASK' | 'GET_VISION_OBSERVATIONS' ? { query?: string } : Record<string, never>
export type Action = { [T in ActionType]: { type: T; parameters: Params<T> } }[ActionType]
export interface TaskHint { id: string; name: string }
export interface Proposal { id: string; schemaVersion: 1; source: Source; actions: readonly Action[]; confirmation: boolean; explanation: string }
export const unsupported = 'Physical camera-to-robot calibration, autonomous picking, sorting and hardware control are pending. Physical camera queries are read-only.'
const bounded = (x: unknown, min: number, max: number): x is number => typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max
const object = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)

export function validateActions(input: unknown): Action[] {
  if (!Array.isArray(input) || !input.length || input.length > schema.maxActions) throw Error('Expected one to five supported actions.')
  const actions = input.map((entry): Action => {
    if (!object(entry) || Object.keys(entry).length !== 2 || typeof entry.type !== 'string' || !Object.hasOwn(schema.actions, entry.type) || !object(entry.parameters)) throw Error('Unknown action or malformed parameters.')
    const type = entry.type as ActionType
    const p = entry.parameters
    const spec = schema.actions[type]
    const keys = Object.keys(spec.parameters)
    if (Object.keys(p).some((key) => !keys.includes(key)) || keys.some((key) => !(spec.optional as string[]).includes(key) && !Object.hasOwn(p, key))) throw Error('Unexpected or missing action parameters.')
    if (type === 'MOVE_JOINT') {
      const id = p.joint as JointId
      if (!jointIds.includes(id) || !bounded(p.angle, ...robotConfig.joints[id].limits)) throw Error('Joint target exceeds configured limits or uses an unknown joint.')
    }
    if (type === 'MOVE_POSE') {
      const pose = p.pose
      if (!object(pose) || Object.keys(pose).length !== jointIds.length ||
        jointIds.some((id) => !bounded(pose[id], ...robotConfig.joints[id].limits))) throw Error('Supply all five joint angles within their configured limits.')
    }
    if (type === 'SET_ROBOT_SPEED' || type === 'SET_CONVEYOR_SPEED') {
      const { min, max } = type === 'SET_ROBOT_SPEED' ? robotConfig.speed : schema.conveyorSpeed
      if (!bounded(p.speed, min, max)) throw Error('Speed must be between ' + min + ' and ' + max + '.')
    }
    if ((type === 'MOVE_CARTESIAN' || type === 'SOLVE_CARTESIAN') &&
      !['x', 'y', 'z'].every((axis) => bounded(p[axis], -schema.cartesianCoordinateLimit, schema.cartesianCoordinateLimit))) {
      throw Error('Provide finite Cartesian X, Y and Z coordinates in millimeters within ±1000.')
    }
    if (Object.hasOwn(p, 'cycles') && (!bounded(p.cycles, 1, 100) || !Number.isInteger(p.cycles))) throw Error('Repeat count must be a whole number from 1 to 100.')
    if (type === 'START_AUTONOMOUS' && (!bounded(p.cycles, 1, 20) ||
      (p.mode !== undefined && !['metal', 'colour', 'category', 'waste', 'transfer', 'custom'].includes(String(p.mode))) ||
      (p.destination !== undefined && (p.mode !== 'transfer' || !['A', 'B', 'C', 'Reject'].includes(String(p.destination)))))) {
      throw Error('Autonomous AI runs require valid rules and a bounded count of 1–20.')
    }
    if (type === 'EXECUTE_TASK' && (typeof p.taskId !== 'string' || !p.taskId.length || p.taskId.length > 100)) throw Error('Invalid saved task identifier.')
    if (Object.hasOwn(p, 'query') && (typeof p.query !== 'string' || p.query.length > 120)) throw Error('Invalid text query.')
    return { type, parameters: structuredClone(p) } as Action
  })
  if (actions.length > 1 && actions.some(({ type }) => ['GLOBAL_SIMULATION_STOP', 'CLARIFICATION_REQUIRED', 'UNSUPPORTED_COMMAND', 'REPEAT_PREVIOUS_TASK'].includes(type))) throw Error('Global stop, repeat previous, clarification, and unsupported actions must stand alone.')
  if (actions.some(({ type }) => type === 'GET_CAMERA_STATUS' || type === 'GET_VISION_OBSERVATIONS') &&
      actions.some(({ type }) => schema.actions[type].confirmation)) throw Error('Camera queries cannot include motion or state changes.')
  if (actions.length > 1 && actions.some(({ type }) => type === 'MOVE_CARTESIAN')) throw Error('Cartesian movement requires its own confirmation.')
  if (actions.length > 1 && actions.some(({ type }) => ['START_AUTONOMOUS', 'PAUSE_AUTONOMOUS', 'RESUME_AUTONOMOUS'].includes(type))) throw Error('Autonomous controls require their own confirmation.')
  return actions
}

export function makeProposal(input: unknown, source: Source, explanation: string): Proposal {
  const actions = validateActions(input)
  return { id: crypto.randomUUID(), schemaVersion: 1, source, actions, explanation,
    confirmation: actions.some(({ type }) => schema.actions[type].confirmation) }
}

export function describe(action: Action, tasks: readonly TaskHint[] = []) {
  const label = schema.actions[action.type].summary
  switch (action.type) {
    case 'MOVE_CARTESIAN': case 'SOLVE_CARTESIAN': {
      const { x, y, z } = action.parameters
      return label + ' · X ' + x + ', Y ' + y + ', Z ' + z + ' mm'
    }
    case 'MOVE_JOINT': return robotConfig.joints[action.parameters.joint].label + ' → ' + action.parameters.angle + '°'
    case 'MOVE_POSE': return label + ' · ' + jointIds.map((id) => id + ' ' + action.parameters.pose[id] + '°').join(', ')
    case 'SET_CONVEYOR_SPEED': return label + ' → ' + action.parameters.speed + ' mm/s'
    case 'SET_ROBOT_SPEED': return label + ' → ' + action.parameters.speed + '°/s'
    case 'EXECUTE_TASK': return label + ' · ' + (tasks.find(({ id }) => id === action.parameters.taskId)?.name ?? action.parameters.taskId)
      + ' · ' + (action.parameters.cycles ?? 'saved') + ' cycles'
    default: return label
  }
}
