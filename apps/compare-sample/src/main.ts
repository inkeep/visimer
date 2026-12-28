import * as pele from 'pele'
import { MermaidCanvasView, peleAdapter } from '@visimer/dom'
import { sample } from '../../mermaid-sample/src/sample'
import { mermaidVersion } from '../../mermaid-sample/src/versions'

const renderer = peleAdapter(pele)

sample((editor, canvas) => [
  new MermaidCanvasView({ editor, container: canvas('Mermaid'), mermaid: mermaidVersion.current(), panZoom: true }),
  new MermaidCanvasView({ editor, container: canvas('Pele'), renderer, panZoom: true }),
], mermaidVersion.picker)
