import * as pele from 'pele'
import type { FlowEdge } from '../../core/src'
import { peleAdapter, Popover, type RendererAdapter, type RendererViewOptions, type ViewOptions } from '../../dom/src'
import type { MermaidCanvasProps, MermaidCanvasRendererProps, MermaidWysiwygProps, MermaidWysiwygRendererProps } from '../src'

export function popoverWithoutChooser(host: HTMLElement) {
  return new Popover(host)
}

export interface HostViewOptions extends ViewOptions {
  label: string
}

export interface HostWysiwygProps extends MermaidWysiwygProps {
  label: string
}

export interface HostCanvasProps extends MermaidCanvasProps {
  label: string
}

export function renderers(view: HostViewOptions, wysiwyg: HostWysiwygProps, canvas: HostCanvasProps) {
  return [view.mermaid.render, wysiwyg.mermaid.render, canvas.mermaid.render]
}

export function pelesOwnOptions(options: pele.RenderOptions) {
  return peleAdapter(pele, options)
}

export function mermaidConfigBesideARenderer(
  renderer: RendererAdapter,
  view: Omit<RendererViewOptions, 'renderer'>,
  wysiwyg: Omit<MermaidWysiwygRendererProps, 'renderer'>,
  canvas: Omit<MermaidCanvasRendererProps, 'renderer'>,
) {
  const mermaidConfig = { securityLevel: 'strict' }
  // @ts-expect-error an adapter takes its Mermaid config when it is created
  const inView: ViewOptions | RendererViewOptions = { ...view, renderer, mermaidConfig }
  // @ts-expect-error an adapter takes its Mermaid config when it is created
  const inWysiwyg: MermaidWysiwygProps | MermaidWysiwygRendererProps = { ...wysiwyg, renderer, mermaidConfig }
  // @ts-expect-error an adapter takes its Mermaid config when it is created
  const inCanvas: MermaidCanvasProps | MermaidCanvasRendererProps = { ...canvas, renderer, mermaidConfig }
  return [inView, inWysiwyg, inCanvas]
}

export function segment(edge: FlowEdge): number {
  return edge.segIndex
}
