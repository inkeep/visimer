import type { DiagramTypeInfo } from './types'

const DOCS = 'https://mermaid.js.org'

/**
 * Every diagram type documented at https://mermaid.js.org/intro/.
 * `capability` describes what this library can do beyond rendering:
 *  - 'edit'   → full structural WYSIWYG (semantic graph + ops)
 *  - 'render' → renders through mermaid, generic CST (statement selection,
 *               comments/frontmatter handling, lossless round-trip) only.
 */
export const DIAGRAM_TYPES: DiagramTypeInfo[] = [
  { id: 'wardley', name: 'Wardley Map', match: /^wardley(?:-beta)?(?=\s|%%|$)/, capability: 'edit', docsUrl: `${DOCS}/syntax/wardley.html` },
  { id: 'eventmodeling', name: 'Event Modeling', match: /^eventmodeling(?=\s|%%|$)/, capability: 'edit', docsUrl: `${DOCS}/syntax/eventmodeling.html` },
  { id: 'cynefin', name: 'Cynefin', match: /^cynefin(?:-beta)?(?=\s|:|$)/, capability: 'edit', docsUrl: `${DOCS}/syntax/cynefin.html` },
  { id: 'railroad', name: 'Railroad', match: /^railroad(?:-(?:ebnf|abnf|peg))?(?:-beta)?\s*(?:%%.*)?$/, capability: 'edit', docsUrl: `${DOCS}/syntax/railroad.html` },
  { id: 'venn', name: 'Venn', match: /^venn(?:-beta)?(?=\s|$)/, capability: 'edit', docsUrl: `${DOCS}/syntax/venn.html` },
  { id: 'ishikawa', name: 'Ishikawa', match: /^ishikawa(?:-beta)?(?=\s|$)/i, capability: 'edit', docsUrl: `${DOCS}/syntax/ishikawa.html` },
  { id: 'treeview', name: 'TreeView', match: /^treeView(?:-beta)?(?=\s|$)/, capability: 'edit', docsUrl: `${DOCS}/syntax/treeView.html` },
  { id: 'flowchart', name: 'Flowchart', match: /^(flowchart|graph)\b/, capability: 'edit', docsUrl: `${DOCS}/syntax/flowchart.html` },
  { id: 'sequence', name: 'Sequence Diagram', match: /^sequenceDiagram\b/, capability: 'edit', docsUrl: `${DOCS}/syntax/sequenceDiagram.html` },
  { id: 'class', name: 'Class Diagram', match: /^classDiagram(-v2)?\b/, capability: 'edit', docsUrl: `${DOCS}/syntax/classDiagram.html` },
  { id: 'state', name: 'State Diagram', match: /^stateDiagram(-v2)?\b/, capability: 'edit', docsUrl: `${DOCS}/syntax/stateDiagram.html` },
  { id: 'er', name: 'Entity Relationship', match: /^erDiagram\b/, capability: 'edit', docsUrl: `${DOCS}/syntax/entityRelationshipDiagram.html` },
  { id: 'journey', name: 'User Journey', match: /^journey\b/, capability: 'edit', docsUrl: `${DOCS}/syntax/userJourney.html` },
  { id: 'gantt', name: 'Gantt', match: /^gantt\b/, capability: 'edit', docsUrl: `${DOCS}/syntax/gantt.html` },
  { id: 'pie', name: 'Pie Chart', match: /^pie\b/, capability: 'edit', docsUrl: `${DOCS}/syntax/pie.html` },
  { id: 'quadrant', name: 'Quadrant Chart', match: /^quadrantChart\b/, capability: 'edit', docsUrl: `${DOCS}/syntax/quadrantChart.html` },
  { id: 'requirement', name: 'Requirement Diagram', match: /^requirement(Diagram)?\b/, capability: 'edit', docsUrl: `${DOCS}/syntax/requirementDiagram.html` },
  { id: 'gitgraph', name: 'Gitgraph', match: /^gitGraph\b/, capability: 'edit', docsUrl: `${DOCS}/syntax/gitgraph.html` },
  { id: 'c4', name: 'C4 Diagram', match: /^C4(Context|Container|Component|Dynamic|Deployment)\b/, capability: 'edit', docsUrl: `${DOCS}/syntax/c4.html` },
  { id: 'c4beta', name: 'C4 beta', match: /^c4-beta(?=\s|%%|$)/, capability: 'edit', docsUrl: 'https://github.com/mermaid-js/mermaid/blob/mermaid@13.0.0/packages/diagram-c4/grammar/c4beta.ebnf' },
  { id: 'mindmap', name: 'Mindmap', match: /^mindmap\b/, capability: 'edit', docsUrl: `${DOCS}/syntax/mindmap.html` },
  { id: 'timeline', name: 'Timeline', match: /^timeline\b/, capability: 'edit', docsUrl: `${DOCS}/syntax/timeline.html` },
  { id: 'zenuml', name: 'ZenUML', match: /^zenuml\b/, capability: 'edit', docsUrl: `${DOCS}/syntax/zenuml.html`, requiresPlugin: '@mermaid-js/mermaid-zenuml' },
  { id: 'usecase', name: 'Use Case', match: /^usecase(?:-beta)?(?=\s|$)/, capability: 'edit', docsUrl: `${DOCS}/syntax/usecase.html` },
  { id: 'sankey', name: 'Sankey', match: /^sankey(-beta)?\b/, capability: 'edit', docsUrl: `${DOCS}/syntax/sankey.html` },
  { id: 'xychart', name: 'XY Chart', match: /^xychart(-beta)?\b/, capability: 'edit', docsUrl: `${DOCS}/syntax/xyChart.html` },
  { id: 'block', name: 'Block Diagram', match: /^block(-beta)?\b/, capability: 'edit', docsUrl: `${DOCS}/syntax/block.html` },
  { id: 'packet', name: 'Packet', match: /^packet(-beta)?\b/, capability: 'edit', docsUrl: `${DOCS}/syntax/packet.html` },
  { id: 'kanban', name: 'Kanban', match: /^kanban\b/, capability: 'edit', docsUrl: `${DOCS}/syntax/kanban.html` },
  { id: 'architecture', name: 'Architecture', match: /^architecture(-beta)?\b/, capability: 'edit', docsUrl: `${DOCS}/syntax/architecture.html` },
  { id: 'radar', name: 'Radar', match: /^radar(-beta)?\b/, capability: 'edit', docsUrl: `${DOCS}/syntax/radar.html` },
  { id: 'treemap', name: 'Treemap', match: /^treemap(-beta)?\b/, capability: 'edit', docsUrl: `${DOCS}/syntax/treemap.html` },
  { id: 'swimlane', name: 'Swimlane', match: /^swimlane(?:-beta)?(?=\s|$)/, capability: 'edit', docsUrl: `${DOCS}/syntax/swimlanes.html` },
  { id: 'agentflow', name: 'Agentflow', match: /^agentflow(?:-beta)?(?=\s|$)/, capability: 'edit', docsUrl: `${DOCS}/syntax/agentflow.html` },
  { id: 'json', name: 'JSON', match: /^json(?:-beta)?\s*(?:%%.*)?$/, capability: 'edit', docsUrl: `${DOCS}/syntax/json.html` },
  { id: 'yaml', name: 'YAML', match: /^yaml(?:-beta)?\s*(?:%%.*)?$/, capability: 'edit', docsUrl: `${DOCS}/syntax/json.html` },
]

export function detectDiagramType(headerLine: string): DiagramTypeInfo | null {
  const trimmed = headerLine.trim()
  for (const t of DIAGRAM_TYPES) {
    if (t.match.test(trimmed)) return t
  }
  return null
}
