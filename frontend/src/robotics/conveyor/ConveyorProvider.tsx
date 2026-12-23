import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useRobotController } from '../RobotProvider'
import type { CommandSource } from '../types'
import { ConveyorController, stopSimulation } from './controller'

const Context = createContext<ConveyorController | null>(null)

export function ConveyorProvider({ children }: { children: ReactNode }) {
  const [controller] = useState(() => new ConveyorController())
  useEffect(() => {
    let frame = 0
    let previous = 0

    function schedule() {
      if (controller.getSnapshot().mode !== 'Running') {
        cancelAnimationFrame(frame)
        frame = 0
      } else if (!frame) {
        previous = performance.now()
        frame = requestAnimationFrame(tick)
      }
    }
    function tick(now: number) {
      controller.advance((now - previous) / 1000)
      previous = now
      frame = controller.getSnapshot().mode === 'Running' ? requestAnimationFrame(tick) : 0
    }
    const unsubscribe = controller.subscribe(schedule)
    schedule()
    return () => { unsubscribe(); cancelAnimationFrame(frame) }
  }, [controller])
  return <Context.Provider value={controller}>{children}</Context.Provider>
}

export function useConveyorController() {
  const controller = useContext(Context)
  if (!controller) throw new Error('ConveyorProvider is required.')
  return controller
}

export function useConveyor() {
  const controller = useConveyorController()
  return { controller, state: useSyncExternalStore(controller.subscribe, controller.getSnapshot) }
}

export function useSimulationStop() {
  const robot = useRobotController()
  const conveyor = useConveyorController()
  return (source?: CommandSource) => stopSimulation(robot, conveyor, source)
}
