import { useEffect, useRef, useState } from 'react'
import { checkBackend, healthUrl } from '../api/health'
import { Icon } from './Icon'

type Connection = 'Connected' | 'Disconnected'

export interface ActivityEvent {
  id: number
  time: Date
  message: string
  tone: 'positive' | 'warning'
}

export function useBackendConnection() {
  const [connection, setConnection] = useState<Connection>()
  const [checking, setChecking] = useState(true)
  const [events, setEvents] = useState<ActivityEvent[]>([])
  const previous = useRef<Connection>(undefined)
  const nextEvent = useRef(0)
  const refresh = useRef<() => void>(() => {})

  useEffect(() => {
    let active = true
    let request: AbortController | undefined

    async function run() {
      if (request) return
      request = new AbortController()
      const controller = request
      const timeout = window.setTimeout(() => controller.abort(), 5000)
      setChecking(true)

      let result: Connection
      try {
        await checkBackend(controller.signal)
        result = 'Connected'
      } catch {
        result = 'Disconnected'
      } finally {
        window.clearTimeout(timeout)
        request = undefined
      }

      if (!active) return
      setConnection(result)
      setChecking(false)

      if (result !== previous.current) {
        const event: ActivityEvent = {
          id: nextEvent.current++,
          time: new Date(),
          message: result === 'Connected' ? 'Backend connection established' : 'Backend unavailable',
          tone: result === 'Connected' ? 'positive' : 'warning',
        }
        previous.current = result
        setEvents((current) => [event, ...current].slice(0, 20))
      }
    }

    refresh.current = run
    void run()
    const poll = window.setInterval(run, 10000)
    return () => {
      active = false
      window.clearInterval(poll)
      request?.abort()
    }
  }, [])

  return { connection, checking, events, retry: () => refresh.current() }
}

export function BackendStatus({ connection, checking, retry }: ReturnType<typeof useBackendConnection>) {
  return (
    <div className="backend-status">
      <span className="badge" data-tone={connection === 'Connected' ? 'positive' : connection ? 'warning' : 'muted'}
        role="status" title={healthUrl}>
        <span className="status-dot" />
        <span>Backend <strong>{connection ?? 'Checking'}</strong></span>
      </span>
      <button className="icon-button compact" type="button" onClick={retry} disabled={checking}
        title="Check backend connection" aria-label="Check backend connection">
        <Icon name="refresh" size={15} />
      </button>
    </div>
  )
}
