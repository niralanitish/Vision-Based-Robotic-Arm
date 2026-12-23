import { createContext, useContext, useEffect, useState, useSyncExternalStore, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { useRobotController } from '../RobotProvider'
import { TaskExecutor } from './executor'
import { newStep, newTask, taskLimits, type AutomationTask } from './tasks'

const AutomationContext = createContext<{
  executor: TaskExecutor
  draft: AutomationTask
  setDraft: Dispatch<SetStateAction<AutomationTask>>
  revision: number | null
  setRevision: (revision: number | null, taskId?: string) => void
} | null>(null)

export function AutomationProvider({ children }: { children: ReactNode }) {
  const robot = useRobotController()
  const [executor] = useState(() => new TaskExecutor(robot))
  const [draft, setDraft] = useState(() => newTask(robot.config))
  const [revisions, setRevisions] = useState<ReadonlyMap<string, number>>(() => new Map())

  function setRevision(revision: number | null, taskId = draft.id) {
    setRevisions((old) => {
      const next = new Map(old)
      if (revision === null) next.delete(taskId)
      else next.set(taskId, revision)
      return next
    })
  }

  useEffect(() => {
    let timer: number | undefined
    function syncTimer() {
      if (executor.getSnapshot().status === 'Running') {
        timer ??= window.setInterval(() => executor.tick(), 40)
      } else if (timer !== undefined) {
        window.clearInterval(timer)
        timer = undefined
      }
    }
    const unsubscribe = executor.subscribe(syncTimer)
    const unrecord = robot.onCompleted(({ context, pose, speed }) => {
      if (context.source !== 'Manual' || executor.getSnapshot().recording !== 'recording') return
      const step = newStep(pose, speed, 'Move to pose', context.kind === 'Jog' ? 'Recorded jog' : 'Recorded ' + context.kind.toLowerCase())
      setDraft((old) => old.steps.length >= taskLimits.steps ? old : { ...old, steps: [...old.steps, step] })
    })
    syncTimer()
    return () => {
      unsubscribe()
      unrecord()
      window.clearInterval(timer)
    }
  }, [executor, robot])

  return <AutomationContext.Provider value={{ executor, draft, setDraft, revision: revisions.get(draft.id) ?? null, setRevision }}>
    {children}
  </AutomationContext.Provider>
}

export function useAutomationContext() {
  const context = useContext(AutomationContext)
  if (!context) throw new Error('AutomationProvider is required.')
  return context
}

export function useExecution() {
  const { executor } = useAutomationContext()
  return { executor, execution: useSyncExternalStore(executor.subscribe, executor.getSnapshot) }
}
