function measuredMatrix(svg: SVGSVGElement) {
  const group = document.createElementNS(svg.namespaceURI, 'g')
  group.setAttribute('visibility', 'hidden')
  group.setAttribute('pointer-events', 'none')
  const step = 256
  for (const [x, y] of [[0, 0], [step, 0], [0, step]]) {
    const rect = document.createElementNS(svg.namespaceURI, 'rect')
    rect.setAttribute('x', String(x - 0.5))
    rect.setAttribute('y', String(y - 0.5))
    rect.setAttribute('width', '1')
    rect.setAttribute('height', '1')
    group.append(rect)
  }
  svg.append(group)
  const [origin, right, down] = [...group.children].map(el => {
    const box = el.getBoundingClientRect()
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
  })
  group.remove()
  return new DOMMatrix([
    (right.x - origin.x) / step, (right.y - origin.y) / step,
    (down.x - origin.x) / step, (down.y - origin.y) / step,
    origin.x, origin.y,
  ])
}

export function screenMatrix(el: SVGGraphicsElement) {
  const native = el.getScreenCTM?.()
  if (!native) return null
  let root = el
  while (root.ownerSVGElement) root = root.ownerSVGElement
  if (!(root instanceof SVGSVGElement) || !root.isConnected) return native
  const outer = root === el ? native : root.getScreenCTM()
  if (!outer || !(outer.a * outer.d - outer.b * outer.c)) return native
  const box = root.getBoundingClientRect()
  if (!box.width || !box.height) return native
  const vb = root.viewBox.baseVal
  if (!outer.b && !outer.c &&
    Math.abs(outer.a * vb.width - box.width) < 0.1 && Math.abs(outer.d * vb.height - box.height) < 0.1 &&
    Math.abs(outer.e + outer.a * vb.x - box.left) < 0.1 && Math.abs(outer.f + outer.d * vb.y - box.top) < 0.1) return native
  const actual = measuredMatrix(root)
  if (Math.abs(actual.a - outer.a) < 1e-5 && Math.abs(actual.d - outer.d) < 1e-5 &&
    Math.abs(actual.b - outer.b) < 1e-5 && Math.abs(actual.c - outer.c) < 1e-5 &&
    Math.abs(actual.e - outer.e) < 0.1 && Math.abs(actual.f - outer.f) < 0.1) return native
  return root === el ? actual : actual.multiply(outer.inverse()).multiply(native)
}

export function hostScale(host: HTMLElement) {
  const box = host.getBoundingClientRect()
  return host.offsetWidth && box.width && Math.abs(box.width - host.offsetWidth) > 0.5 ? box.width / host.offsetWidth : 1
}
