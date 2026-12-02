import { useEffect, useRef, useState } from 'react'
import mermaid from 'mermaid'
import type { MermaidCanvasView, MermaidLike } from '@visimer/dom'

let warmId = 0

function onIdle(run: () => void): () => void {
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(run)
    return () => window.cancelIdleCallback(id)
  }
  const id = window.setTimeout(run, 150)
  return () => window.clearTimeout(id)
}

function createPresetRenderer(presets: readonly string[]) {
  type Markup = Awaited<ReturnType<MermaidLike['render']>>
  type Warmup = { tried: Set<string>; output: Map<string, Promise<Markup>> }

  const themes = new Map<string, Warmup>()
  const rendering = new Map<string, Promise<Markup>>()
  let config: Record<string, unknown> = {}
  let active: Warmup | undefined
  let queue = Promise.resolve()
  let stop: (() => void) | undefined

  function withConfig<T>(settings: Record<string, unknown>, run: () => Promise<T>): Promise<T> {
    const result = queue.then(() => {
      mermaid.initialize(settings)
      return run()
    })
    queue = result.then(() => {}, () => {})
    return result
  }

  function cancelWarmup() {
    stop?.()
    stop = undefined
  }

  function warmup() {
    if (!active || stop || active.tried.size === presets.length) return
    const theme = active
    const settings = config
    let cancelled = false
    let cancelIdle: (() => void) | undefined
    stop = () => {
      cancelled = true
      cancelIdle?.()
    }

    function next() {
      if (cancelled) return
      const code = presets.find(preset => !theme.tried.has(preset))
      if (code === undefined) {
        stop = undefined
        return
      }
      cancelIdle = onIdle(() => {
        if (rendering.size) {
          next()
          return
        }
        theme.tried.add(code)
        const id = `visimer-preset-${++warmId}`
        const result = withConfig(settings, () => mermaid.render(id, code))
        theme.output.set(code, result)
        void result.catch(() => {
          theme.output.delete(code)
          document.getElementById(`d${id}`)?.remove()
          document.getElementById(id)?.remove()
        }).then(next)
      })
    }

    void document.fonts.ready.then(next)
  }

  const renderer: MermaidLike = {
    initialize(settings) {
      const key = JSON.stringify(settings)
      let theme = themes.get(key)
      if (!theme) {
        theme = { tried: new Set(), output: new Map() }
        themes.set(key, theme)
      }
      if (active !== theme) cancelWarmup()
      config = settings
      active = theme
    },
    render(id, code) {
      const settings = config
      const key = JSON.stringify([settings, code])
      const render = () => {
        const existing = rendering.get(key)
        if (existing) return existing
        const result = withConfig(settings, () => mermaid.render(id, code)).finally(() => {
          rendering.delete(key)
        })
        rendering.set(key, result)
        return result
      }
      return active?.output.get(code)?.catch(render) ?? render()
    },
    parse(code, options) {
      return withConfig(config, () => mermaid.parse(code, options))
    },
  }

  return { renderer, warmup, cancelWarmup }
}

export function usePresetCanvas(presets: Readonly<Record<string, string>>) {
  const [previews] = useState(() => createPresetRenderer(Object.values(presets)))
  const view = useRef<MermaidCanvasView | null>(null)
  useEffect(() => previews.cancelWarmup, [previews])

  return {
    mermaid: previews.renderer,
    onReady(canvas: MermaidCanvasView) {
      view.current = canvas
      canvas.on('render', ({ ok }) => {
        if (ok) previews.warmup()
      })
    },
    renderPreset() {
      void view.current?.render()
    },
  }
}
