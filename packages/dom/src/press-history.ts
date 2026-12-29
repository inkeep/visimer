import type { IdRemap } from '@visimer/core'
import { remapSelection } from './canvas-edit'

export const PRESS_INTENT_MS = 120

interface ToolbarButton {
  title: string
  panel: boolean
  bounds: DOMRect
  owner: string
}

interface Change {
  ids: IdRemap
  certain: IdRemap
}

interface Drawing {
  svg: SVGSVGElement
  changes: Change[]
  painted: number
  buttons: ToolbarButton[]
  toolbar: Element | null
}

export class PressHistory {
  private previous?: Drawing
  private changes: Change[] = []
  private previewCode?: string

  change(ids: IdRemap, certain: IdRemap, replaced: boolean) {
    if (replaced) this.reset()
    else this.changes.push({ ids, certain })
  }

  moved() {
    this.previous = undefined
  }

  unchanged() {
    this.previous?.changes.push(...this.changes)
    this.changes = []
    this.previewCode = undefined
  }

  reset() {
    this.moved()
    this.unchanged()
  }

  preview(svg: SVGSVGElement, code: string) {
    this.previewCode = code
    this.remember(svg, null, [])
  }

  capture(svg: SVGSVGElement | null, code: string, overlay: HTMLElement, owner?: string) {
    if (code === this.previewCode) return this.unchanged()
    this.previewCode = undefined
    if (!svg) return this.reset()
    const toolbar = overlay.querySelector('.mw-popover')
    const buttons = owner ? [...overlay.querySelectorAll<HTMLButtonElement>('.mw-popover button:enabled')].map(button => ({
      title: button.title, panel: !!button.closest('.mw-popover-panel'), bounds: button.getBoundingClientRect(), owner,
    })) : []
    this.remember(svg, toolbar, buttons)
  }

  private remember(svg: SVGSVGElement, toolbar: Element | null, buttons: ToolbarButton[]) {
    if (typeof requestAnimationFrame === 'undefined') return this.reset()
    if (this.previous?.painted === Infinity) {
      this.previous.changes.push(...this.changes)
      this.changes = []
      return
    }
    const drawing = { svg, toolbar, buttons, changes: this.changes, painted: Infinity }
    this.changes = []
    this.previous = drawing
    requestAnimationFrame(time => { drawing.painted = time })
  }

  recent(event: PointerEvent) {
    const prior = this.previous
    if (!prior || prior.svg.isConnected) return
    if (event.timeStamp >= prior.painted + PRESS_INTENT_MS) {
      this.moved()
      return
    }
    const follow = (kind: keyof Change) => (id: string) => {
      for (const change of prior.changes) {
        const next = remapSelection([id], change[kind])?.[0]
        if (!next) return null
        id = next
      }
      return id
    }
    return { ...prior, map: follow('ids'), certainly: follow('certain') }
  }

  resolve<T>(event: PointerEvent, host: HTMLElement, hit: (target: Element, svg: SVGSVGElement) => T) {
    const prior = this.recent(event)
    if (!prior) return
    const { map } = prior
    const { clientX: x, clientY: y } = event
    const button = prior.buttons.find(({ bounds: r }) => x >= r.left && x < r.right && y >= r.top && y < r.bottom)
    if (button) return { button, map: prior.certainly, toolbar: prior.toolbar }
    if (event.target instanceof Element) {
      const toolbar = event.target.closest('.mw-popover')
      if (toolbar && (toolbar !== prior.toolbar ||
        (event.target.closest('.mw-popover-panel') && !prior.buttons.some(b => b.panel)))) return
    }
    const layer = document.createElement('div')
    layer.className = host.className
    layer.style.cssText = 'position:absolute;inset:0;opacity:0'
    layer.append(prior.svg)
    host.after(layer)
    try {
      const target = document.elementsFromPoint(x, y).find(el => prior.svg.contains(el))
      return { target, pick: target && hit(target, prior.svg), map }
    } finally {
      layer.remove()
    }
  }
}
