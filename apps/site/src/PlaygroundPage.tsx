import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react'
import { MermaidCanvas, useMermaidEditor } from '@visimer/react'
import { track } from './analytics'
import { usePresetCanvas } from './preset-renderer'
import {
  CodeMirrorPane,
  Logo,
  PRESETS,
  PRESET_KEYS,
  TYPE_LABELS,
  type PresetKey,
  codeFromHash,
  encodeCode,
  mono,
  themeConfig,
  useCanvasControlTracking,
} from './playground-shared'

/**
 * The dedicated playground at /playground. The address bar is the document:
 * every edit lands in `#code=` (debounced replaceState), so a refresh keeps
 * your work and copying the URL shares it. Samples live in a menu that
 * resets the source to the chosen diagram type.
 */
export default function PlaygroundPage() {
  const initialCode = useMemo(() => codeFromHash(window.location.hash) ?? PRESETS.flowchart, [])
  const { editor } = useMermaidEditor(initialCode)
  const presetCanvas = usePresetCanvas(PRESETS)
  useCanvasControlTracking()

  const [skin, setSkin] = useState<'light' | 'dark'>('dark')
  const [menuOpen, setMenuOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const [shareCopied, setShareCopied] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const samplesButton = useRef<HTMLButtonElement>(null)
  const samplesId = useId()

  // keep the URL current with the source (debounced; replaceState adds no
  // history entries, so back/forward still just leaves the page)
  useEffect(() => {
    let timer: number | undefined
    const off = editor.on('change', () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        window.history.replaceState(null, '', `#code=${encodeCode(editor.code)}`)
      }, 400)
    })
    return () => {
      window.clearTimeout(timer)
      off()
    }
  }, [editor])

  // pasting a share link into an already-open tab only changes the hash (no
  // reload) — adopt the incoming code so the link still "opens"
  useEffect(() => {
    const onHash = () => {
      const incoming = codeFromHash(window.location.hash)
      if (incoming != null && incoming !== editor.code) {
        editor.setCode(incoming, 'api')
      }
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [editor])

  // the activation signals, same shape as the inline demo's
  const editTracked = useRef({ canvas: false, code: false })
  useEffect(() => {
    return editor.on('change', ({ origin }) => {
      if (origin === 'canvas' && !editTracked.current.canvas) {
        editTracked.current.canvas = true
        track('playground_visual_edit')
      }
      if (origin === 'code' && !editTracked.current.code) {
        editTracked.current.code = true
        track('playground_code_edit')
      }
    })
  }, [editor])

  // samples menu: outside click / Esc closes
  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setMenuOpen(false)
      if (menuRef.current?.contains(document.activeElement)) samplesButton.current?.focus()
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  const loadSample = (k: PresetKey) => {
    editor.setCode(PRESETS[k], 'api')
    presetCanvas.renderPreset()
    setMenuOpen(false)
    samplesButton.current?.focus()
    track('preset_switched', { preset: k, surface: 'playground-page' })
  }

  const copySource = () => {
    void navigator.clipboard?.writeText(editor.code)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1400)
  }

  const share = () => {
    // make sure the hash is current before copying (the debounce may not
    // have fired yet)
    window.history.replaceState(null, '', `#code=${encodeCode(editor.code)}`)
    void navigator.clipboard?.writeText(window.location.href)
    track('share_link_copied')
    setShareCopied(true)
    window.setTimeout(() => setShareCopied(false), 1400)
  }

  const dark = skin === 'dark'
  const chromeBorder = 'var(--pg-border)'
  const paneBg = 'var(--demo-pane)'
  const previewBg = 'var(--demo-canvas)'
  const paneText = 'var(--demo-text)'

  const chromeLabel: CSSProperties = {
    fontSize: 11.5,
    color: 'var(--demo-hint)',
    fontWeight: 500,
  }

  return (
    <div
      className="visimer-site visimer-editor visimer-playground"
      data-skin={skin}
      style={{
        // svh (not dvh) so the canvas doesn't jump when mobile browsers hide
        // or reveal the URL bar mid-scroll. svh always reports the SHORT
        // viewport (URL bar visible) so the height stays constant.
        height: '100svh',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <div
        className="pg-toolbar"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          flexWrap: 'wrap',
          padding: '10px 14px',
          borderBottom: `1px solid ${chromeBorder}`,
        }}
      >
        <a
          href="/"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 9,
            fontWeight: 600,
            letterSpacing: '-0.02em',
            fontSize: 15.5,
            marginRight: 4,
          }}
        >
          <Logo size={24} />
          Visimer
          <span style={{ ...chromeLabel, fontWeight: 600, marginLeft: 2 }}>Playground</span>
        </a>
        <div
          className="pg-controls"
          style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}
        >
          <div ref={menuRef} style={{ position: 'relative' }}>
            <button
              type="button"
              ref={samplesButton}
              onClick={() => setMenuOpen((o) => !o)}
              aria-expanded={menuOpen}
              aria-controls={samplesId}
              className="demo-control"
            >
              ⌗ Samples ▾
            </button>
            <div id={samplesId} role="group" aria-label="Diagram samples" className="visimer-playground-menu" hidden={!menuOpen}>
              <span style={{ ...chromeLabel, fontSize: 10.5, textTransform: 'uppercase', letterSpacing: '0.07em', padding: '5px 9px 4px' }}>
                Load sample
              </span>
              {PRESET_KEYS.map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => loadSample(k)}
                  className="demo-control"
                >
                  {TYPE_LABELS[k]}
                </button>
              ))}
            </div>
          </div>
          <button type="button" onClick={() => setSkin(dark ? 'light' : 'dark')} className="demo-control">
            {dark ? '☾ Dark' : '☀ Light'}
          </button>
          <button
            type="button"
            className="pg-share-btn demo-control demo-control-primary"
            onClick={share}
          >
            {shareCopied ? 'Link copied' : '↗ Share'}
          </button>
        </div>
      </div>

      <div
        className="pg-grid pg-grid-full"
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 0.9fr) minmax(0, 1.15fr)',
          flex: 1,
          minHeight: 0,
        }}
      >
        <div
          className={dark ? 'pg-code-pane demo-pane demo-pane-dark' : 'pg-code-pane demo-pane'}
          style={{
            display: 'flex',
            flexDirection: 'column',
            minHeight: 0,
            background: paneBg,
            borderRight: `1px solid ${chromeBorder}`,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              height: 44, padding: '0 14px', flex: 'none',
              borderBottom: `1px solid ${chromeBorder}`,
            }}
          >
            <span style={{ width: 9, height: 9, borderRadius: 99, background: 'var(--demo-action)' }} />
            <span style={{ fontFamily: mono, fontSize: 12.5, color: paneText }}>diagram.mmd</span>
            <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
              <button type="button" onClick={copySource} className="demo-control demo-control-source">
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>
          <CodeMirrorPane editor={editor} />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, background: paneBg }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              height: 44, padding: '0 14px', flex: 'none',
              borderBottom: `1px solid ${chromeBorder}`,
            }}
          >
            <span style={{ fontSize: 12.5, fontWeight: 600, color: paneText }}>Preview</span>
            <span className="pg-hint-long" style={chromeLabel}>
              click to select · double-click to edit · alt + drag to connect · pinch to zoom
            </span>
            <span className="pg-hint-short" style={chromeLabel}>
              tap to select · double-tap to edit · pinch to zoom
            </span>
          </div>
          <div style={{ position: 'relative', flex: 1, minHeight: 0 }}>
            <MermaidCanvas
              editor={editor}
              mermaid={presetCanvas.mermaid}
              onReady={presetCanvas.onReady}
              mermaidConfig={themeConfig(dark ? 'electric' : 'light')}
              accentColor="#344908"
              panZoom
              className="site-demo-canvas"
              style={{
                backgroundColor: previewBg,
                minHeight: 0,
              }}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
