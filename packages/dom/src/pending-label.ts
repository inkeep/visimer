import { hostScale, screenMatrix } from './screen-matrix'

export class HeldCaret {
  private readonly marker = document.createElement('span')
  private rect: DOMRect | null = null

  constructor(private readonly viewport: () => HTMLElement) {
    this.marker.setAttribute('data-mw-held-caret', '')
    this.marker.setAttribute('aria-hidden', 'true')
    this.marker.style.cssText = 'position:absolute;pointer-events:none;width:1px;z-index:11;background:var(--mw-accent,#6366f1)'
  }

  capture(input: HTMLElement) {
    if (this.marker.isConnected) return
    const selection = window.getSelection()
    if (!selection?.rangeCount || !input.contains(selection.anchorNode)) return
    const range = selection.getRangeAt(0).cloneRange()
    range.collapse(false)
    this.rect = range.getBoundingClientRect?.() ?? null
  }

  advance(label: HTMLElement) {
    const range = document.createRange()
    range.selectNodeContents(label)
    const end = [...range.getClientRects()].filter(r => r.width && r.height).at(-1)
    if (!end) return
    this.rect = new DOMRect(end.right, end.top, 0, end.height)
    this.show()
  }

  show() {
    if (!this.rect) return
    const container = this.viewport()
    const host = container.getBoundingClientRect()
    const scale = hostScale(container)
    this.marker.style.left = `${(this.rect.left - host.left) / scale - container.clientLeft + container.scrollLeft}px`
    this.marker.style.top = `${(this.rect.top - host.top) / scale - container.clientTop + container.scrollTop}px`
    this.marker.style.height = `${this.rect.height / scale}px`
    if (this.marker.parentElement !== container) container.append(this.marker)
  }

  hide() {
    this.marker.remove()
    this.rect = null
  }
}

export function isCompositionKey(event: KeyboardEvent) {
  return event.isComposing || event.keyCode === 229
}

export class QueuedLabel {
  private readonly input = document.createElement('textarea')
  private state: 'open' | 'submitted' | 'cancelled' | 'outside' = 'open'
  private changed = false
  private replaced = false

  constructor(host: HTMLElement, readonly original: string, private readonly onClose: (focused: boolean) => void) {
    const input = this.input
    input.value = original
    input.setAttribute('aria-label', 'Edit label')
    input.style.cssText = 'position:absolute;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none'
    input.addEventListener('beforeinput', () => {
      if (!input.selectionStart && input.selectionEnd === input.value.length) this.replaced = true
    })
    input.addEventListener('input', () => { this.changed = true })
    input.onblur = () => this.submit()
    input.addEventListener('keydown', event => {
      event.stopPropagation()
      if (isCompositionKey(event)) return
      if (['Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) {
        event.preventDefault()
        const end = event.key === 'End' || event.key === 'PageDown'
        const offset = end ? input.value.length : 0
        this.press([event.shiftKey ? this.anchor : offset, offset])
      } else if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault()
        this.finish(event.key === 'Enter' ? 'submitted' : 'cancelled')
      }
    })
    host.append(input)
    input.focus({ preventScroll: true })
    input.select()
  }

  get anchor() {
    return this.input.selectionDirection === 'backward' ? this.input.selectionEnd : this.input.selectionStart
  }

  get focusOffset() {
    return this.input.selectionDirection === 'backward' ? this.input.selectionStart : this.input.selectionEnd
  }

  focusLabel(label: HTMLElement) {
    const blur = this.input.onblur
    this.input.onblur = null
    label.focus({ preventScroll: true })
    this.input.onblur = blur
  }

  keepWhile(run: () => void) {
    if (this.input !== document.activeElement) return run()
    const blur = this.input.onblur
    this.input.onblur = null
    try {
      run()
    } finally {
      this.input.onblur = blur
      if (this.input.isConnected) this.input.focus({ preventScroll: true })
    }
  }

  resume(label: HTMLElement) {
    if (this.input.isConnected && document.activeElement === label) this.input.focus({ preventScroll: true })
  }

  press(selection: readonly [number, number] | null) {
    if (!selection) return this.finish('outside')
    const [start, end] = selection
    this.input.setSelectionRange(Math.min(start, end), Math.max(start, end), start > end ? 'backward' : 'forward')
  }

  submit() {
    this.finish('submitted')
  }

  discard() {
    this.finish('cancelled')
  }

  private finish(state: 'submitted' | 'cancelled' | 'outside') {
    this.state = state
    this.release()
  }

