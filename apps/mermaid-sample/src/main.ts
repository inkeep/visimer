import { MermaidCanvasView } from '@visimer/dom'
import { mermaidVersion } from './versions'
import { sample } from './sample'

sample((editor, canvas) => [
  new MermaidCanvasView({ editor, container: canvas('Mermaid'), mermaid: mermaidVersion.current(), panZoom: true }),
], mermaidVersion.picker)
