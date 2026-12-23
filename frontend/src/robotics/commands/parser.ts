import { commandSchema, makeProposal, unsupported, type Action, type ActionType, type TaskHint } from './commands.ts'
import type { JointId } from '../types.ts'

const exact: Record<string, ActionType> = {
  home: 'HOME', 'go home': 'HOME', 'return home': 'HOME',
  'stop everything': 'GLOBAL_SIMULATION_STOP', 'global simulation stop': 'GLOBAL_SIMULATION_STOP', 'stop all operations': 'GLOBAL_SIMULATION_STOP',
  'open gripper': 'OPEN_GRIPPER', 'close gripper': 'CLOSE_GRIPPER',
  'start conveyor': 'START_CONVEYOR', 'stop conveyor': 'STOP_CONVEYOR', 'pause conveyor': 'PAUSE_CONVEYOR', 'resume conveyor': 'RESUME_CONVEYOR',
  'pause task': 'PAUSE_TASK', 'pause current task': 'PAUSE_TASK',
  'resume task': 'RESUME_TASK', 'resume current task': 'RESUME_TASK', 'stop task': 'STOP_TASK', 'stop running task': 'STOP_TASK',
  'robot status': 'GET_ROBOT_STATUS', 'tcp position': 'GET_ROBOT_STATUS',
  'conveyor status': 'GET_CONVEYOR_STATUS', 'is conveyor running': 'GET_CONVEYOR_STATUS', 'what is conveyor speed': 'GET_CONVEYOR_STATUS',
  'is there an object at picking station': 'GET_SENSOR_STATUS', 'is a metal signal active': 'GET_SENSOR_STATUS',
  'what is ultrasonic distance': 'GET_SENSOR_STATUS', 'sensor status': 'GET_SENSOR_STATUS',
  'how many objects have reached picking station': 'GET_SENSOR_STATUS', 'how many objects have passed metal sensor': 'GET_SENSOR_STATUS',
  'task status': 'GET_TASK_STATUS', 'show my saved tasks': 'FIND_TASK', 'show saved tasks': 'FIND_TASK',
  'execution history': 'GET_EXECUTION_HISTORY', 'show last execution result': 'GET_EXECUTION_HISTORY',
  'is camera running': 'GET_CAMERA_STATUS', 'camera status': 'GET_CAMERA_STATUS',
  'what objects can you see': 'GET_VISION_OBSERVATIONS', 'show latest detected objects': 'GET_VISION_OBSERVATIONS',
  'what is current gripper position': 'GET_CARTESIAN_STATUS', 'what is maximum reachable height': 'GET_CARTESIAN_STATUS',
  'show estimated position error': 'GET_CARTESIAN_STATUS', 'calculate joint angles required to reach this target': 'GET_CARTESIAN_STATUS',
  'preview a movement to virtual picking station': 'PREVIEW_STATION',
  'show current sorting status': 'GET_AUTONOMOUS_STATUS', 'how many objects have been sorted': 'GET_AUTONOMOUS_STATUS',
  'pause automation': 'PAUSE_AUTONOMOUS', 'resume automation': 'RESUME_AUTONOMOUS',
  'repeat previous task': 'REPEAT_PREVIOUS_TASK', 'repeat previous operation': 'REPEAT_PREVIOUS_TASK',
}
const counts: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 }
const normalization = (text: string) => text.toLowerCase().trim().replace(/[.!?]+$/, '').replace(/\bthe\s+/g, '').replace(/\s+/g, ' ')
const empty = (type: ActionType) => ({ type, parameters: {} } as Action)
export const isImmediateStop = (text: string) => exact[normalization(text)] === 'GLOBAL_SIMULATION_STOP'

