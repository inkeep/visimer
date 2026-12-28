import { correlatePele, correlatePeleSequence, peleCaption, peleDecoration } from './correlate.pele'
import { matching, type DrawingMatching } from './matching'
import type { MermaidLike } from './view'

export interface RendererAdapter {
  readonly id: 'mermaid' | 'pele'
  readonly mermaidConfig?: Record<string, unknown>
  render(code: string): ReturnType<MermaidLike['render']>
  validate?(code: string): Promise<{ message: string } | null>
  readonly [matching]?: DrawingMatching
}

export type RendererOptions =
  | { mermaid: MermaidLike; renderer?: never }
  | { renderer: RendererAdapter; mermaid?: never }

export interface PeleLike {
  render(source: string, options?: object): { svg: string }
  parse?(source: string, options?: object): unknown
}

let renderIdCounter = 0

function validator(parse: (code: string) => unknown) {
  return async (code: string) => {
    try {
      if (await parse(code) === false) return { message: 'Invalid diagram' }
      return null
    } catch (err) {
      return { message: err instanceof Error ? err.message.split('\n')[0] : String(err) }
    }
  }
}

export function mermaidAdapter(mermaid: MermaidLike, config?: Record<string, unknown>): RendererAdapter {
  const output = config?.output && typeof config.output === 'object' ? config.output : {}
  const mermaidConfig = { startOnLoad: false, ...config, output: { ...output, dataAst: true } }
  mermaid.initialize(mermaidConfig)
  return {
    id: 'mermaid',
    mermaidConfig,
    validate: validator(code => {
      mermaid.initialize(mermaidConfig)
      return mermaid.parse(code)
    }),
    async render(code) {
      const id = `mw-render-${++renderIdCounter}`
      mermaid.initialize(mermaidConfig)
      let scratchOuter: HTMLDivElement | null = null
      let scratchHost: HTMLDivElement | undefined
      if (typeof document !== 'undefined' && document.body) {
        scratchOuter = document.createElement('div')
        scratchOuter.className = 'mw-canvas'
        scratchOuter.style.cssText = 'position:fixed;left:-99999px;top:0;visibility:hidden;pointer-events:none;'
        scratchHost = document.createElement('div')
        scratchHost.className = 'mw-svg-host'
        scratchOuter.appendChild(scratchHost)
        document.body.appendChild(scratchOuter)
      }
      try {
        return await mermaid.render(id, code, scratchHost)
      } catch (err) {
        document.getElementById(`d${id}`)?.remove()
        document.getElementById(id)?.remove()
        throw err
      } finally {
        scratchOuter?.remove()
      }
    },
  }
}

export function peleAdapter(pele: PeleLike, options?: object): RendererAdapter {
  const parse = pele.parse?.bind(pele)
  return {
    id: 'pele',
    [matching]: { correlate: correlatePele, correlateSequence: correlatePeleSequence, caption: peleCaption, ignoresText: peleDecoration },
    async render(code) {
      return { svg: pele.render(code, options).svg }
    },
    ...(parse ? { validate: validator(code => parse(code, options)) } : {}),
  }
}
