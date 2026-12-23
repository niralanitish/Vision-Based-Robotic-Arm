import type { ReactNode } from 'react'
import { Icon, type IconName } from './Icon'

interface PanelProps {
  title: string
  icon: IconName
  extra?: ReactNode
  children: ReactNode
  className?: string
}

export function Panel({ title, icon, extra, children, className = '' }: PanelProps) {
  return (
    <section className={`panel ${className}`} aria-label={title}>
      <div className="panel-header">
        <h2><Icon name={icon} size={17} />{title}</h2>
        {extra}
      </div>
      {children}
    </section>
  )
}

export function Badge({ children, tone = 'muted', dot = false }: {
  children: ReactNode
  tone?: 'muted' | 'accent' | 'positive' | 'warning'
  dot?: boolean
}) {
  return <span className="badge" data-tone={tone}>{dot && <span className="status-dot" />}{children}</span>
}