  release() {
    if (!this.input.isConnected) return
    const focused = this.input === document.activeElement
    this.input.onblur = null
    this.input.remove()
    this.onClose(focused)
  }

  get cancelled() {
    return this.state === 'cancelled'
  }

  get typed() {
    return this.changed && this.state !== 'cancelled' ? this.input.value : null
  }

  get dismissed() {
    return this.state === 'cancelled' || (this.state === 'submitted' && !this.changed)
  }

  resolve(current: string) {
    const { value } = this.input
    const start = this.anchor
    const end = this.focusOffset
    const submitted = this.state === 'submitted' || this.state === 'outside'
    if (!submitted && !this.changed && start === 0 && end === this.original.length) return null
    const edit = { value, start, end, submitted, changed: this.changed, conflict: false }
    if (this.replaced || current === this.original) return edit
    if (value.startsWith(this.original) && start >= this.original.length) {
      const delta = current.length - this.original.length
      return { ...edit, value: current + value.slice(this.original.length), start: start + delta, end: end + delta }
    }
    if (value.endsWith(this.original) && end <= value.length - this.original.length) {
      return { ...edit, value: value.slice(0, value.length - this.original.length) + current }
    }
    return { ...edit, conflict: this.changed }
  }
}

const TRAILING = '--mw-trailing-space'
const DRAWN_WRAP = '--mw-drawn-white-space'

function collapseTrailingSpace({ style }: HTMLElement, drawn: string) {
  style.removeProperty(TRAILING)
  style.setProperty(DRAWN_WRAP, drawn)
  style.whiteSpace = 'normal'
}

export function dropTrailingSpace({ style }: HTMLElement) {
  const drawn = style.getPropertyValue(DRAWN_WRAP)
  if (drawn) style.whiteSpace = drawn
  style.removeProperty(DRAWN_WRAP)
  style.removeProperty(TRAILING)
}

export function hangTrailingSpace(label: HTMLElement) {
  dropTrailingSpace(label)
  const { whiteSpace, display } = getComputedStyle(label)
  const spaces = /\s+$/.exec(label.textContent)?.[0]
  if (!spaces || /^(nowrap|normal)$/.test(whiteSpace)) return
  if (whiteSpace !== 'break-spaces' || display === 'grid' || !label.offsetWidth) return collapseTrailingSpace(label, whiteSpace)
  const box = label.getBoundingClientRect()
  const range = document.createRange()
  range.selectNodeContents(label)
  const right = [...range.getClientRects()].at(-1)?.right ?? box.right
  const probe = document.createElement('span')
  probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre'
  probe.textContent = spaces
  label.parentElement?.append(probe)
  const { width } = probe.getBoundingClientRect()
  probe.remove()
  collapseTrailingSpace(label, whiteSpace)
  const height = label.offsetHeight
  dropTrailingSpace(label)
  label.style.setProperty(TRAILING, `${-width * label.offsetWidth / box.width}px`)
  if (label.offsetHeight !== height || right + width / 2 > box.right) collapseTrailingSpace(label, whiteSpace)
}

export class PendingLabel {
  private previous: SVGForeignObjectElement | null = null
  private width: string
  private height: string
  private readonly style: string
  private readonly opacity: string

  constructor(private readonly label: HTMLElement, private readonly box: SVGForeignObjectElement, private readonly node: boolean) {
    const { width, height } = getComputedStyle(label)
    this.width = width
    this.height = height
    this.style = label.style.cssText
    this.opacity = box.style.opacity
  }

  get held() {
    return this.previous?.isConnected ? this.previous.querySelector<HTMLElement>('p, .html-label') : null
  }

  capture() {
    if (this.held) return
    const snapshot = this.box.cloneNode(true)
    if (snapshot instanceof SVGForeignObjectElement) this.previous = snapshot
  }

  paint() {
    const { label, box, previous } = this
    const changed = previous?.textContent.trimEnd() !== label.textContent.trimEnd()
    if (previous && !previous.isConnected && !changed && label.textContent.trim()) {
      hangTrailingSpace(label)
      this.showInput()
      return
    }
    label.style.cssText = this.style
    dropTrailingSpace(label)
    label.style.width = this.width
    label.style.height = this.height
    if (!previous || !label.textContent.trim() || this.fits(changed)) {
      this.showInput()
      return
    }
    if (!previous.isConnected) {
      previous.querySelector('[contenteditable]')?.removeAttribute('contenteditable')
      previous.setAttribute('aria-hidden', 'true')
      previous.setAttribute('data-mw-held-label', '')
      previous.style.pointerEvents = 'none'
      box.before(previous)
    }
    label.style.height = this.height
    label.style.width = this.width
    label.style.overflow = 'hidden'
    label.style.whiteSpace = 'nowrap'
    box.setAttribute('data-mw-buffered-input', '')
    box.style.opacity = '0'
  }