export function interpretDeterministic(instruction: string, tasks: readonly TaskHint[], previousJoint?: JointId) {
  const clean = instruction.trim()
  if (!clean || clean.length > commandSchema.maxInstruction) throw Error('Enter a command up to 600 characters.')
  const actions: Action[] = []
  const autonomy = normalization(clean)
  if (['start metal sorting', 'separate metallic and non-metallic objects'].includes(autonomy)) {
    return makeProposal([{ type: 'START_AUTONOMOUS', parameters: { mode: 'metal', cycles: 1 } }], 'deterministic', 'Bounded virtual metal sorting.')
  }
  if (/^sort virtual objects by colou?r$/.test(autonomy)) {
    return makeProposal([{ type: 'START_AUTONOMOUS', parameters: { mode: 'colour', cycles: 1 } }], 'deterministic', 'Bounded virtual colour sorting.')
  }
  const transfer = autonomy.match(/^transfer next conveyor object to box ([abc])$/)
  if (transfer) {
    return makeProposal([{ type: 'START_AUTONOMOUS', parameters: { mode: 'transfer', cycles: 1, destination: transfer[1].toUpperCase() as 'A' | 'B' | 'C' } }], 'deterministic', 'Bounded virtual transfer.')
  }
  const batch = autonomy.match(/^process next (\w+) objects?$/)
  if (batch) {
    return makeProposal([{ type: 'START_AUTONOMOUS', parameters: { cycles: counts[batch[1]] ?? Number(batch[1]) } }], 'deterministic', 'Bounded virtual automation using configured rules.')
  }
  const cartesian = normalization(clean).replaceAll('−', '-')
  const pairs = Array.from(cartesian.matchAll(/\b([xyz])\s*[:=]?\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))(?![\w.])/g),
    (match) => [match[1], Number(match[2])] as const)
  const axes = Object.fromEntries(pairs)
  if (pairs.length === 3 && Object.keys(axes).length === 3 && !/\b(camera|webcam|images?|photos?|pixels?|detected|pick|grab|sort|and|then)\b/.test(cartesian)) {
    const parameters = { x: axes.x, y: axes.y, z: axes.z }
    if (/^(?:please )?(?:move|position)\b/.test(cartesian)) return makeProposal([{ type: 'MOVE_CARTESIAN', parameters }], 'deterministic', 'Cartesian coordinates in robot millimeters.')
    if (/^(?:can|solve|calculate|check|preview)\b/.test(cartesian)) return makeProposal([{ type: 'SOLVE_CARTESIAN', parameters }], 'deterministic', 'Read-only deterministic IK.')
  }
  let jointReference = previousJoint
  const clarify = (message: string) => makeProposal([empty('CLARIFICATION_REQUIRED')], 'deterministic', message)
  for (const fragment of clean.split(/\s*(?:,\s*(?:then\s+)?|;\s*|\s+then\s+|\s+and\s+(?=(?:open|close|move|rotate|set|start|stop|pause|resume)\b))\s*/i)) {
    const text = normalization(fragment).replace(/^(?:please |now )+/, '')
    if (Object.hasOwn(exact, text)) { actions.push(empty(exact[text])); continue }
    const motion = text.match(/^(?:move|rotate|set) (base|shoulder|elbow|wrist|gripper|it) to (-?\d+(?:\.\d+)?)\s*(?:degrees?|°)?$/)
    if (motion) {
      const joint = motion[1] === 'it' ? jointReference : motion[1] as JointId
      if (!joint) return clarify('Which joint should move?')
      actions.push({ type: 'MOVE_JOINT', parameters: { joint, angle: Number(motion[2]) } })
      jointReference = joint
      continue
    }
    const speed = text.match(/^set (robot|arm|conveyor|belt) speed to (\d+(?:\.\d+)?)\s*(?:degrees per second|°\/s|mm\/s)?$/)
    if (speed) {
      actions.push({ type: ['robot', 'arm'].includes(speed[1]) ? 'SET_ROBOT_SPEED' : 'SET_CONVEYOR_SPEED', parameters: { speed: Number(speed[2]) } })
      continue
    }
    const run = fragment.trim().match(/^(?:execute|run)\s+(?:task\s+)?(.+?)(?:\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+times?)?[.!?]?$/i)
    if (run) {
      const query = run[1].replace(/^["']|["']$/g, '').trim().toLowerCase()
      const match = tasks.filter((task) => task.id.toLowerCase() === query || task.name.trim().toLowerCase() === query)
      if (match.length !== 1) {
        const similar = tasks.filter(({ name }) => name.toLowerCase().includes(query)).slice(0, 8)
        return clarify(match.length > 1 ? 'Multiple tasks match. Specify a task ID: ' + match.map((task) => task.id).join(', ')
          : 'No exact task match. ' + (similar.length ? 'Choose ' + similar.map(({ name }) => name).join(', ') + '.' : 'Check the selected repository.'))
      }
      actions.push({ type: 'EXECUTE_TASK', parameters: {
        taskId: match[0].id, ...(run[2] ? { cycles: counts[run[2].toLowerCase()] ?? Number(run[2]) } : {}),
      } })
      continue
    }
    const find = fragment.trim().match(/^find\s+(?:task\s+)?(.+?)\s*$/i)
    if (find) { actions.push({ type: 'FIND_TASK', parameters: { query: find[1] } }); continue }
    if (/\b(pick|sort|camera|cartesian|classif\w*|hardware|pwm|esp32|shell|script|sql|python)\b/.test(text)) {
      return makeProposal([empty('UNSUPPORTED_COMMAND')], 'deterministic', unsupported)
    }
    return clarify('This instruction did not match the deterministic command rules. Try a suggested command or Local LLM mode.')
  }
  return makeProposal(actions, 'deterministic', 'Matched the built-in deterministic command rules.')
}
