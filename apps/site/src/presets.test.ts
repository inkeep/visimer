import { expect, it } from 'vitest'
import mermaid from './mermaid'
import { mermaidAdapter } from '@visimer/dom'
import { themeConfig } from './editor-theme'
import { PRESETS } from './playground-shared'

it.each(Object.entries(PRESETS))('renders the %s preset with mapped SVG labels', async (_, code) => {
  const renderer = mermaidAdapter(mermaid, themeConfig('dark'))
  const { svg } = await renderer.render(code)

  expect(svg).toContain('data-ast=')
  expect(svg).toContain('<text')
  expect(svg).not.toContain('<foreignObject')
})

it('typesets math in shared diagrams without HTML labels', async () => {
  const renderer = mermaidAdapter(mermaid, themeConfig('dark'))
  const { svg } = await renderer.render('flowchart LR\nA["$$x^2$$"] --> B')

  expect(svg).toContain('role="math"')
  expect(svg).toContain('aria-label="x^2"')
  expect(svg).not.toContain('<foreignObject')
})
