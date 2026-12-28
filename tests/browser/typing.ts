function nodePaint(svg: SVGSVGElement) {
  const input = svg.closest('main')?.querySelector('[contenteditable=true]')
  const node = svg.querySelector('[data-mw-entity="node:A"].mw-selected')
  if (!input || !node) return null
  const visible = input.checkVisibility({ visibilityProperty: true, opacityProperty: true })
  const label = visible ? input : node.querySelector('[data-mw-held-label] p, text, .html-label')
  if (!label || !label.checkVisibility({ visibilityProperty: true, opacityProperty: true })) throw Error('Missing painted label')
  const range = new Range()
  range.selectNodeContents(label)
  const box = range.getBoundingClientRect()
  const proxy = document.querySelector('[data-mw-held-caret]')?.getBoundingClientRect()
  return { value: label.textContent, ink: [box.x, box.y, box.width, box.height],
    caret: visible || !!proxy && proxy.height > 0, proxy: proxy && [proxy.x, proxy.y, proxy.height] }
}

export function labelLayout() {
  const svg = document.querySelector<SVGSVGElement>('main .mw-svg-host > svg')
  const matrix = svg?.getScreenCTM()
  if (!svg || !matrix) throw Error('Missing diagram')
  for (const input of svg.querySelectorAll('[data-mw-buffered-input]')) {
    const painted = input.previousElementSibling
    if (input.checkVisibility({ opacityProperty: true }) || !painted?.matches('[data-mw-held-label]') ||
      !painted.checkVisibility({ opacityProperty: true, visibilityProperty: true })) throw Error('Missing or doubled held label')
  }
  const parts = [...svg.querySelectorAll('rect, polygon, path, foreignObject, text')]
    .filter(el => !el.closest('defs, marker, clipPath, [data-mw-hit-overlay], [data-mw-buffered-input]'))
  const shapes = parts.flatMap(el => {
    const r = el.getBoundingClientRect()
    return [(r.left - matrix.e) / matrix.a, (r.top - matrix.f) / matrix.d, (r.right - matrix.e) / matrix.a, (r.bottom - matrix.f) / matrix.d]
  })
  const pixel = 1 / (matrix.a * devicePixelRatio)
  const glyphs = parts.flatMap(el => Array(4).fill(el.localName === 'text' ? pixel : 0))
  const camera = new DOMMatrix(getComputedStyle(svg).transform)
  const text = [...svg.querySelectorAll('text, foreignObject')].map(el => el.textContent).join('').replace(/\s/g, '')
  return { shapes, glyphs, paint: nodePaint(svg), camera: svg.style.transform, tx: camera.e, scale: camera.a, text }
}

function glyphSize(label: Element) {
  const size = parseFloat(getComputedStyle(label).fontSize)
  if (label instanceof HTMLElement) return label.offsetWidth ? size * label.getBoundingClientRect().width / label.offsetWidth : size
  const matrix = (label as SVGGraphicsElement).getScreenCTM?.()
  return matrix ? size * Math.hypot(matrix.a, matrix.b) : size
}

