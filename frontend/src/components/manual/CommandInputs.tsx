import { useRef, useState } from 'react'

interface RangeProps {
  id?: string
  label: string
  min: number
  max: number
  step: number
  value: number
  onCommit: (value: number) => void
  onPreview?: (value: number | null) => void
}

const rangeKeys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']

export function CommandRange({ id, label, min, max, step, value, onCommit, onPreview }: RangeProps) {
  const drag = useRef<number | null>(null)
  const pointer = useRef<number | null>(null)
  const key = useRef<string | null>(null)
  const [draft, setDraft] = useState<number | null>(null)

  function finish(commit: boolean) {
    const next = drag.current
    drag.current = null
    pointer.current = null
    key.current = null
    setDraft(null)
    onPreview?.(null)
    if (commit && next !== null && next !== value) onCommit(next)
  }

  function previewPointer(input: HTMLInputElement, clientX: number) {
    const { left, width } = input.getBoundingClientRect()
    const fraction = Math.max(0, Math.min(1, (clientX - left - 8) / Math.max(1, width - 16)))
    const next = Number(Math.min(max, min + Math.round(fraction * (max - min) / step) * step).toFixed(8))
    drag.current = next
    setDraft(next)
    onPreview?.(next)
  }

  return <input id={id} type="range" aria-label={label} min={min} max={max} step={step} value={draft ?? value}
    onPointerDown={(event) => {
      if (!event.isPrimary || event.button !== 0) return
      event.preventDefault()
      event.currentTarget.focus({ preventScroll: true })
      pointer.current = event.pointerId
      event.currentTarget.setPointerCapture(event.pointerId)
      previewPointer(event.currentTarget, event.clientX)
    }}
    onPointerMove={(event) => {
      if (event.pointerId === pointer.current) previewPointer(event.currentTarget, event.clientX)
    }}
    onChange={(event) => {
      const next = event.currentTarget.valueAsNumber
      if (pointer.current === null && key.current === null) onCommit(next)
      else {
        drag.current = next
        setDraft(next)
        onPreview?.(next)
      }
    }}
    onPointerUp={(event) => {
      if (event.pointerId !== pointer.current) return
      previewPointer(event.currentTarget, event.clientX)
      finish(true)
    }}
    onPointerCancel={() => finish(false)}
    onLostPointerCapture={() => finish(false)}
    onBlur={() => finish(false)}
    onKeyDown={(event) => {
      if (event.key === 'Escape') finish(false)
      else if (!event.altKey && !event.ctrlKey && !event.metaKey && rangeKeys.includes(event.key)) key.current ??= event.key
    }}
    onKeyUp={(event) => { if (event.key === key.current) finish(true) }} />
}

export function AngleInput({ label, value, min, max, onCommit }: {
  label: string; value: number; min: number; max: number; onCommit: (angle: number) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const dirty = useRef(false)
  return <input type="number" aria-label={label} min={min} max={max} step="any"
    value={draft ?? Number(value.toFixed(3))}
    onChange={(event) => { dirty.current = true; setDraft(event.currentTarget.value) }}
    onBlur={(event) => {
      if (dirty.current) onCommit(event.currentTarget.valueAsNumber)
      dirty.current = false
      setDraft(null)
    }}
    onKeyDown={(event) => {
      if (event.key === 'Enter') event.currentTarget.blur()
      if (event.key === 'Escape') {
        dirty.current = false
        setDraft(null)
      }
    }} />
}
