import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react'
import { getAiStatus, type ProvidersStatus } from '../../api/ai'
import { readVision } from '../../api/vision'
import { useAutonomousController } from '../autonomous/AutonomousProvider'
import { databaseTasks, executionApi, TaskApiError } from '../../api/taskDatabase'
import { useAutomationContext } from '../automation/AutomationProvider'
import { localTaskRepository } from '../automation/repository'
import { useTaskData } from '../automation/TaskDataProvider'
import { useConveyorController } from '../conveyor/ConveyorProvider'
import { useRobotController } from '../RobotProvider'
import { CommandDispatcher, type CommandServices } from './dispatcher'
import type { JointId } from '../types'

const storage = localTaskRepository(() => localStorage)
type Message = { role: 'You' | 'Assistant'; text: string }
const Context = createContext<{
  engine: CommandDispatcher; services: CommandServices; provider?: ProvidersStatus
  messages: Message[]; say: (role: Message['role'], text: string) => void; clear: () => void
  previousJoint: RefObject<JointId | undefined>
} | null>(null)

export function CommandProvider({ children }: { children: ReactNode }) {
  const robot = useRobotController()
  const belt = useConveyorController()
  const { executor } = useAutomationContext()
  const taskData = useTaskData()
  const autonomous = useAutonomousController()
  const currentAutonomous = useRef(autonomous)
  currentAutonomous.current = autonomous
  const fresh = useRef(taskData)
  fresh.current = taskData
  const [provider, setProvider] = useState<ProvidersStatus>()
  const [messages, setMessages] = useState<Message[]>([])
  const previousJoint = useRef<JointId | undefined>(undefined)
  const [services] = useState<CommandServices>(() => ({
    vision: readVision,
    autonomous: () => currentAutonomous.current,
    async list() {
      const { mode, online } = fresh.current
      if (mode === 'browser') return storage.list().tasks.map((task) => ({ task, database: false }))
      if (!online) return []
      return (await databaseTasks.list('', 'recent', 0, 50)).items.map(({ task, revision }) => ({ task, revision, database: true }))
    },
    async get(id) {
      const { mode, online } = fresh.current
      if (mode === 'browser') {
        const task = storage.list().tasks.find((item) => item.id === id)
        return task && { task, database: false }
      }
      if (!online) return undefined
      try {
        const { task, revision } = await databaseTasks.get(id)
        return { task, revision, database: true }
      } catch (error) {
        if (!(error instanceof TaskApiError && error.status === 404)) throw error
      }
    },
    async history() {
      if (!fresh.current.online) return 'SQLite execution history is unavailable while FastAPI is disconnected.'
      const { items } = await executionApi.list('', '', 'recent', 0, 5)
      return items.length ? items.map((entry) => entry.taskName + ' · ' + entry.status + ' · ' + entry.completedCycles + ' completed simulation cycles').join(' | ')
        : 'There are no recorded simulation executions.'
    },
  }))
  const [engine] = useState(() => new CommandDispatcher(robot, belt, executor, services))
  useEffect(() => engine.watchGlobalStop(), [engine])
  useEffect(() => {
    let epoch = engine.getSnapshot().stopEpoch
    return engine.subscribe(() => {
      const next = engine.getSnapshot().stopEpoch
      if (next !== epoch) { previousJoint.current = undefined; epoch = next }
    })
  }, [engine])
  useEffect(() => {
    if (!taskData.online) { setProvider(undefined); return }
    let active = true
    const controller = new AbortController()
    const poll = () => {
      getAiStatus(controller.signal).then((status) => { if (active) setProvider(status) }, (error: Error) => {
        const unavailable = { available: false, connected: null, model: null, detail: error.message }
        if (active) setProvider({ preferred: 'deterministic', gemini: unavailable, ollama: unavailable })
      })
    }
    poll()
    const timer = window.setInterval(poll, 12000)
    return () => { active = false; controller.abort(); window.clearInterval(timer) }
  }, [taskData.online])
  return <Context.Provider value={{ engine, services, provider, messages, previousJoint,
    say: (role, text) => setMessages((old) => [...old, { role, text }].slice(-32)),
    clear: () => { setMessages([]); previousJoint.current = undefined },
  }}>{children}</Context.Provider>
}

export function useCommands() {
  const state = useContext(Context)
  if (!state) throw Error('CommandProvider is required.')
  return state
}

export function useCommandProgress() {
  const { engine } = useCommands()
  return useSyncExternalStore(engine.subscribe, engine.getSnapshot)
}