export function typingFrame(container: HTMLElement, input: Element | null) {
  const boxes = [...container.querySelectorAll('[data-mw-entity^="node:"]')].map(node => {
    const shape = node.querySelector('rect, path, polygon')
    if (!shape) throw new Error('Missing node shape')
    return shape.getBoundingClientRect()
  })
  const target = container.querySelector('[data-mw-entity="node:A"]')
  const shape = (target?.querySelector('.label-container') ?? target?.querySelector('rect'))?.getBoundingClientRect()
  const active = input ?? target?.querySelector('.nodeLabel p') ?? target?.querySelector('.nodeLabel, text')
  const proxy = container.querySelector('[data-mw-held-caret]')
  const painted = target?.querySelector('[data-mw-held-label] :is(p, .html-label)') ??
    (proxy && input?.matches('.mw-inplace-editor') ? target?.querySelector('text') : null)
  const label = painted ?? active
  if (painted && active?.checkVisibility({ opacityProperty: true })) throw Error('Two painted labels')
  if (!label || !shape || !label.checkVisibility({ visibilityProperty: true, opacityProperty: !!input })) throw new Error('Missing visible label')
  const bounds = label.getBoundingClientRect()
  const range = document.createRange()
  range.selectNodeContents(label)
  const spans = [...label.querySelectorAll('tspan[x]')]
  const runs = label instanceof SVGElement
    ? (spans.length ? spans : [label]).map(el => el.getBoundingClientRect())
    : [...range.getClientRects()].filter(r => r.width)
  const inside = (r: DOMRect, box: DOMRect) => r.left >= box.left - 1 && r.right <= box.right + 1 &&
    r.top >= box.top - 1 && r.bottom <= box.bottom + 1
  const selection = document.getSelection()
  const caret = input && !painted && selection?.rangeCount && selection.isCollapsed ? selection.getRangeAt(0) : null
  const cursor = (caret ?? proxy)?.getBoundingClientRect()
  const last = runs.at(-1)
  const tail = label.lastChild
  const cssPixel = input instanceof HTMLElement && input.offsetWidth
    ? Math.max(1, input.getBoundingClientRect().width / input.offsetWidth) : 1
  const after = document.createRange()
  after.selectNodeContents(input ?? label)
  after.setStart(caret?.endContainer ?? label, caret?.endOffset ?? label.childNodes.length)
  if (input && tail instanceof Text) range.setEnd(tail, tail.data.trimEnd().length)
  const visible = (input ? [...range.getClientRects()].filter(r => r.width) : runs).reduce<{ left: number; right: number; top: number }[]>((lines, { left, right, top }) => {
    const line = lines.find(line => Math.abs(line.top - top) < 1)
    if (line) Object.assign(line, { left: Math.min(line.left, left), right: Math.max(line.right, right) })
    else lines.push({ left, right, top })
    return lines
  }, [])
  const svg = container.querySelector<SVGSVGElement>('.mw-svg-host > svg')
  const edges = [...container.querySelectorAll('[data-mw-entity^="edge:"]')].flatMap(el => {
    const box = el.getBoundingClientRect()
    return [box.x, box.y, box.width, box.height]
  })
  return {
    transform: svg?.style.transform,
    viewBox: svg?.getAttribute('viewBox'),
    edges,
    htmlBox: [...container.querySelectorAll('[data-mw-entity="node:A"] foreignObject p')].filter(el =>
      !input || el.checkVisibility({ opacityProperty: true })).flatMap(el => {
      const r = el.getBoundingClientRect()
      return [r.x, r.y, r.width, r.height]
    }),
    glyphHeight: glyphSize(label),
    firstGlyph: runs[0]?.left,
    painted: label.textContent?.replaceAll('\u00a0', ' '),
    text: active?.textContent?.replaceAll('\u00a0', ' '),
    focused: input === document.activeElement && input?.contains(selection?.anchorNode ?? null),
    contained: runs.length ? runs.every(r => inside(r, shape)) : bounds.width > 0 && inside(bounds, shape),
    centered: visible.every(r => Math.abs((r.left + r.right) / 2 - shape.left - shape.width / 2) <= 1),
    caretVisible: !input || input.checkVisibility({ opacityProperty: true }) ||
      !!proxy?.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
    caretInShape: !cursor || !cursor.height || inside(cursor, shape),
    caretInside: !cursor || !cursor.height || (cursor.left >= bounds.left - 1 && cursor.right <= bounds.right + 1 && inside(cursor, shape) &&
      runs.some(run => run.top <= cursor.top + cursor.height / 2 && cursor.top + cursor.height / 2 <= run.bottom)),
    caretBoxes: cursor && { cursor: [cursor.left, cursor.top, cursor.right, cursor.bottom], label: [bounds.left, bounds.top, bounds.right, bounds.bottom], shape: [shape.left, shape.top, shape.right, shape.bottom] },
    atEnd: cursor && last && !after.toString() && Math.abs(cursor.x - last.right) <= (caret ? cssPixel : 1) && Math.abs(cursor.y - last.y) <= 1,
    overlap: boxes.some((box, i) => boxes.slice(i + 1).some(other =>
      Math.min(box.right, other.right) - Math.max(box.left, other.left) > 1 &&
      Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top) > 1)),
    lines: new Set(runs.map(run => Math.round(run.y))).size,
    geometry: boxes.flatMap(box => [box.x, box.y, box.width, box.height]),
    neighbors: [...container.querySelectorAll('[data-mw-entity^="node:"]:not([data-mw-entity="node:A"])')].flatMap(node => {
      const shape = node.querySelector('rect, path, polygon')
      const text = node.querySelector('.nodeLabel, text')
      if (!shape || !text?.textContent || !text.checkVisibility({ visibilityProperty: true })) throw Error('Blank neighbor')
      return [shape, text].flatMap(el => {
        const r = el.getBoundingClientRect()
        return [r.x, r.y, r.width, r.height]
      })
    }),
  }
}

type Painter = { el: Element; box: DOMRect | null; inverse: DOMMatrix | null; fill: boolean; stroke: boolean }

function svgPainters(svg: SVGSVGElement): Painter[] {
  const paints = (paint: string, opacity: string) => paint !== 'none' && paint !== 'transparent' && !/^rgba\([^)]*,\s*0\)$/.test(paint) && Number(opacity) > 0
  return [...svg.querySelectorAll('rect, path, polygon, polyline, circle, ellipse, line, foreignObject, text')].flatMap((el): Painter[] => {
    if (el.closest('foreignObject') !== el && el.closest('foreignObject')) return []
    if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return []
    if (!(el instanceof SVGGeometryElement)) return [{ el, box: el.getBoundingClientRect(), inverse: null, fill: false, stroke: false }]
    const style = getComputedStyle(el)
    const fill = paints(style.fill, style.fillOpacity)
    const stroke = paints(style.stroke, style.strokeOpacity) && parseFloat(style.strokeWidth) > 0
    const inverse = el.getScreenCTM()?.inverse()
    return (fill || stroke) && inverse ? [{ el, box: null, inverse, fill, stroke }] : []
  })
}

