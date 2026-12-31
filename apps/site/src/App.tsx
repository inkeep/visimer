import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { MermaidCanvas, useMermaidEditor } from '@visimer/react'
import { track } from './analytics'
import { useEditorTheme } from './editor-theme'
import { HeroMermaid } from './hero-mermaid/HeroMermaid'
import { HERO_FIRST_LINE, HERO_SECOND_LINE, HERO_SUBHEAD } from './hero-copy'
import { usePresetCanvas } from './preset-renderer'
import {
  CodeMirrorPane,
  Logo,
  Wordmark,
  CopyStatus,
  PRESETS,
  FEATURED_PRESET_KEYS,
  FEATURED_PRESETS,
  TYPE_LABELS,
  scrollBehavior,
  useCopy,
  type PresetKey,
  mono,
  playgroundUrl,
  useCanvasControlTracking,
  useConnectHint,
} from './playground-shared'
import {
  ClosingCta,
  DiagramTypes,
  FeatureBento,
  GitHubMark,
  HowItWorks,
  Integrate,
  OpenKnowledgeBand,
  REPO,
  REPO_URL,
  SiteFooter,
  StatStrip,
} from './home-sections'
import './home.css'

const homePresets = {
  ...PRESETS,
  flowchart: `flowchart LR
  A[Messy draft] --> B[Click me]
  B --> C[Looks good]`,
}

