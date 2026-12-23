import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { SimulationController } from './simulationController'

const RobotContext = createContext<SimulationController | null>(null)

export function RobotProvider({ children }: { children: ReactNode }) {
  const [controller] = useState(() => new SimulationController())

  useEffect(() => {
    let frame = 0
    let previous = 0

    function schedule() {
      const running = controller.getSnapshot().running
      if (!running && frame) {
        cancelAnimationFrame(frame)
        frame = 0
      } else if (running && !frame) {
        previous = performance.now()
        frame = requestAnimationFrame(tick)
      }
    }

    function tick(now: number) {
      controller.advance((now - previous) / 1000)
      previous = now
      frame = controller.getSnapshot().running ? requestAnimationFrame(tick) : 0
    }

    const unsubscribe = controller.subscribe(schedule)
    schedule()
    return () => {
      unsubscribe()
      cancelAnimationFrame(frame)
    }
  }, [controller])

  return <RobotContext.Provider value={controller}>{children}</RobotContext.Provider>
}

export function useRobotController() {
  const controller = useContext(RobotContext)
  if (!controller) throw new Error('RobotProvider is required.')
  return controller
}

export function useRobot() {
  const controller = useRobotController()
  return { controller, state: useSyncExternalStore(controller.subscribe, controller.getSnapshot) }
}
