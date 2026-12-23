import { lazy, Suspense } from 'react'
import type { ViewportProps } from './SimulatorViewport'

const SimulatorViewport = lazy(() => import('./SimulatorViewport'))

export function SimulationViewport(props: ViewportProps) {
  return (
    <Suspense fallback={<p className="empty-message" role="status">Loading arm viewport…</p>}>
      <SimulatorViewport {...props} />
    </Suspense>
  )
}
