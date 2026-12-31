const SHAPES = '.label-container, rect, polygon, path, circle, ellipse'
const CANVAS = 'var(--mw-editor-bg, Canvas)'
const PAD = 2

function ownShape(entity: Element, label: Element | null) {
  let wrapper: Element | null = label
  while (wrapper && wrapper.parentElement !== entity) wrapper = wrapper.parentElement
  return [...entity.querySelectorAll(SHAPES)].find(el => !wrapper?.contains(el) && !el.closest('foreignObject')) ?? null
}

export function ownFill(entity: Element | null, label: Element | null = null) {
  const shape = entity && ownShape(entity, label)
  if (!shape || typeof SVGGeometryElement === 'undefined' || !(shape instanceof SVGGeometryElement)) return CANVAS
  for (let el: Element | null = shape; el && el !== entity; el = el.parentElement) {
    if (getComputedStyle(el).filter !== 'none') return CANVAS
  }
  const style = getComputedStyle(shape)
  const rgb = /^rgba?\(([^)]*)\)$/.exec(style.fill)
  const alpha = Number(rgb?.[1].split(/[\s,/]+/).filter(Boolean)[3] ?? 1)
  return rgb && alpha * Number(style.fillOpacity) * Number(style.opacity) >= 1 ? style.fill : CANVAS
}

export class WaitingLabel {
  private readonly backdrop = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
  private readonly entity: Element
  private readonly shape: Element | null
  private raised: Array<[Element, Element[]]> = []
  private filters: Array<[SVGElement, string, string]> = []

  constructor(readonly label: HTMLElement, private readonly box: SVGForeignObjectElement) {
    this.entity = box.parentElement?.closest('[data-mw-entity]') ?? box
    this.shape = ownShape(this.entity, box)
    this.backdrop.setAttribute('aria-hidden', 'true')
    this.backdrop.style.cssText = 'pointer-events:none;stroke:none;transition:none;animation:none'
  }

  get shown() {
    return this.backdrop.isConnected
  }

  show() {
    const range = document.createRange()
    range.selectNodeContents(this.label)
    const ink = range.getBoundingClientRect()
    const bounds = (this.shape ?? this.box).getBoundingClientRect()
    if (!ink.width && !ink.height) return null
    if (!this.shown) {
      if (ink.left >= bounds.left - 0.5 && ink.right <= bounds.right + 0.5 && ink.top >= bounds.top - 0.5 && ink.bottom <= bounds.bottom + 0.5) return ink
      this.backdrop.style.fill = ownFill(this.entity, this.box)
      this.raise()
    }
    const parent = this.backdrop.parentElement
    const matrix = parent instanceof SVGGraphicsElement ? parent.getScreenCTM()?.inverse() : null
    if (!matrix) return ink
    const a = new DOMPoint(ink.left - PAD, ink.top).matrixTransform(matrix)
    const b = new DOMPoint(ink.right + PAD, ink.bottom).matrixTransform(matrix)
    this.backdrop.setAttribute('x', String(Math.min(a.x, b.x)))
    this.backdrop.setAttribute('y', String(Math.min(a.y, b.y)))
    this.backdrop.setAttribute('width', String(Math.abs(b.x - a.x)))
    this.backdrop.setAttribute('height', String(Math.abs(b.y - a.y)))
    return ink
  }

  raise() {
    let el: Element | null = this.entity
    while (el?.parentElement && !(el instanceof SVGSVGElement)) {
      const later: Element[] = []
      for (let next = el.nextElementSibling; next; next = next.nextElementSibling) later.push(next)
      if (later.length) {
        el.before(...later)
        this.raised.push([el, later])
      }
      el = el.parentElement
    }
    for (let el: Element | null = this.box; el && !(el instanceof SVGSVGElement); el = el.parentElement) {
      if (el instanceof SVGElement && getComputedStyle(el).filter !== 'none') {
        this.filters.push([el, el.style.getPropertyValue('filter'), el.style.getPropertyPriority('filter')])
        el.style.setProperty('filter', 'none', 'important')
      }
    }
    this.entity.before(this.backdrop)
  }

  clear() {
    this.backdrop.remove()
    for (const [el, filter, priority] of this.filters.splice(0)) el.style.setProperty('filter', filter, priority)
    for (const [el, later] of this.raised.splice(0).reverse()) {
      el.after(...later.filter(next => next.parentNode === el.parentNode))
    }
  }
}