  advance() {
    const held = this.held
    if (!held || !this.previous) return
    const wrapper = this.box.querySelector('div')
    const painted = this.previous.querySelector('div')
    if (wrapper && painted && wrapper !== this.label) wrapper.style.cssText = painted.style.cssText
    this.box.width.baseVal.value = this.previous.width.baseVal.value
    this.box.height.baseVal.value = this.previous.height.baseVal.value
    const { width, height } = getComputedStyle(held)
    this.width = width
    this.height = height
    this.paint()
  }

  release(keepPaint = false) {
    this.label.style.cssText = this.style
    hangTrailingSpace(this.label)
    if (!keepPaint) this.showInput()
  }

  private showInput() {
    this.previous?.remove()
    this.box.removeAttribute('data-mw-buffered-input')
    this.box.style.opacity = this.opacity
  }

  private fits(changed: boolean): boolean {
    const { label, box } = this
    const wrapper = box.querySelector('div')
    if (this.node && changed) {
      if (!wrapper?.style.width || !label.matches('p')) return false
      label.style.width = ''
      label.style.height = ''
      label.style.whiteSpace = /\s$/.test(label.textContent) && wrapper.style.whiteSpace !== 'nowrap'
        ? 'normal' : wrapper.style.whiteSpace
      const slot = box.getBoundingClientRect()
      const next = label.getBoundingClientRect()
      return Math.abs(next.left - slot.left) <= 0.5 && Math.abs(next.top - slot.top) <= 0.5 &&
        Math.abs(next.width - slot.width) <= 0.5 && Math.abs(next.height - slot.height) <= 0.5
    }
    const shape = box.closest('g.node, g.rough-node')?.querySelector('.label-container, rect, polygon, path')
    if (!wrapper || !label.textContent) return true
    const limit = parseFloat(getComputedStyle(wrapper).maxWidth)
    const scale = screenMatrix(box)?.a
    if (!scale || !Number.isFinite(limit)) return true
    const range = document.createRange()
    range.selectNodeContents(label)
    if (!label.children.length) {
      label.style.display = 'grid'
      label.style.placeContent = 'center'
      label.style.whiteSpace = 'nowrap'
      label.style.gridTemplateColumns = 'max-content'
      if (range.getBoundingClientRect().width > limit * scale) {
        label.style.whiteSpace = /\s$/.test(label.textContent) ? 'normal' : 'break-spaces'
        label.style.gridTemplateColumns = 'min-content'
        const longest = range.getBoundingClientRect().width / scale
        label.style.gridTemplateColumns = `${Math.max(limit, longest)}px`
      }
    }
    const ink = range.getBoundingClientRect()
    const slot = box.getBoundingClientRect()
    const bounds = shape?.getBoundingClientRect() ?? slot
    if (ink.width > limit * scale + 1 && (ink.width > slot.width + 1 || ink.height > slot.height + 1)) return false
    if (ink.width > slot.width + 1 || (ink.height > slot.height + 1 && slot.width + 1 < limit * scale)) {
      const node = box.closest('g.node, g.rough-node')
      if (!node || !shape) return false
      for (const peer of node.parentElement?.querySelectorAll(':scope > :is(g.node, g.rough-node)') ?? []) {
        if (peer === node) continue
        const rect = peer.getBoundingClientRect()
        if (rect.bottom > bounds.top && rect.top < bounds.bottom) return false
      }
    }
    if (ink.left < bounds.left || ink.right > bounds.right || ink.top < bounds.top || ink.bottom > bounds.bottom) return false
    if (ink.width > slot.width + 1) {
      const ratio = label.getBoundingClientRect().width / label.offsetWidth
      label.style.width = `${ink.width / ratio}px`
      const visible = document.createRange()
      visible.selectNodeContents(label)
      const tail = label.lastChild
      if (tail instanceof Text) visible.setEnd(tail, tail.data.trimEnd().length)
      const run = visible.getBoundingClientRect()
      label.style.translate = `${(slot.left + slot.width / 2 - run.left - run.width / 2) / ratio}px`
    }
    return true
  }
}
