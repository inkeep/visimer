import type { MermaidLike } from '../../dom/src'

if (typeof (globalThis as { CSS?: unknown }).CSS === 'undefined') {
  ;(globalThis as { CSS?: { escape(s: string): string } }).CSS = {
    escape: (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`),
  }
}

export function makeFakeMermaid() {
  const rendered: string[] = []
  const initialized: Array<Record<string, unknown>> = []
  const fake: MermaidLike & { rendered: string[]; initialized: Array<Record<string, unknown>> } = {
    rendered,
    initialized,
    initialize(config) {
      initialized.push(config)
    },
    async render(_id: string, code: string) {
      rendered.push(code)
      const nodes = [...code.matchAll(/(\w+)\[([^\]]*)\]/g)]
      const edges = [...code.matchAll(/(\w+)\[[^\]]*\]\s*-->\s*(\w+)/g)]
      const svg = [
        '<svg xmlns="http://www.w3.org/2000/svg">',
        '<g class="nodes">',
        ...nodes.map(
          ([, id, label], i) =>
            `<g class="node" id="flowchart-${id}-${i}"><g class="label"><foreignObject width="80" height="24">` +
            `<div xmlns="http://www.w3.org/1999/xhtml"><span class="nodeLabel"><p>${label}</p></span></div>` +
            `</foreignObject></g></g>`,
        ),
        '</g>',
        '<g class="edgePaths">',
        ...edges.map(([, s, t], i) => `<path id="L_${s}_${t}_${i}"></path>`),
        '</g>',
        '<g class="edgeLabels">',
        ...edges.map(() => '<g class="edgeLabel"></g>'),
        '</g>',
        '</svg>',
      ].join('')
      return { svg }
    },
    async parse() {
      return {}
    },
  }
  return fake
}
