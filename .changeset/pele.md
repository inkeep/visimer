---
"@visimer/core": patch
"@visimer/dom": minor
"@visimer/react": minor
"@visimer/tiptap": minor
---

Edit diagrams drawn by Pele. Install `pele` and pass `renderer: peleAdapter(pele)` instead of `mermaid` to the canvas, the React components or the Tiptap extension. Apps that don't import `peleAdapter` ship none of its code. An adapter takes its settings when you create it, so `mermaidConfig` is only for use with `mermaid`; passing it with `renderer` throws. `ViewOptions`, `MermaidWysiwygProps` and `MermaidCanvasProps` keep their 1.2 shape; `RendererViewOptions`, `MermaidWysiwygRendererProps` and `MermaidCanvasRendererProps` type the renderer form.
