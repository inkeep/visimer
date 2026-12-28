import * as pele from 'pele'
import { MermaidCanvasView, peleAdapter } from '@visimer/dom'
import { sample } from '../../mermaid-sample/src/sample'

const renderer = peleAdapter(pele)

sample((editor, canvas) => [
  new MermaidCanvasView({ editor, container: canvas('Pele'), renderer, panZoom: true }),
])
