import { useEffect, useRef, useState } from 'react'
import { useRobotController } from '../../robotics/RobotProvider'
import type { JointId } from '../../robotics/types'

export function useJog() {
  const controller = useRobotController()
  const held = useRef<{ owner: string; token: symbol } | null>(null)
  const [active, setActive] = useState<string | null>(null)

  function release(owner: string | null, reason: string) {
    const jog = held.current
    if (!jog || (owner !== null && jog.owner !== owner)) return
    held.current = null
    setActive(null)
    controller.releaseJog(jog.token, reason, reason === 'Jog released' || reason === 'Jog key released')
  }

  useEffect(() => {
    function cancel() {
      const jog = held.current
      if (!jog) return
      held.current = null
      setActive(null)
      controller.releaseJog(jog.token, 'Focus lost or workspace left')
    }
    function visibility() {
      if (document.hidden) cancel()
    }
    window.addEventListener('blur', cancel)
    window.addEventListener('hashchange', cancel)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      window.removeEventListener('blur', cancel)
      window.removeEventListener('hashchange', cancel)
      document.removeEventListener('visibilitychange', visibility)
      const jog = held.current
      held.current = null
      if (jog) controller.releaseJog(jog.token, 'Workspace left')
    }
  }, [controller])

  function start(owner: string, joint: JointId, direction: 1 | -1) {
    if (held.current) return
    const token = Symbol(owner)
    if (controller.startJog(joint, direction, token).ok) {
      held.current = { owner, token }
      setActive(owner)
    }
  }

  return { start, release, active }
}
