import { useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { track } from './analytics'
import { HERO_LICENSE } from './hero-copy'
import { CopyStatus, FEATURED_PRESET_KEYS, Logo, PRESETS, PRESET_KEYS, TYPE_LABELS, Wordmark, playgroundUrl, useCopy, type PresetKey } from './playground-shared'

export const REPO = 'inkeep/visimer'
export const REPO_URL = `https://github.com/${REPO}`
export const NPM_URL = 'https://www.npmjs.com/package/@visimer/react'
export const LAUNCH_POST_URL = 'https://openknowledge.ai/blog/edit-mermaid-diagrams-visually'
export const OK_URL = 'https://openknowledge.ai'
export const INSTALL_CMD = 'npm i @visimer/react mermaid'

export function GitHubMark({ size = 15, color = 'currentColor' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill={color} aria-hidden>
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.5 7.5 0 0 1 2-.27c.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  )
}

export function SectionHeader({
  index,
  eyebrow,
  title,
  sub,
  align = 'center',
}: {
  index: string
  eyebrow: string
  title: ReactNode
  sub?: ReactNode
  align?: 'center' | 'left'
}) {
  return (
    <div className={`section-header section-header-${align}`}>
      <div className="eyebrow">
        <span className="eyebrow-index" aria-hidden>
          {index}
        </span>
        <span className="eyebrow-sep" aria-hidden>
          /
        </span>
        {eyebrow}
      </div>
      <h2 className="section-title">{title}</h2>
      {sub ? <p className="section-sub">{sub}</p> : null}
    </div>
  )
}

export function InstallPill({ location }: { location: string }) {
  const { copiedKey, copy } = useCopy()
  return (
    <>
      <button
        type="button"
        className="install-pill"
        onClick={() => void copy(INSTALL_CMD, 'install', () => track('install_copied', { location }))}
      >
        <span className="install-pill-prompt" aria-hidden>
          $
        </span>
        <span>{INSTALL_CMD}</span>
        <span className="install-pill-copy" aria-hidden>
          {copiedKey ? 'Copied' : 'Copy'}
        </span>
        <span className="sr-only">Copy</span>
      </button>
      <CopyStatus copied={copiedKey !== null} />
    </>
  )
}


type Support = 'structural' | 'item' | 'partial'

const DIAGRAM_TYPES: Array<{ name: string; doc: string; support: Support; preset?: PresetKey; detail?: string }> = [
  { name: 'Flowchart', doc: 'flowchart', support: 'structural', preset: 'flowchart' },
  { name: 'Sequence', doc: 'sequenceDiagram', support: 'structural', preset: 'sequence' },
  { name: 'State', doc: 'stateDiagram', support: 'structural', preset: 'state' },
  { name: 'Class', doc: 'classDiagram', support: 'structural', preset: 'class' },
  { name: 'ER', doc: 'entityRelationshipDiagram', support: 'structural', preset: 'er' },
  { name: 'Pie', doc: 'pie', support: 'structural' },
  { name: 'Gantt', doc: 'gantt', support: 'structural', preset: 'gantt' },
  { name: 'Journey', doc: 'userJourney', support: 'item' },
  { name: 'Timeline', doc: 'timeline', support: 'item' },
  { name: 'Quadrant', doc: 'quadrantChart', support: 'item' },
  { name: 'Kanban', doc: 'kanban', support: 'item' },
  { name: 'Mindmap', doc: 'mindmap', support: 'item' },
  { name: 'Treemap', doc: 'treemap', support: 'item' },
  { name: 'TreeView', doc: 'treeview', support: 'partial', preset: 'treeview', detail: 'Edit names; add children or siblings. No deletion.' },
  { name: 'JSON', doc: 'json', support: 'partial', preset: 'json', detail: 'Edit visible string, number and boolean values; add object properties. No deletion.' },
  { name: 'Use Case', doc: 'usecase', support: 'partial', preset: 'usecase', detail: 'Edit actors, use cases and boundaries; add actors or use cases and connect them. No deletion.' },
  { name: 'Swimlanes', doc: 'swimlane', support: 'partial', preset: 'swimlane', detail: 'Edit labels, add lanes or steps and connect them. No deleting steps or links to lanes.' },
  { name: 'Ishikawa', doc: 'ishikawa', support: 'partial', preset: 'ishikawa', detail: 'Edit the problem and causes; add causes or subcauses. No deletion.' },
  { name: 'YAML', doc: 'json', support: 'partial', preset: 'yaml', detail: 'Edit visible nonempty single-line strings, numbers or booleans; add to nonempty block maps or nonempty nested lists. No deletion.' },
  { name: 'Venn', doc: 'venn', support: 'partial', preset: 'venn', detail: 'Edit set and labeled overlap names; add sets. Add one overlap only with exactly two unambiguous sets and no existing overlap. Text-node diagrams are view-only. No deletion.' },
  { name: 'Railroad', doc: 'railroad', support: 'partial', preset: 'railroad', detail: 'Edit unique literals and add alternatives in single-line literal-only rules (IR, EBNF, ABNF, PEG). One complex rule makes the diagram view-only. No deletion.' },
  { name: 'Agentflow', doc: 'agentflow', support: 'partial', preset: 'agentflow', detail: 'Edit explicit labels; add tasks in unambiguous flows when the source has no word view, backslash, & or *. No connection or deletion.' },
  { name: 'ZenUML', doc: 'zenuml', support: 'partial', preset: 'zenuml', detail: 'Edit and insert after participants or messages in simple flat diagrams with explicit participants and unique labels. Inserted messages keep the same endpoints. Nested or unsupported syntax is view-only. No deletion.' },
  { name: 'Cynefin', doc: 'cynefin', support: 'partial', preset: 'cynefin', detail: 'Edit double-quoted decisions; add items in declared domains. Formatted or ambiguous diagrams can be view-only. Accessibility metadata prevents editing. No transition editing or deletion.' },
  { name: 'Event Modeling', doc: 'eventmodeling', support: 'partial', preset: 'eventmodeling', detail: 'Rename unique frames and add independent frames after a unique final frame. Data or unsupported declarations make the diagram view-only. No connection or deletion.' },
  { name: 'Wardley map', doc: 'wardley', support: 'partial', preset: 'wardley', detail: 'Rename components or anchors; edit coordinates, add nearby or connect distinct items. Flat maps with unique simple names only. Notes, pipelines or accessibility metadata make the map view-only. No deletion or unanchored insertion.' },
  { name: 'Packet', doc: 'packet', support: 'item' },
  { name: 'Sankey', doc: 'sankey', support: 'item' },
  { name: 'Radar', doc: 'radar', support: 'item' },
  { name: 'Gitgraph', doc: 'gitgraph', support: 'item' },
  { name: 'XY chart', doc: 'xyChart', support: 'item' },
  { name: 'Requirement', doc: 'requirementDiagram', support: 'item' },
  { name: 'C4 (classic)', doc: 'c4', support: 'item' },
  { name: 'C4 beta', doc: 'c4', support: 'partial', preset: 'c4beta', detail: 'Rename elements, add similar elements or add inside boundaries, and connect. No deletion or relation-label editing.' },
  { name: 'Architecture', doc: 'architecture', support: 'item' },
  { name: 'Block', doc: 'block', support: 'item' },
]


const SUPPORT_LABEL: Record<Support, string> = {
  structural: 'Structural editing',
  item: 'Item editing',
  partial: 'Partial editing',
}

export function DiagramTypes({ onTry }: { onTry: (preset: PresetKey) => void }) {
  return (
    <section id="diagrams" className="home-section">
      <SectionHeader
        index="01"
        eyebrow="Diagram support"
        title={
          <>
            Not just <span className="accent">flowcharts.</span>
          </>
        }
        sub="Explore supported diagrams and try the examples. Editing capabilities vary by diagram."
      />
      <div className="support-legend">
        <span className="support-key support-key-structural">
          <i /> Structural editing <em>connect nodes, reorder messages or change shapes, depending on the diagram</em>
        </span>
        <span className="support-key support-key-item">
          <i /> Item editing <em>select, edit in place, add, delete where supported</em>
        </span>
        <span className="support-key support-key-item">
          <i /> Partial editing <em>specific actions vary; see each type</em>
        </span>
      </div>
      <ul className="type-grid">
        {DIAGRAM_TYPES.map((t) => {
          const featured = t.preset != null && FEATURED_PRESET_KEYS.includes(t.preset)
          const body = (
            <>
              <span className="type-heading">
                <span className="type-name">{t.name}</span>
                {t.preset ? (
                  <span className="type-try">
                    Try it <span aria-hidden>{featured ? '↑' : '→'}</span>
                  </span>
                ) : null}
              </span>
              <span className={`type-badge type-badge-${t.support}`}>{SUPPORT_LABEL[t.support]}</span>
              {t.detail ? <span className="type-detail">{t.detail}</span> : null}
            </>
          )
          const preset = t.preset
          return (
            <li key={t.name}>
              {preset && !featured ? (
                <a
                  className="type-tile type-tile-live"
                  href={playgroundUrl(PRESETS[preset])}
                  onClick={() => track('diagram_type_tried', { preset }, true)}
                >
                  {body}
                </a>
              ) : preset ? (
                <button
                  type="button"
                  className="type-tile type-tile-live"
                  title={`Load the ${TYPE_LABELS[preset]} sample into the playground`}
                  onClick={() => {
                    track('diagram_type_tried', { preset })
                    onTry(preset)
                  }}
                >
                  {body}
                </button>
              ) : (
                <a className="type-tile" href={`https://mermaid.js.org/syntax/${t.doc}.html`} target="_blank" rel="noreferrer">
                  {body}
                </a>
              )}
            </li>
          )
        })}
        <li>
          <a className="type-tile type-tile-more" href={`${REPO_URL}#diagram-support`}>
            <span className="type-name">Full support matrix</span>
            <span className="type-more-link">On GitHub →</span>
          </a>
        </li>
      </ul>
    </section>
  )
}

export function HowItWorks() {
  return (
    <section id="how" className="home-section">
      <SectionHeader
        index="02"
        eyebrow="How it works"
        title={
          <>
            Real Mermaid in. <span className="accent">Real Mermaid out.</span>
          </>
        }
        sub="No knockoff renderer and no mystery JSON file. Just a visual layer over standard Mermaid that only touches what you edit."
      />
      <ol className="steps">
        <li className="step">
          <div className="step-num">01</div>
          <h3>Your Mermaid draws it</h3>
          <p>Everything renders through your own <code>mermaid</code> instance, so what you see is real Mermaid output, not an imitation.</p>
          <pre className="step-visual">
            <span className="tok-k">flowchart</span> LR{'\n'}
            {'  '}A[Start] <span className="tok-o">--&gt;</span> B{'{'}OK?{'}'}
          </pre>
        </li>
        <li className="step">
          <div className="step-num">02</div>
          <h3>Visimer connects the dots</h3>
          <p>Every shape and arrow on screen stays linked to the exact characters it came from in your source.</p>
          <pre className="step-visual">
            <span className="tok-c">{'<g data-ast="n:B">'}</span>
            {'\n'}
            {'  '}<span className="tok-o">→</span> line 2, col 18–20
          </pre>
        </li>
        <li className="step">
          <div className="step-num">03</div>
          <h3>Clean edits write back</h3>
          <p>Rename a box or flip an arrow and only those few characters change. Your comments stay right where you left them.</p>
          <pre className="step-visual">
            <span className="diff-del">-  A[Start] --&gt; B{'{'}OK?{'}'}</span>
            <span className="diff-add">+  A[Start] --&gt; B{'{'}Ship it?{'}'}</span>
          </pre>
        </li>
      </ol>
    </section>
  )
}

const FEATURES: Array<{ mark: string; title: string; body: string; span?: boolean; wide?: boolean }> = [
  {
    mark: 'Aa',
    title: 'Type right on the boxes',
    body: 'Double-click any label and edit in place. Nodes grow with your text.',
  },
  {
    mark: '⟶',
    span: true,
    title: 'Drag to wire things up',
    body: 'Draw edges between nodes, states, classes, entities, and participants. Drag sequence arrows up or down to reorder them.',
  },
  {
    mark: '◇',
    title: 'Popovers where you need them',
    body: 'Swap shapes, arrows, colors, cardinalities, fragments, and notes without digging through docs.',
  },
  {
    mark: '⌘Z',
    title: 'One ⌘Z for everything',
    body: 'Click on the canvas, tweak the code, and undo walks back through both.',
  },
  {
    mark: '!',
    title: 'No blank-screen panic',
    body: 'Halfway through typing a line? The last working diagram stays put until your syntax parses again.',
  },
  {
    mark: '≡',
    title: 'Respects your file',
    body: 'Comments, directives, and edge-case syntax stay untouched. Safe on hand-crafted diagrams and AI drafts alike.',
    wide: true,
  },
]

export function FeatureBento() {
  return (
    <section id="features" className="home-section">
      <SectionHeader
        index="03"
        eyebrow="Features"
        title={
          <>
            Point, click, <span className="accent">ship the diagram.</span>
          </>
        }
        sub="Close the Mermaid syntax cheatsheet tab. Do the small fixes right on the canvas."
      />
      <div className="bento">
        {FEATURES.map((f) => (
          <div key={f.title} className={`bento-card${f.wide ? ' bento-card-wide' : ''}${f.span ? ' bento-card-span' : ''}`}>
            <div className="bento-mark" aria-hidden>
              {f.mark}
            </div>
            <h3>{f.title}</h3>
            <p>{f.body}</p>
          </div>
        ))}
      </div>
    </section>
  )
}

const kw: CSSProperties = { color: '#7FB3A8' }
const str: CSSProperties = { color: '#D9B44A' }
const ident: CSSProperties = { color: '#9DBF8F' }
const cmt: CSSProperties = { color: '#8A9B96' }

type Recipe = { id: string; label: string; pkg: string; code: ReactNode }

const RECIPES: Recipe[] = [
  {
    id: 'react',
    label: 'React',
    pkg: '@visimer/react',
    code: (
      <>
        <span style={cmt}># npm i @visimer/react mermaid</span>
        {'\n'}
        <span style={kw}>import</span> mermaid <span style={kw}>from</span> <span style={str}>'mermaid'</span>
        {'\n'}
        <span style={kw}>import</span> {'{ MermaidWysiwyg }'} <span style={kw}>from</span> <span style={str}>'@visimer/react'</span>
        {'\n\n'}&lt;<span style={ident}>MermaidWysiwyg</span>
        {'\n'}
        {'  '}<span style={str}>code</span>={'{diagram}'}
        {'\n'}
        {'  '}<span style={str}>onCodeChange</span>={'{setDiagram}'}
        {'\n'}
        {'  '}<span style={str}>mermaid</span>={'{mermaid}'}
        {'\n'}/&gt;
      </>
    ),
  },
  {
    id: 'vanilla',
    label: 'Vanilla',
    pkg: '@visimer/core + @visimer/dom',
    code: (
      <>
        <span style={cmt}># npm i @visimer/core @visimer/dom mermaid</span>
        {'\n'}
        <span style={kw}>import</span> mermaid <span style={kw}>from</span> <span style={str}>'mermaid'</span>
        {'\n'}
        <span style={kw}>import</span> {'{ MermaidWysiwygEditor }'} <span style={kw}>from</span> <span style={str}>'@visimer/core'</span>
        {'\n'}
        <span style={kw}>import</span> {'{ MermaidCanvasView }'} <span style={kw}>from</span> <span style={str}>'@visimer/dom'</span>
        {'\n\n'}
        <span style={kw}>const</span> editor = <span style={kw}>new</span> <span style={ident}>MermaidWysiwygEditor</span>({'{ '}
        <span style={str}>code</span>
        {' }'})
        {'\n'}
        <span style={kw}>new</span> <span style={ident}>MermaidCanvasView</span>({'{ '}
        <span style={str}>editor</span>, <span style={str}>container</span>, <span style={str}>mermaid</span>
        {' }'})
        {'\n\n'}editor.<span style={ident}>on</span>(<span style={str}>'change'</span>, ({'{ code }'}) =&gt; <span style={ident}>save</span>(code))
      </>
    ),
  },
  {
    id: 'codemirror',
    label: 'CodeMirror',
    pkg: '@visimer/codemirror',
    code: (
      <>
        <span style={cmt}># npm i @visimer/codemirror</span>
        {'\n'}
        <span style={kw}>import</span> {'{ MermaidCodeMirror }'} <span style={kw}>from</span> <span style={str}>'@visimer/codemirror'</span>
        {'\n\n'}
        <span style={kw}>new</span> <span style={ident}>MermaidCodeMirror</span>(host, editor)
        {'\n'}
        <span style={cmt}># typing, highlights and undo, all shared with the canvas</span>
      </>
    ),
  },
  {
    id: 'monaco',
    label: 'Monaco',
    pkg: '@visimer/monaco',
    code: (
      <>
        <span style={cmt}># npm i @visimer/monaco  (bring your own monaco instance)</span>
        {'\n'}
        <span style={kw}>import</span> {'{ bindMonaco }'} <span style={kw}>from</span> <span style={str}>'@visimer/monaco'</span>
        {'\n\n'}
        <span style={kw}>const</span> binding = <span style={ident}>bindMonaco</span>(editor, monacoEditor)
        {'\n'}binding.<span style={ident}>dispose</span>()
      </>
    ),
  },
  {
    id: 'tiptap',
    label: 'Tiptap',
    pkg: '@visimer/tiptap',
    code: (
      <>
        <span style={cmt}># npm i @visimer/tiptap @tiptap/core@3 @tiptap/pm@3 @tiptap/starter-kit@3 mermaid</span>
        {'\n'}
        <span style={kw}>import</span> {'{ Editor }'} <span style={kw}>from</span> <span style={str}>'@tiptap/core'</span>
        {'\n'}
        <span style={kw}>import</span> StarterKit <span style={kw}>from</span> <span style={str}>'@tiptap/starter-kit'</span>
        {'\n'}
        <span style={kw}>import</span> mermaid <span style={kw}>from</span> <span style={str}>'mermaid'</span>
        {'\n'}
        <span style={kw}>import</span> {'{ Mermaid }'} <span style={kw}>from</span> <span style={str}>'@visimer/tiptap'</span>
        {'\n\n'}
        <span style={kw}>new</span> <span style={ident}>Editor</span>({'{ '}
        <span style={str}>extensions</span>: [StarterKit, Mermaid.<span style={ident}>configure</span>({'{ '}
        <span style={str}>mermaid</span>
        {' }'})]
        {' }'})
        {'\n'}
        <span style={cmt}># every ```mermaid code block is now an editable diagram</span>
      </>
    ),
  },
  {
    id: 'headless',
    label: 'Headless',
    pkg: '@visimer/core',
    code: (
      <>
        <span style={cmt}># every gesture is also a semantic op</span>
        {'\n'}editor.<span style={ident}>dispatch</span>({'{ '}
        <span style={str}>type</span>: <span style={str}>'renameNode'</span>, <span style={str}>id</span>: <span style={str}>'B'</span>,{' '}
        <span style={str}>label</span>: <span style={str}>'Valid?'</span>
        {' }'})
        {'\n'}editor.<span style={ident}>dispatch</span>({'{ '}
        <span style={str}>type</span>: <span style={str}>'connect'</span>, <span style={str}>source</span>: <span style={str}>'A'</span>,{' '}
        <span style={str}>target</span>: <span style={str}>'C'</span>
        {' }'})
        {'\n'}editor.<span style={ident}>undo</span>()
      </>
    ),
  },
  {
    id: 'theming',
    label: 'Theming',
    pkg: 'CSS variables',
    code: (
      <>
        <span style={cmt}># chrome follows your tokens; mermaid keeps its themes</span>
        {'\n'}.mw-canvas {'{'}
        {'\n'}
        {'  '}<span style={str}>--mw-accent</span>: <span style={ident}>#0E7C6B</span>;
        {'\n'}
        {'  '}<span style={str}>--mw-chrome-bg</span>: <span style={ident}>#1E1B16</span>;
        {'\n'}
        {'  '}<span style={str}>--mw-chrome-fg</span>: <span style={ident}>#EDE7DA</span>;
        {'\n'}
        {'}'}
        {'\n'}
        <span style={cmt}># or per instance: accentColor, mermaidConfig={'{ theme: "dark" }'}</span>
      </>
    ),
  },
]

const PACKAGES: Array<{ name: string; body: string }> = [
  { name: '@visimer/core', body: 'Headless engine: syntax tree, semantic ops to minimal text edits, unified undo. No DOM.' },
  { name: '@visimer/dom', body: 'Interactive canvas over your mermaid instance, with all the gestures.' },
  { name: '@visimer/react', body: 'Drop-in <MermaidWysiwyg /> component and useMermaidEditor hook.' },
  { name: '@visimer/codemirror', body: 'CodeMirror 6 pane with two-way sync and shared undo.' },
  { name: '@visimer/monaco', body: 'Binding for a Monaco editor you already own.' },
  { name: '@visimer/tiptap', body: 'Tiptap extension that turns Mermaid code blocks into editable diagrams.' },
]

export function StatStrip() {
  const stats: Array<{ value: string; label: string }> = [
    { value: `${PRESET_KEYS.length} examples`, label: 'Try them in the playground' },
    { value: 'Clean diffs', label: 'Only touches what you change' },
    { value: `${PACKAGES.length} packages`, label: 'React, Tiptap, CodeMirror, Monaco, JS' },
    { value: HERO_LICENSE, label: 'Free to fork, embed, and ship' },
  ]
  return (
    <div className="stat-strip">
      {stats.map((s) => (
        <div key={s.label} className="stat">
          <div className="stat-value">{s.value}</div>
          <div className="stat-label">{s.label}</div>
        </div>
      ))}
    </div>
  )
}

export function Integrate() {
  const [active, setActive] = useState(RECIPES[0].id)
  const { copiedKey, copy } = useCopy()
  const preRef = useRef<HTMLPreElement>(null)
  const recipe = RECIPES.find((r) => r.id === active) ?? RECIPES[0]
  const select = (r: Recipe) => {
    setActive(r.id)
    track('recipe_tab_selected', { recipe: r.label })
  }
  const onTabKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = RECIPES.findIndex((r) => r.id === active)
    const last = RECIPES.length - 1
    const next =
      e.key === 'ArrowRight' ? (i === last ? 0 : i + 1)
      : e.key === 'ArrowLeft' ? (i === 0 ? last : i - 1)
      : e.key === 'Home' ? 0
      : e.key === 'End' ? last
      : null
    if (next === null) return
    e.preventDefault()
    select(RECIPES[next])
    document.getElementById(`recipe-tab-${RECIPES[next].id}`)?.focus()
  }
  return (
    <section id="install" className="home-section">
      <div className="integrate">
        <div className="integrate-copy">
          <SectionHeader
            align="left"
            index="04"
            eyebrow="Install"
            title={
              <>
                Drop it into <span className="accent">your app.</span>
              </>
            }
            sub="The playground above is the real package. Grab React, Tiptap, CodeMirror, or Monaco, or wire up any other editor in about 40 lines."
          />
          <ul className="pkg-list">
            {PACKAGES.map((p) => (
              <li key={p.name}>
                <code>{p.name}</code>
                <span>{p.body}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="code-window">
          <div className="code-window-tabs" role="tablist" aria-label="Integration examples" onKeyDown={onTabKeyDown}>
            {RECIPES.map((r) => (
              <button
                key={r.id}
                id={`recipe-tab-${r.id}`}
                type="button"
                role="tab"
                aria-selected={r.id === active}
                aria-controls="recipe-panel"
                tabIndex={r.id === active ? 0 : -1}
                className={`code-tab${r.id === active ? ' is-active' : ''}`}
                onClick={() => select(r)}
              >
                {r.label}
              </button>
            ))}
          </div>
          <div id="recipe-panel" role="tabpanel" aria-labelledby={`recipe-tab-${recipe.id}`}>
            <div className="code-window-meta">
              <span>{recipe.pkg}</span>
              <button
                type="button"
                className="code-copy"
                onClick={() =>
                  void copy(preRef.current?.textContent ?? '', recipe.id, () =>
                    track('recipe_copied', { recipe: recipe.label }),
                  )
                }
                aria-label={`Copy ${recipe.label} example`}
              >
                {copiedKey === recipe.id ? 'Copied' : 'Copy'}
              </button>
              <CopyStatus copied={copiedKey !== null} />
            </div>
            <pre ref={preRef} className="code-window-body code-card-scroll">
              {recipe.code}
            </pre>
          </div>
          <div className="code-window-foot">
            <a href={`${REPO_URL}#readme`}>
              <GitHubMark size={13} /> Full API in the README
            </a>
            <a href={NPM_URL}>npm ↗</a>
          </div>
        </div>
      </div>
    </section>
  )
}

export function OpenKnowledgeBand() {
  return (
    <section className="home-section">
      <div className="ok-band">
        <div>
          <div className="eyebrow">
            <span className="eyebrow-index">Origin story</span>
          </div>
          <h2 className="ok-band-title">Born inside Open Knowledge.</h2>
          <p>
            We built Visimer so every Mermaid block in Open Knowledge, our desktop markdown editor for Mac, Windows, and
            Linux, feels editable out of the box. Then we open-sourced the whole thing.
          </p>
        </div>
        <div className="ok-band-actions">
          <a className="btn btn-light" href={OK_URL} target="_blank" rel="noreferrer" onClick={() => track('ok_clicked', { location: 'ok_band' })}>
            Try Open Knowledge ↗
          </a>
          <a className="ok-band-link" href={LAUNCH_POST_URL} target="_blank" rel="noreferrer">
            Read the launch post →
          </a>
        </div>
      </div>
    </section>
  )
}

export function ClosingCta({ starCount }: { starCount: string | null }) {
  return (
    <section className="closing">
      <Logo size={40} />
      <h2 className="closing-title">
        Put visual Mermaid <span className="accent">in your app.</span>
      </h2>
      <p className="section-sub">MIT licensed. Works in React, Tiptap, CodeMirror, Monaco, or plain JS.</p>
      <div className="cta-row">
        <a className="btn btn-dark" href="/playground" onClick={() => track('playground_cta_clicked', { location: 'closing' })}>
          Open the playground
        </a>
        <a className="btn btn-light" href={REPO_URL} onClick={() => track('github_clicked', { location: 'closing' })}>
          <GitHubMark /> Star on GitHub
          {starCount ? <span className="btn-count">{starCount}</span> : null}
        </a>
      </div>
      <InstallPill location="closing" />
    </section>
  )
}

const FOOTER_COLUMNS: Array<{ title: string; links: Array<{ label: string; href: string }> }> = [
  {
    title: 'Product',
    links: [
      { label: 'Playground', href: '/playground' },
      { label: 'Diagram support', href: '#diagrams' },
      { label: 'How it works', href: '#how' },
      { label: 'Install', href: '#install' },
    ],
  },
  {
    title: 'Developers',
    links: [
      { label: 'GitHub', href: REPO_URL },
      { label: 'npm', href: NPM_URL },
      { label: 'README', href: `${REPO_URL}#readme` },
      { label: 'Changelog', href: `${REPO_URL}/blob/main/packages/react/CHANGELOG.md` },
    ],
  },
  {
    title: 'From Inkeep',
    links: [
      { label: 'Open Knowledge', href: OK_URL },
      { label: 'Launch post', href: LAUNCH_POST_URL },
      { label: 'Inkeep', href: 'https://inkeep.com' },
    ],
  },
]

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="site-footer-inner">
        <div className="site-footer-brand">
          <div className="site-footer-logo">
            <Logo size={24} />
            <Wordmark />
          </div>
          <p>Mermaid diagrams you can actually edit.</p>
          <a className="site-footer-gh" href={REPO_URL}>
            <GitHubMark size={14} /> {REPO}
          </a>
        </div>
        {FOOTER_COLUMNS.map((c) => (
          <div key={c.title} className="site-footer-col">
            <div className="site-footer-col-title">{c.title}</div>
            <ul>
              {c.links.map((l) => (
                <li key={l.label}>
                  <a href={l.href}>{l.label}</a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="site-footer-base">
        <span>MIT licensed</span>
        <span>© Inkeep</span>
      </div>
    </footer>
  )
}
