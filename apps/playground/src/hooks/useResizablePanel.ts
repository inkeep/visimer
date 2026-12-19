import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'

const PANEL_MIN = 340
const CANVAS_MIN = 240
const DEFAULT_SHARE = 0.44
const STEP = 48

type Drag = { pointerId: number; startX: number; startWidth: number; startChosen: number | null; moved: boolean }

export function useResizablePanel(chosen: number | null, onChoose: (width: number | null) => void) {
  const workspaceRef = useRef<HTMLDivElement>(null)
  const [available, setAvailable] = useState(0)
  const [dragging, setDragging] = useState(false)
  const drag = useRef<Drag | null>(null)
  const panelId = useId()
  const labelId = useId()

  useLayoutEffect(() => {
    const workspace = workspaceRef.current
    if (!workspace) return
    const measure = () => setAvailable(workspace.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(workspace)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!dragging) return
    document.body.classList.add('resizing')
    return () => document.body.classList.remove('resizing')
  }, [dragging])

  const max = Math.max(PANEL_MIN, available - CANVAS_MIN)
  const clamp = (width: number) => Math.min(max, Math.max(PANEL_MIN, Math.round(width)))
  const width = clamp(chosen ?? available * DEFAULT_SHARE)

  const resize = (next: number) => {
    const clamped = clamp(next)
    if (clamped !== width) onChoose(clamped)
  }
  const reset = () => onChoose(null)
  const widen = () => resize(width + STEP)
  const narrow = () => resize(width - STEP)
  const whenIdle = (action: () => void) => () => {
    if (!drag.current) action()
  }

  const ownDrag = (e: PointerEvent<HTMLDivElement>) => {
    const current = drag.current
    return current?.pointerId === e.pointerId ? current : null
  }

  const finish = (e: PointerEvent<HTMLDivElement>) => {
    drag.current = null
    setDragging(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
  }

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current || e.button !== 0) return
    e.preventDefault()
    e.currentTarget.focus()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { pointerId: e.pointerId, startX: e.clientX, startWidth: width, startChosen: chosen, moved: false }
    setDragging(true)
  }

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const current = ownDrag(e)
    if (!current) return
    if ((e.buttons & 1) === 0) return finish(e)
    const next = clamp(current.startWidth - (e.clientX - current.startX))
    if (!current.moved && next === current.startWidth) return
    current.moved = true
    onChoose(next)
  }

  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (ownDrag(e)) finish(e)
  }

  const onPointerCancel = (e: PointerEvent<HTMLDivElement>) => {
    const current = ownDrag(e)
    if (!current) return
    onChoose(current.startChosen)
    finish(e)
  }

  const keyActions: Partial<Record<string, () => void>> = {
    ArrowLeft: widen,
    ArrowRight: narrow,
    Home: () => resize(PANEL_MIN),
    End: () => resize(max),
    Enter: reset,
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const action = keyActions[e.key]
    if (!action || drag.current || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    e.preventDefault()
    action()
  }

  return {
    workspaceProps: { ref: workspaceRef, style: { minWidth: PANEL_MIN + CANVAS_MIN } },
    panelProps: { id: panelId, style: { flexBasis: width } },
    labelId,
    widenProps: { onClick: whenIdle(widen), 'aria-disabled': width >= max, 'aria-controls': panelId },
    narrowProps: { onClick: whenIdle(narrow), 'aria-disabled': width <= PANEL_MIN, 'aria-controls': panelId },
    autoProps: { onClick: whenIdle(reset), 'aria-disabled': chosen === null, 'aria-controls': panelId },
    separatorProps: {
      role: 'separator',
      'aria-orientation': 'vertical' as const,
      tabIndex: 0,
      title: 'Drag to resize. Double-click or press Enter to reset.',
      'aria-controls': panelId,
      'aria-labelledby': labelId,
      'aria-valuemin': PANEL_MIN,
      'aria-valuemax': max,
      'aria-valuenow': width,
      'data-dragging': dragging || undefined,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      onLostPointerCapture: onPointerUp,
      onKeyDown,
      onDoubleClick: whenIdle(reset),
    },
  }
}