function paintersAt(painters: Painter[], x: number, y: number) {
  return painters.filter(({ el, box, inverse, fill, stroke }) => {
    if (box) return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
    const point = new DOMPoint(x, y).matrixTransform(inverse!)
    const shape = el as SVGGeometryElement
    return (fill && shape.isPointInFill(point)) || (stroke && shape.isPointInStroke(point))
  }).map(({ el }) => el)
}

export function waitingFrame(entity: string) {
  const container = document.querySelector<HTMLElement>('main')
  const svg = container?.querySelector<SVGSVGElement>('.mw-svg-host > svg')
  if (!container || !svg) return []
  const input = container.querySelector<HTMLElement>('[contenteditable=true]')
  const owners = [...svg.querySelectorAll(`[data-mw-entity="${CSS.escape(entity)}"]`)]
  const own = (el: Element | null) => !!el && owners.some(owner => owner.contains(el))
  const drawn = owners.map(owner => owner.querySelector('foreignObject')).find(Boolean)
  const label = input ?? drawn?.querySelector('p') ?? drawn?.firstElementChild
  if (!label) return []
  const view = container.getBoundingClientRect()
  const failures: string[] = []
  const name = (el: Element | null) => el ? `${el.tagName}.${el.getAttribute('class') ?? ''} ${el.closest('[data-mw-entity]')?.getAttribute('data-mw-entity') ?? ''}` : 'nothing'
  const selection = getSelection()
  const caret = input && selection?.rangeCount && input.contains(selection.anchorNode) ? selection.getRangeAt(0).getBoundingClientRect() : null
  if (caret && (!caret.height || caret.left < view.left || caret.right > view.right || caret.top < view.top || caret.bottom > view.bottom)) {
    failures.push('caret outside the canvas')
  }
  const box = label.closest('foreignObject')
  if (!box) {
    if (!input || !window.pacing.pauses()) return failures
    const background = getComputedStyle(input).backgroundColor
    const slash = /\/\s*([\d.]+)(%?)\s*\)$/.exec(background)
    const parts = /^rgba\(([^)]*)\)$/.exec(background)?.[1].split(/[\s,]+/).filter(Boolean)
    const alpha = background === 'transparent' ? 0 : slash ? Number(slash[1]) / (slash[2] ? 100 : 1) : Number(parts?.[3] ?? 1)
    if (alpha < 1) failures.push(`overlay background ${background}`)
    return failures
  }
  const painters = svgPainters(svg)
  const after = (el: Element) => !!(box.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) && !box.contains(el)
  const text = document.createTreeWalker(label, NodeFilter.SHOW_TEXT)
  for (let node = text.nextNode(); node instanceof Text; node = text.nextNode()) {
    for (let i = 0; i < node.data.length; i++) {
      if (!node.data[i].trim()) continue
      const range = document.createRange()
      range.setStart(node, i)
      range.setEnd(node, i + 1)
      const r = range.getBoundingClientRect()
      const x = r.left + r.width / 2
      const y = r.top + r.height / 2
      if (x < view.left || x > view.right || y < view.top || y > view.bottom) continue
      const cover = paintersAt(painters, x, y).find(el => after(el) && !own(el))
      if (cover) failures.push(`"${node.data[i]}" under ${name(cover)}`)
    }
  }
  const range = document.createRange()
  range.selectNodeContents(label)
  const ink = range.getBoundingClientRect()
  const points = caret?.height ? [[caret.left, caret.top + caret.height / 2]] : []
  for (let col = 0; col <= 8; col++) {
    for (const row of [0.25, 0.5, 0.75]) points.push([ink.left + 3 + (ink.width - 6) * col / 8, ink.top + ink.height * row])
  }
  const shapes = owners.flatMap(owner => [...owner.querySelectorAll('.label-container, rect, polygon, circle, ellipse')])
    .filter(el => !el.closest('foreignObject') && !el.closest('.label, .edgeLabel')).map(el => el.getBoundingClientRect())
  const inShape = (x: number, y: number) => shapes.some(r => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)
  const shape = owners.flatMap(owner => [...owner.querySelectorAll('.label-container')]).find(el => el instanceof SVGGeometryElement)
  const ownPaint = shape && /^rgb\(/.test(getComputedStyle(shape).fill) && getComputedStyle(shape).fillOpacity === '1' ? getComputedStyle(shape).fill : null
  for (const [x, y] of points) {
    if (x < view.left || x > view.right || y < view.top || y > view.bottom) continue
    const top = paintersAt(painters, x, y).at(-1) ?? null
    if (!top && inShape(x, y)) continue
    const backdrop = top && !top.closest('[data-mw-entity]') && top instanceof SVGGeometryElement
    if (backdrop && ownPaint && getComputedStyle(top).fill !== ownPaint) failures.push(`ground at ${Math.round(x - ink.left)},${Math.round(y - ink.top)} is ${getComputedStyle(top).fill}, not ${ownPaint}`)
    else if (!own(top) && !backdrop) {
      failures.push(`ground at ${Math.round(x - ink.left)},${Math.round(y - ink.top)} is ${name(top)}`)
    }
  }
  return failures
}
