import { useEffect, useRef, useState } from 'react'
import { EditorView } from '@codemirror/view'
import { MermaidCodeMirror } from '@visimer/codemirror'
import type { MermaidWysiwygEditor } from '@visimer/core'
import { track } from './analytics'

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
}

export const TYPE_LABELS = {
  flowchart: 'Flowchart',
  sequence: 'Sequence',
  class: 'Class',
  state: 'State',
  er: 'ER',
  gantt: 'Gantt',
} as const

export type PresetKey = keyof typeof TYPE_LABELS

export const PRESET_KEYS = Object.keys(TYPE_LABELS) as PresetKey[]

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

/**
 * One mermaid palette per color mode — no user-facing theme picker. Light is
 * the site's paper palette (cream surfaces, teal primaries, gold accents).
 * Dark follows Open Knowledge's mermaid treatment — node fills with no
 * visible outline, muted connector strokes instead of mermaid's harsh
 * near-white lines, clusters as darker tiers, notes as a bold gold callout —
 * transposed into the site's warm dark tones. Plain hex on purpose: mermaid
 * runs color math over these strings, so CSS variables don't survive.
 */
export function themeConfig(mode: 'light' | 'dark' | 'electric'): Record<string, unknown> {
  const base = { fontFamily: '"Inter", sans-serif' }
  if (mode === 'electric') {
    return {
      theme: 'base',
      themeVariables: {
        ...base,
        background: '#C7FF00',
        primaryColor: '#E9FF9E',
        primaryBorderColor: '#243100',
        primaryTextColor: '#101504',
        secondaryColor: '#DAFF5C',
        tertiaryColor: '#F2FFC2',
        lineColor: '#243100',
        textColor: '#101504',
        edgeLabelBackground: '#C7FF00',
      },
    }
  }
  if (mode === 'dark') {
    return {
      theme: 'base',
      themeVariables: {
        ...base,
        darkMode: true,
        background: '#17140F',
        primaryColor: '#26221B',
        primaryTextColor: '#EDE7DA',
        primaryBorderColor: '#26221B',
        secondaryColor: '#2C2720',
        secondaryTextColor: '#EDE7DA',
        secondaryBorderColor: '#3A342A',
        tertiaryColor: '#322C24',
        tertiaryTextColor: '#EDE7DA',
        tertiaryBorderColor: '#3A342A',
        mainBkg: '#26221B',
        textColor: '#EDE7DA',
        lineColor: '#6B655A',
        defaultLinkColor: '#6B655A',
        // NOT the fill color (the OK borderless-node trick): class diagrams
        // draw their compartment dividers with this same stroke, so it has to
        // stay faintly visible
        nodeBorder: '#3A342A',
        clusterBkg: '#1E1A14',
        clusterBorder: '#3A342A',
        edgeLabelBackground: '#17140F',
        titleColor: '#A39D90',
        actorBkg: '#26221B',
        actorBorder: '#3A342A',
        actorTextColor: '#EDE7DA',
        actorLineColor: '#544E42',
        signalColor: '#8F887A',
        signalTextColor: '#A39D90',
        labelBoxBkgColor: '#26221B',
        labelBoxBorderColor: '#544E42',
        labelTextColor: '#A39D90',
        loopTextColor: '#A39D90',
        noteBkgColor: '#C9A227',
        noteTextColor: '#1C1A17',
        noteBorderColor: '#C9A227',
        activationBkgColor: '#322C24',
        activationBorderColor: '#464034',
      },
    }
  }
  return {
    theme: 'base',
    themeVariables: {
      ...base,
      primaryColor: '#EAF3F0',
      primaryBorderColor: '#0E7C6B',
      primaryTextColor: '#1C1A17',
      lineColor: '#8A9B96',
      secondaryColor: '#F5E9C9',
      secondaryBorderColor: '#C9A227',
      tertiaryColor: '#FBF9F4',
      tertiaryBorderColor: '#E6E0D4',
      noteBkgColor: '#F5E9C9',
      noteTextColor: '#1C1A17',
      noteBorderColor: '#C9A227',
    },
  }
}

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
      const btn = (e.target as Element | null)?.closest?.('.mw-zoom-btn')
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
