import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { EditorView } from '@codemirror/view'
import { MermaidCodeMirror } from '@visimer/codemirror'
import type { MermaidWysiwygEditor } from '@visimer/core'
import { track } from './analytics'
import { CYNEFIN_SAMPLE_CONFIG } from './sample-config'

/** Sample diagrams + chrome shared by the inline demo and /playground. */

export const PRESETS: Record<PresetKey, string> = {
  flowchart: `flowchart LR
    A[Write a doc] --> B{Needs a diagram?}
    B -->|Yes| C[Click a node to edit]
    B -->|No| D[Keep writing]
    C --> E[Source stays in sync]`,
  sequence: `sequenceDiagram
    participant H as Human
    participant E as Editor
    participant D as Diagram
    H->>E: Click a node
    E->>D: Rewrite label
    D-->>E: Re-render
    E-->>H: Source in sync`,
  class: `classDiagram
    class Editor {
      +String source
      +render()
      +selectNode()
    }
    class Diagram {
      +Node[] nodes
      +Edge[] edges
    }
    Editor --> Diagram : drives`,
  state: `stateDiagram-v2
    [*] --> Editing
    Editing --> Previewing : render
    Previewing --> Editing : click node
    Previewing --> [*] : done`,
  er: `erDiagram
    DOC ||--o{ DIAGRAM : contains
    DIAGRAM ||--|{ NODE : has
    NODE }o--o{ EDGE : connects`,
  gantt: `gantt
    title Release plan
    dateFormat YYYY-MM-DD
    section Build
    Editor core      :done, a1, 2026-01-01, 20d
    Visual editing   :active, a2, after a1, 15d
    section Ship
    Docs             :a3, after a2, 10d
    v1.0             :milestone, m1, after a3, 0d`,
  treeview: `treeView
  project/
    src/
      index.ts
    README.md`,
  json: `json
{
  "project": {
    "name": "Visimer",
    "version": 13,
    "editable": true
  }
}`,
  usecase: `usecase
actor Customer("Buyer")
systemBoundary Store["Shop"]
  Checkout("Pay")
end
Customer --> Checkout`,
  swimlane: `swimlane LR
  subgraph customer [Customer]
    request[Request]
  end
  subgraph support [Support]
    triage[Triage]
  end
  request -->|Handoff| triage`,
  ishikawa: `ishikawa
  Blurry photo
  Process
    Out of focus
  Equipment
    Lens`,
  yaml: `yaml
project:
  name: Visimer
tasks:
  - Draft
  - Review`,
  c4beta: `c4-beta container
person customer "Customer"
softwareSystem bank "Bank" {
  container api "API" "Service"
}
customer --> api : "Uses" "HTTPS"`,
  venn: `venn
  title Sets
  set A["Alpha"]
  set B["Beta"]`,
  railroad: `railroad-ebnf
accTitle: Mode alternatives
mode = "auto" ;`,
  agentflow: `agentflow
  accTitle: Team tasks
  flow team["Team"]
    task["Work"]@{ shape: task }
  end`,
  zenuml: `zenuml
  @Actor Alice as "Buyer"
  Bob
  Alice->Bob: Order
  Bob->Alice: Ready`,
  cynefin: `${CYNEFIN_SAMPLE_CONFIG}
cynefin
  complex
    "Investigate"
  clear
    "Restart"`,
  eventmodeling: `eventmodeling
  tf 01 ui CartUI
  tf 02 cmd AddItem
  tf 03 evt ItemAdded`,
  wardley: `wardley
  size [320, 240]
  anchor Customer [0.92, 0.20]
  component Portal [0.55, 0.55]
  component Data [0.25, 0.85]
  Customer -> Portal`,
}

export const TYPE_LABELS = {
  flowchart: 'Flowchart',
  sequence: 'Sequence',
  class: 'Class',
  state: 'State',
  er: 'ER',
  gantt: 'Gantt',
  treeview: 'TreeView',
  json: 'JSON',
  usecase: 'Use Case',
  swimlane: 'Swimlanes',
  ishikawa: 'Ishikawa',
  yaml: 'YAML',
  c4beta: 'C4 beta',
  venn: 'Venn',
  railroad: 'Railroad',
  agentflow: 'Agentflow',
  zenuml: 'ZenUML',
  cynefin: 'Cynefin',
  eventmodeling: 'Event Modeling',
  wardley: 'Wardley map',
} as const

export type PresetKey = keyof typeof TYPE_LABELS

export const PRESET_KEYS = Object.keys(TYPE_LABELS) as PresetKey[]
export const FEATURED_PRESET_KEYS: PresetKey[] = ['flowchart', 'sequence', 'class', 'state', 'er', 'gantt']
export const FEATURED_PRESETS = Object.fromEntries(FEATURED_PRESET_KEYS.map(key => [key, PRESETS[key]]))

