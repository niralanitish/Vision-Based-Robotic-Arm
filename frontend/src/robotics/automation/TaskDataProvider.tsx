import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { executionApi } from '../../api/taskDatabase'
import { ExecutionOutbox } from './outbox'
import { useAutomationContext } from './AutomationProvider'

export type StorageMode = 'database' | 'browser'
interface TaskData {
  mode: StorageMode
  setMode: (mode: StorageMode) => void
  online: boolean
  generation: number
  refresh: () => void
  pending: number
  warning: string
  retry: () => void
}

const Context = createContext<TaskData | null>(null)

export function TaskDataProvider({ online, children }: { online: boolean; children: ReactNode }) {
  const { executor } = useAutomationContext()
  const [mode, setMode] = useState<StorageMode>('database')
  const [generation, setGeneration] = useState(0)
  const [queue, setQueue] = useState({ pending: 0, warning: '' })
  const [outbox] = useState(() => new ExecutionOutbox(() => localStorage, executionApi.put, (state) => {
    setQueue(state)
    if (state.synced) setGeneration((value) => value + 1)
  }))

  useEffect(() => {
    setQueue(outbox.snapshot())
    return executor.onLifecycle((record) => {
      outbox.enqueue(record)
      if (online) void outbox.flush()
    })
  }, [executor, online, outbox])

  return <Context.Provider value={{ mode, setMode, online, generation,
    refresh: () => setGeneration((value) => value + 1), pending: queue.pending, warning: queue.warning,
    retry: () => { void outbox.flush() },
  }}>{children}</Context.Provider>
}

export function useTaskData() {
  const context = useContext(Context)
  if (!context) throw new Error('TaskDataProvider is required.')
  return context
}