export default function App() {
  const [type, setType] = useState<PresetKey>('flowchart')
  const { editor } = useMermaidEditor(homePresets.flowchart)
  const canConnect = useConnectHint(editor)
  const presetCanvas = usePresetCanvas(FEATURED_PRESETS, editor)
  const { skin, toggle, mermaidConfig, onReady } = useEditorTheme(editor, presetCanvas.onReady)

  useCanvasControlTracking()

  useEffect(() => {
    if (window.location.hash === '#diagrams') {
      document.getElementById('diagrams')?.scrollIntoView({ block: 'start' })
    }
  }, [])

  // Expanding hands off to the dedicated /playground page, carrying the
  // current source in the URL hash so nothing is lost in the jump.
  const goToPlayground = () => {
    track('playground_expanded')
    window.location.href = playgroundUrl(editor.code)
  }
  const { copiedKey: sourceCopied, copy: copyText } = useCopy()
  const [ghStars, setGhStars] = useState<number | null>(null)

  const showPreset = (next: PresetKey) => {
    editor.setCode(homePresets[next], 'api')
    presetCanvas.renderPreset()
  }
  const switchType = (next: PresetKey) => {
    setType(next)
    showPreset(next)
    track('preset_switched', { preset: next })
  }
  const tryPreset = (next: PresetKey) => {
    switchType(next)
    document.querySelector<HTMLButtonElement>(`#demo [data-preset="${next}"]`)?.focus({ preventScroll: true })
    document.getElementById('demo')?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' })
  }

  // The activation signals: did this visitor actually edit the diagram —
  // visually (canvas gesture) or textually (source pane)? Once per session
  // each, so live-commit keystrokes don't spew events.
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

  useEffect(() => {
    fetch(`https://api.github.com/repos/${REPO}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return
        if (typeof d.stargazers_count === 'number') setGhStars(d.stargazers_count)
      })
      .catch(() => {})
  }, [])

  const starCount =
    ghStars == null ? null : ghStars >= 1000 ? `${(ghStars / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(ghStars)
  const starsLabel = starCount ?? 'Star'
  const reset = () => showPreset(type)

  const chromeBorder = 'var(--pg-border)'
  const paneBg = 'var(--demo-pane)'
  const previewBg = 'var(--demo-canvas)'
  const hintColor = 'var(--demo-hint)'
  const paneText = 'var(--demo-text)'

  const chromeLabel: CSSProperties = {
    fontSize: 11.5,
    color: hintColor,
    fontWeight: 500,
  }

  return (
    <div className="visimer-site">
      <header className="site-header home-header">
        <div className="site-header-row home-header-row">
          <a className="home-brand" href="#top"><Logo size={30} /><Wordmark /></a>
          <nav className="site-nav home-nav" aria-label="Main">
            <a href="#demo">Playground</a>
            <a href="#diagrams">Diagrams</a>
            <a href="#how">How it works</a>
            <a href="#install">Install</a>
          </nav>
          <a className="home-repo" href={REPO_URL} aria-label={starCount ? `Star on GitHub, ${starCount} stars` : 'Star on GitHub'}>
            <GitHubMark /> {starsLabel}
          </a>
        </div>
      </header>
      <div className="home-star-callout" aria-hidden="true">
        <span>Leave a star!</span>
        <svg viewBox="0 0 34 34" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 30 C16 28, 26 20, 28 6 M28 6 L21.5 9.5 M28 6 L29.5 13" />
        </svg>
      </div>
      <main id="top">
        <section className="hero-section">
          <h1 className="hero-title">{HERO_FIRST_LINE}<br />{HERO_SECOND_LINE}</h1>
          <p className="hero-sub">{HERO_SUBHEAD}</p>
          <div className="cta-row">
            <a className="btn btn-dark" href="/playground" onClick={() => track('playground_cta_clicked', { location: 'hero' })}>
              Open full playground
            </a>
            <a className="btn btn-light" href="#install">Put it in your app</a>
          </div>
        </section>

        <section id="demo" className="home-section home-section-demo visimer-editor" data-skin={skin} aria-label="Inline Mermaid playground">
          <HeroMermaid />
          <div
            style={{
              background: paneBg,
              border: `1px solid ${chromeBorder}`,
              overflow: 'hidden',
              borderRadius: 10,
            }}
          >
            <div
              className="pg-toolbar"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                flexWrap: 'wrap',
                padding: '12px 14px',
                borderBottom: `1px solid ${chromeBorder}`,
              }}
            >
              <div className="pg-presets" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {FEATURED_PRESET_KEYS.map((k) => (
                  <button
                    key={k}
                    type="button"
                    data-preset={k}
                    aria-pressed={type === k}
                    onClick={() => switchType(k)}
                    className="demo-control"
                  >
                    {TYPE_LABELS[k]}
                  </button>
                ))}
              </div>
              <div
                className="pg-controls"
                style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}
              >
                <button type="button" className="demo-control" {...toggle}>
                  {skin === 'dark' ? '☾ Dark' : '☀ Light'}
                </button>
                <button
                  type="button"
                  className="pg-expand-btn demo-control"
                  onClick={goToPlayground}
                  aria-label="Open the full playground page with the current diagram"
                  title="Open the full playground"
                >
                  ⛶ Expand
                </button>
              </div>
            </div>

            <div
              className="pg-grid"
              style={{
                display: 'grid',
                gridTemplateColumns: 'minmax(0, 1.25fr) minmax(0, 1fr)',
              }}
            >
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
                    double-click to edit{canConnect ? ' · alt + drag to connect' : ''} · Pan &amp; zoom to explore
                  </span>
                  <span className="pg-hint-short" style={chromeLabel}>
                    tap to expand · drag or pinch · double-tap to edit
                  </span>
                </div>
                <div style={{ position: 'relative', flex: 1, minHeight: 0 }}>
                  <MermaidCanvas
                    editor={editor}
                    mermaid={presetCanvas.mermaid}
                    onReady={onReady}
                    mermaidConfig={mermaidConfig}
                    accentColor="var(--demo-action)"
                    panZoom
                    className="site-demo-canvas"
                    style={{
                      backgroundColor: previewBg,
                      minHeight: 0,
                    }}
                  />
                </div>
              </div>

              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  minHeight: 0,
                  background: paneBg,
                }}
                className="pg-code-pane pg-inline-pane demo-pane"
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
                  <span style={{ fontFamily: mono, fontSize: 12.5, color: paneText }}>{type}.mmd</span>
                  <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
                    <CopyStatus copied={sourceCopied !== null} />
                    <button type="button" className="demo-control demo-control-source" onClick={() => void copyText(editor.code, 'source')}>
                      {sourceCopied ? 'Copied' : 'Copy'}
                    </button>
                    <button type="button" className="demo-control demo-control-source" onClick={reset}>
                      Reset
                    </button>
                  </div>
                </div>
                <CodeMirrorPane editor={editor} />
              </div>
            </div>
          </div>
          <p style={{ textAlign: 'center', color: 'var(--ink-3)', fontSize: 13.5, marginTop: 14 }}>
            Poke the diagram. Double-click a label or click any shape to restyle it. The code pane keeps up.
          </p>
        </section>

        <StatStrip />
        <DiagramTypes onTry={tryPreset} />
        <HowItWorks />
        <FeatureBento />
        <Integrate />
        <OpenKnowledgeBand />
        <ClosingCta starCount={starCount} />
        <SiteFooter />
      </main>
    </div>
  )
}
