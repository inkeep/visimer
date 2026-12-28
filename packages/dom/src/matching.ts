import type { ParseResult, SequenceGraph } from '@visimer/core'
import type { Correlation, SequenceCorrelation } from './correlate'

export const matching: unique symbol = Symbol.for('visimer.matching')

export interface DrawingMatching {
  correlate(svg: SVGSVGElement, parsed: ParseResult): Correlation<Element>
  correlateSequence(svg: SVGSVGElement, graph: SequenceGraph): SequenceCorrelation<SVGGeometryElement>
  caption(text: string): string
  ignoresText?(text: Element): boolean
}