const CONNECTABLE_TYPES = new Set(['flowchart', 'swimlane', 'state', 'class', 'er', 'usecase', 'c4beta'])

export function useConnectHint(editor: MermaidWysiwygEditor) {
  const subscribe = useCallback((notify: () => void) => {
    const offChange = editor.on('change', notify)
    const offDiagnostics = editor.on('diagnostics', notify)
    return () => { offChange(); offDiagnostics() }
  }, [editor])
  const snapshot = useCallback(() => {
    const type = editor.result.typeInfo
    return type?.capability === 'edit' &&
      (type.id === 'wardley' ? editor.result.lineItems?.connectable === true : CONNECTABLE_TYPES.has(type.id)) &&
      !editor.diagnostics.some(diagnostic => diagnostic.severity === 'error')
  }, [editor])
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

export function useCopy() {
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const copy = async (text: string, key: string, onCopied?: () => void) => {
    if (!navigator.clipboard) return
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      return
    }
    onCopied?.()
    setCopiedKey(key)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setCopiedKey(null), 1400)
  }
  return { copiedKey, copy }
}

export function CopyStatus({ copied }: { copied: boolean }) {
  return (
    <span className="sr-only" role="status">
      {copied ? 'Copied to clipboard' : ''}
    </span>
  )
}

export function scrollBehavior(): ScrollBehavior {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
}

export const mono = "'JetBrains Mono', monospace"

export function Logo({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" style={{ flex: 'none' }} aria-hidden>
      <path d="M10 32h10" stroke="var(--visimer-mark, #0E7C6B)" strokeWidth="5" />
      <circle cx="7.5" cy="32" r="5" fill="var(--visimer-mark, #0E7C6B)" />
      <rect x="20" y="13" width="39.5" height="38" rx="8" stroke="var(--visimer-mark, #0E7C6B)" strokeWidth="5" />
      <path d="m28 28 5.7 8.5 5.7-8.5m9.6-3v14" stroke="currentColor" strokeWidth="4.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function Wordmark() {
  return (
    <span>
      Visi<span style={{ color: 'var(--visimer-mark, #0E7C6B)' }}>mer</span>
    </span>
  )
}

/**
 * The demo's source pane IS the published CodeMirror binding: two-way sync,
 * mermaid syntax highlighting, entity highlights on canvas selection, and the
 * engine's unified undo — nothing site-specific beyond styling.
 */
export function CodeMirrorPane({ editor }: { editor: MermaidWysiwygEditor }) {
  const hostRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!hostRef.current) return
    // wrap long lines — on phones the pane is full-width but short, and a
    // clipped line with no scroll affordance reads as missing code
    const cm = new MermaidCodeMirror(hostRef.current, editor, [EditorView.lineWrapping])
    return () => cm.destroy()
  }, [editor])
  return <div ref={hostRef} className="demo-cm" />
}

/**
 * Tracks clicks on the canvas corner zoom controls (zoom in / zoom out /
 * fit). The buttons are rendered by @visimer/dom, so the site listens by
 * delegation instead of teaching the package about analytics.
 */
export function useCanvasControlTracking() {
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const btn = (e.target as Element | null)?.closest?.('.mw-zoom-btn:not(.mw-navigate)')
      if (!btn) return
      const title = btn.getAttribute('title') ?? ''
      const control = /out/i.test(title) ? 'zoom-out' : /in\b/i.test(title) ? 'zoom-in' : 'fit'
      track('canvas_zoom_control', { control })
    }
    // capture phase: the package's buttons stopPropagation on their clicks
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [])
}

// ---- code <-> URL hash codec ----
// The playground keeps the current source in `#code=<base64url(utf8)>` so the
// address bar is always a share link. No compression: sample-sized diagrams
// stay comfortably under URL limits, and zero deps beats shaving bytes.

export function encodeCode(code: string): string {
  const bytes = new TextEncoder().encode(code)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

export function decodeCode(encoded: string): string | null {
  try {
    const b64 = encoded.replaceAll('-', '+').replaceAll('_', '/')
    const bin = atob(b64)
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))
  } catch {
    return null
  }
}

/** URL for the dedicated playground carrying `code` (omit for the default sample). */
export function playgroundUrl(code?: string): string {
  return code ? `/playground#code=${encodeCode(code)}` : '/playground'
}

export function codeFromHash(hash: string): string | null {
  const m = hash.match(/code=([A-Za-z0-9_-]+)/)
  return m ? decodeCode(m[1]) : null
}
