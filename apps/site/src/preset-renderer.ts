import { useEffect, useRef } from 'react'
import mermaid from './mermaid'
import type { MermaidCanvasView } from '@visimer/dom'
import type { MermaidWysiwygEditor } from '@visimer/core'
import { composite, contrastRatio, type Rgba } from '@mermaid-js/core/theme'
import { nativeCynefinBackground } from './editor-theme'

const unnamedDiagramNames: Record<string, string> = {
  zenuml: 'ZenUML diagram',
  cynefin: 'Cynefin diagram',
  eventmodeling: 'Event Modeling diagram',
  wardley: 'Wardley map',
}

function colorPixels(color: string) {
  const context = document.createElement('canvas').getContext('2d')
  if (!context || !CSS.supports('color', color)) return null
  context.fillStyle = color
  context.fillRect(0, 0, 1, 1)
  return Array.from(context.getImageData(0, 0, 1, 1).data)
}

function luminance(color: string) {
  const pixels = colorPixels(color)
  if (!pixels) return null
  const [red, green, blue, alpha] = pixels
  if (alpha !== 255) return null
  return rgbLuminance([red, green, blue])
}

function rgbLuminance(rgb: number[]) {
  const [r, g, b] = rgb.map(value => {
    const c = value / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return r * 0.2126 + g * 0.7152 + b * 0.0722
}

const protectedBackgrounds = new WeakMap<SVGSVGElement, string>()
const outlineProperties = ['stroke', 'stroke-width', 'stroke-linejoin', 'stroke-opacity', 'paint-order']
const protectedText = new WeakMap<SVGTextElement, Array<{ name: string; value: string; priority: string }>>()

function protectCynefin(svg: SVGSVGElement, canvas: HTMLElement) {
  const texts = [...svg.querySelectorAll<SVGTextElement>('.cynefinTitle, .cynefinDomainLabel, .cynefinSubtitle, .cynefinItemText')]
  for (const text of texts) {
    if (!protectedText.has(text)) continue
    const original = protectedText.get(text)
    for (const property of original ?? []) {
      if (property.value) text.style.setProperty(property.name, property.value, property.priority)
      else text.style.removeProperty(property.name)
    }
    protectedText.delete(text)
  }
  const cache = new Map<string, Rgba | null>()
  const color = (value: string) => {
    if (!cache.has(value)) {
      const pixels = colorPixels(value)
      cache.set(value, pixels ? [pixels[0], pixels[1], pixels[2], pixels[3] / 255] : null)
    }
    return cache.get(value) ?? null
  }
  const svgColor = color(getComputedStyle(svg).backgroundColor)
  const canvasColor = color(getComputedStyle(canvas).backgroundColor)
  if (!svgColor || !canvasColor || canvasColor[3] !== 1) return
  const background = composite(svgColor, canvasColor)
  const quadrants = [...svg.querySelectorAll<SVGElement>('rect.cynefinDomain')]
  const ellipse = svg.querySelector<SVGElement>('.cynefinConfusion')
  const paint = (element: Element): Rgba | null => {
    const style = getComputedStyle(element), fill = color(style.fill)
    return fill ? [fill[0], fill[1], fill[2], fill[3] * Number(style.fillOpacity) * Number(style.opacity)] : null
  }
  const backs = (shapes: SVGElement[][]) => shapes.map(layers => layers.reduce<Rgba | null>((base, shape) => {
    const fill = paint(shape)
    return base && fill ? composite(fill, base) : null
  }, background))
  const outline = (text: SVGTextElement, options: Array<Rgba | null>) => {
    const style = getComputedStyle(text), ink = paint(text)
    if (!ink || Number(style.opacity) < 1 || style.stroke !== 'none' || !options.length || options.some(value => !value)) return
    const low = (options as Rgba[]).filter(back => contrastRatio(composite(ink, back), back) < 4.5)
    if (!low.length) return
    const black: Rgba = [0, 0, 0, 1], white: Rgba = [255, 255, 255, 1]
    const candidates = [black, white].filter(stroke =>
      contrastRatio(composite(ink, stroke), stroke) >= 4.5 && low.every(back => contrastRatio(stroke, back) >= 3))
    if (!candidates.length) return
    const stroke = candidates.sort((a, b) => contrastRatio(composite(ink, b), b) - contrastRatio(composite(ink, a), a))[0]
    protectedText.set(text, outlineProperties.map(name => ({ name, value: text.style.getPropertyValue(name), priority: text.style.getPropertyPriority(name) })))
    text.style.stroke = stroke === black ? '#000000' : '#FFFFFF'
    text.style.strokeWidth = '3px'
    text.style.strokeLinejoin = 'round'
    text.style.strokeOpacity = '1'
    text.style.paintOrder = 'stroke fill'
  }
  for (const text of texts) {
    if (text.classList.contains('cynefinTitle')) {
      outline(text, [background])
    } else if (text.classList.contains('cynefinItemText')) {
      const badge = text.parentElement?.querySelector<SVGElement>('rect.cynefinItem, rect.cynefinItemOverflow')
      if (!badge) continue
      const fill = getComputedStyle(badge).fill
      const shapes = quadrants.filter(element => getComputedStyle(element).fill === fill).map(quadrant => [quadrant, badge])
      if (ellipse && getComputedStyle(ellipse).fill === fill) {
        for (const quadrant of quadrants) shapes.push([quadrant, ellipse, badge], [quadrant, badge])
      }
      outline(text, backs(shapes))
    } else {
      const id = text.getAttribute('data-id')
      if (id === 'confusion' && ellipse) outline(text, backs(quadrants.map(quadrant => [quadrant, ellipse])))
      else {
        const quadrant = quadrants.find(element => element.getAttribute('data-id') === id)
        if (quadrant) outline(text, backs([[quadrant]]))
      }
    }
  }
}

function protectContrast(svg: SVGSVGElement, canvas: HTMLElement, source: string) {
  const type = svg.getAttribute('aria-roledescription')
  if (type !== 'eventmodeling' && type !== 'cynefin') return
  const previous = protectedBackgrounds.get(svg)
  if (previous !== undefined) {
    if (svg.style.backgroundColor !== previous) return
    svg.style.removeProperty('background-color')
    protectedBackgrounds.delete(svg)
  }
  if (type === 'cynefin') {
    const svgBackground = getComputedStyle(svg).backgroundColor
    if (svgBackground === 'transparent' || svgBackground === 'rgba(0, 0, 0, 0)') {
      const native = nativeCynefinBackground(source, window.matchMedia('(prefers-color-scheme: dark)').matches)
      if (native && CSS.supports('color', native)) {
        svg.style.backgroundColor = native
        protectedBackgrounds.set(svg, svg.style.backgroundColor)
      }
    }
    protectCynefin(svg, canvas)
    return
  }
  const svgBackground = getComputedStyle(svg).backgroundColor
  if (svgBackground !== 'transparent' && svgBackground !== 'rgba(0, 0, 0, 0)') return
  const background = luminance(getComputedStyle(canvas).backgroundColor)
  const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
  if (background === null) return
  const lane = svg.querySelector('g.em-swimlane rect')
  const arrow = svg.querySelector('path.em-relation')
  if (!lane || !arrow) return
  const fill = getComputedStyle(lane).fill
  const laneColor = luminance(fill)
  const stroke = luminance(getComputedStyle(arrow).stroke)
  if (laneColor !== null && stroke !== null && contrast(stroke, background) < 3 && contrast(stroke, laneColor) >= 3) {
    svg.style.backgroundColor = fill
    protectedBackgrounds.set(svg, svg.style.backgroundColor)
  }
}

function onIdle(run: () => void): () => void {
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(run)
    return () => window.cancelIdleCallback(id)
  }
  const id = window.setTimeout(run, 150)
  return () => window.clearTimeout(id)
}

export function usePresetCanvas(presets: Readonly<Record<string, string>>, editor: MermaidWysiwygEditor) {
  const view = useRef<MermaidCanvasView | null>(null)
  const cancelIdle = useRef<() => void>()
  const stopNaming = useRef<() => void>()
  useEffect(() => () => { cancelIdle.current?.(); stopNaming.current?.() }, [])

  return {
    mermaid,
    onReady(canvas: MermaidCanvasView) {
      view.current = canvas
      stopNaming.current?.()
      const host = canvas.container.querySelector('.mw-svg-host')!
      let currentSvg: SVGSVGElement | null = null
      let source = ''
      const nameDiagram = () => {
        const svg = host.querySelector<SVGSVGElement>(':scope > svg')
        if (svg !== currentSvg) {
          currentSvg = svg
          source = svg ? editor.code : ''
        }
        const name = svg && unnamedDiagramNames[svg.getAttribute('aria-roledescription') ?? '']
        if (svg && name && !svg.hasAttribute('aria-label') && !svg.hasAttribute('aria-labelledby') && !svg.querySelector(':scope > title')) svg.setAttribute('aria-label', name)
        if (svg) protectContrast(svg, canvas.container, source)
      }
      const observer = new MutationObserver(nameDiagram)
      observer.observe(host, { childList: true })
      const skin = canvas.container.closest('.visimer-editor')
      const media = window.matchMedia('(prefers-color-scheme: dark)')
      let frame = 0
      const refresh = () => {
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(nameDiagram)
      }
      const skinObserver = new MutationObserver(refresh)
      if (skin) skinObserver.observe(skin, { attributes: true, attributeFilter: ['data-skin'] })
      media.addEventListener('change', refresh)
      nameDiagram()
      stopNaming.current = () => {
        observer.disconnect()
        skinObserver.disconnect()
        media.removeEventListener('change', refresh)
        cancelAnimationFrame(frame)
      }
      const off = canvas.on('render', ({ ok }) => {
        if (!ok) return
        off()
        cancelIdle.current = onIdle(() => {
          const types = Object.values(presets).map(code => mermaid.detectType(code))
          void mermaid.preload({ types }).catch(error => console.warn('Could not preload sample diagrams', error))
        })
      })
    },
    renderPreset() {
      void view.current?.render()
    },
  }
}
