import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useRobotController } from '../RobotProvider'
import { useConveyorController } from '../conveyor/ConveyorProvider'
import { useAutomationContext } from '../automation/AutomationProvider'
import type { AutonomousController } from './controller'

const Context = createContext<AutonomousController | null>(null)
const subscribeEmpty = () => () => {}
const empty = () => null

export function AutonomousProvider({ children }: { children: ReactNode }) {
  const robot = useRobotController()
  const belt = useConveyorController()
  const { executor } = useAutomationContext()
  const [controller, setController] = useState<AutonomousController | null>(null)
  useEffect(() => {
    let closed = false
    let disconnect = () => {}
    void import('./controller').then(({ AutonomousController }) => {
      if (closed) return
      const engine = new AutonomousController(robot, belt, () => executor.getSnapshot().recording !== 'off')
      disconnect = engine.connect()
      setController(engine)
    })
    return () => { closed = true; disconnect() }
  }, [robot, belt, executor])
  return <Context.Provider value={controller}>{children}</Context.Provider>
}
export const useAutonomousController = () => useContext(Context)

export function useAutonomous() {
  const controller = useAutonomousController()
  const state = useSyncExternalStore(controller?.subscribe ?? subscribeEmpty, controller?.getSnapshot ?? empty)
  return { controller, state }
}
