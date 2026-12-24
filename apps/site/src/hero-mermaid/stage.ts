import { advance, click, opening, settled, type Act } from './acts'
import type { Shape } from './figures'
import { clamp, type Point } from './geometry'
import { paint, seatFor, STAGE } from './scene'

const SVG = 'http://www.w3.org/2000/svg'
const FACE_HEIGHT = 200
const STILL_POSE_SECONDS = 1.75
const STILL_POSE_MS = 2400
const LONGEST_STEP = 0.1

const attributes = (shape: Shape): Record<string, string> =>
  shape.kind === 'label'
    ? {
        x: shape.at[0].toFixed(1),
        y: (shape.at[1] + shape.size * 0.35).toFixed(1),
        transform: `rotate(${shape.deg.toFixed(1)} ${shape.at[0].toFixed(1)} ${shape.at[1].toFixed(1)})`,
        'font-size': String(shape.size),
      }
    : {
        d: shape.d,
        fill: shape.fill ?? 'none',
        stroke: shape.stroke ?? 'none',
        'stroke-width': (shape.width ?? 0).toFixed(1),
        opacity: String(shape.opacity ?? 1),
        transform: shape.transform ?? '',
      }

function painter(group: SVGGElement) {
  const nodes: { element: SVGElement; kind: Shape['kind']; set: Record<string, string>; text: string }[] = []
  return (shapes: Shape[]) => {
    shapes.forEach((shape, i) => {
      let node = nodes[i]
      if (node?.kind !== shape.kind) {
        const element = document.createElementNS(SVG, shape.kind === 'label' ? 'text' : 'path')
        if (node) node.element.replaceWith(element)
        else group.append(element)
        node = nodes[i] = { element, kind: shape.kind, set: {}, text: '' }
      }
      for (const [name, value] of Object.entries(attributes(shape))) {
        if (node.set[name] === value) continue
        node.element.setAttribute(name, value)
        node.set[name] = value
      }
      if (shape.kind === 'label' && node.text !== shape.text) node.element.textContent = node.text = shape.text
    })
    for (const node of nodes.splice(shapes.length)) node.element.remove()
  }
}

export interface Stage {
  click(): boolean
  setPaused(paused: boolean): void
  destroy(): void
}

interface StageOptions {
  svg: SVGSVGElement
  behindLedge: SVGGElement
  front: SVGGElement
  editor: Element | null
  reducedMotion: boolean
  onPlayingChange(playing: boolean): void
}

export function createStage({ svg, behindLedge, front, editor, reducedMotion, onPlayingChange }: StageOptions): Stage {
  const paintBehind = painter(behindLedge)
  const paintFront = painter(front)
  const listeners = new AbortController()
  let act = reducedMotion ? settled : opening
  let gaze: Point = [0, 0]
  let looking: Point = [0, 0]
  let paused = false
  let reacting = false
  let visible = false
  let pointerInEditor = false
  let focusInEditor = false
  let request = 0
  let last = 0
  let stillTimer = 0
  let seat = seatFor(Infinity)

  const chooseSeat = () => {
    const box = svg.getBoundingClientRect()
    seat = seatFor(((document.documentElement.clientWidth - box.left) / box.width) * STAGE.width - STAGE.cliff)
  }

  const draw = () => {
    const frame = paint(act, gaze, seat)
    paintBehind(frame.behindLedge)
    paintFront(frame.front)
    svg.dataset.act = act.name
  }

  const tick = (now: number) => {
    const seconds = Math.min(LONGEST_STEP, (now - last) / 1000)
    last = now
    if (act.name !== 'rest' || !(pointerInEditor || focusInEditor)) act = advance(act, seconds)
    const follow = Math.min(1, seconds * 9)
    gaze = [gaze[0] + (looking[0] - gaze[0]) * follow, gaze[1] + (looking[1] - gaze[1]) * follow]
    if (reacting && act.name === 'rest') {
      reacting = false
      onPlayingChange(!paused)
    }
    draw()
    if (!paused || reacting) request = requestAnimationFrame(tick)
  }

  const run = () => {
    cancelAnimationFrame(request)
    if (reducedMotion || !visible || (paused && !reacting)) return
    last = performance.now()
    request = requestAnimationFrame(tick)
  }

  const observer = new IntersectionObserver((entries) => {
    visible = entries[entries.length - 1].isIntersecting
    run()
  })
  observer.observe(svg)

  const inEditor = (target: EventTarget | null) => target instanceof Node && editor !== null && editor.contains(target)
  if (!reducedMotion) {
    window.addEventListener('pointermove', (event) => {
      const box = svg.getBoundingClientRect()
      const scale = box.width / STAGE.width
      const dx = event.clientX - (box.left + seat.at[0] * scale)
      const dy = event.clientY - (box.top + FACE_HEIGHT * scale)
      looking = [clamp(dx / 60, -6, 6), clamp(dy / 70, -4, 3)]
      pointerInEditor = inEditor(event.target)
    }, { signal: listeners.signal, passive: true })
    document.addEventListener('focusin', (event) => { focusInEditor = inEditor(event.target) }, { signal: listeners.signal })
    document.addEventListener('focusout', (event) => { focusInEditor = inEditor(event.relatedTarget) }, { signal: listeners.signal })
  }

  window.addEventListener('resize', () => {
    chooseSeat()
    draw()
  }, { signal: listeners.signal })
  chooseSeat()
  draw()

  return {
    click() {
      const next = click(act)
      if (next === act) return false
      act = next
      if (reducedMotion) {
        act = { ...next, time: STILL_POSE_SECONDS }
        clearTimeout(stillTimer)
        stillTimer = window.setTimeout(() => {
          act = settled
          draw()
        }, STILL_POSE_MS)
        draw()
      } else if (paused) {
        reacting = true
        onPlayingChange(true)
        run()
      }
      return true
    },
    setPaused(next) {
      paused = next
      reacting = false
      onPlayingChange(!paused)
      run()
    },
    destroy() {
      cancelAnimationFrame(request)
      clearTimeout(stillTimer)
      observer.disconnect()
      listeners.abort()
      paintBehind([])
      paintFront([])
    },
  }
}
