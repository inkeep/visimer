// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { ownFill } from '../src/waiting-label'

it('uses the canvas background when SVG geometry is unavailable', () => {
  vi.stubGlobal('SVGGeometryElement', undefined)
  try {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.innerHTML = '<g><rect width="20" height="20"/></g>'
    expect(ownFill(svg.firstElementChild)).toBe('var(--mw-editor-bg, Canvas)')
  } finally {
    vi.unstubAllGlobals()
  }
})
