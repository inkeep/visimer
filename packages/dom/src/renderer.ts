import { correlatePele, correlatePeleSequence, peleCaption, peleDecoration } from './correlate.pele'
import { matching, type DrawingMatching } from './matching'
import type { MermaidLike } from './view'
import type { Diagnostic } from '@visimer/core'
import { failure, validationFailure, warnings } from './diagnostics'

const diagnose = Symbol('diagnose')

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

function validator(source: RendererAdapter['id'], parse: (code: string) => unknown) {
  async function check(code: string): Promise<Diagnostic[]> {
    try {
      const result = await parse(code)
      if (result === false) return failure(code, source, 'Invalid diagram')
      return source === 'mermaid' ? warnings(code, result) : []
    } catch (err) {
      return failure(code, source, err)
    }
  }
  async function validate(code: string) {
    return (await check(code)).find(d => d.severity === 'error') ?? null
  }
  return Object.assign(validate, { [diagnose]: check })
}

export async function validateSource(renderer: RendererAdapter, code: string): Promise<Diagnostic[]> {
  const validate: (NonNullable<RendererAdapter['validate']> & {
    [diagnose]?: (code: string) => Promise<Diagnostic[]>
  }) | undefined = renderer.validate
  if (!validate) return []
  if (validate[diagnose]) return validate[diagnose](code)
  const error = await validate.call(renderer, code)
  return error ? [validationFailure(code, renderer.id, error)] : []
}

export function mermaidAdapter(mermaid: MermaidLike, config?: Record<string, unknown>): RendererAdapter {
  const output = config?.output && typeof config.output === 'object' ? config.output : {}
  const mermaidConfig = { startOnLoad: false, ...config, output: { ...output, dataAst: true } }
  mermaid.initialize(mermaidConfig)
  return {
    id: 'mermaid',
    mermaidConfig,
    validate: validator('mermaid', code => {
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
    ...(parse ? { validate: validator('pele', code => parse(code, options)) } : {}),
  }
}
