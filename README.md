<div align="center">

![](./assets/visimer.svg)

# Visimer

**Edit Mermaid like a human.**

Visimer is an open-source visual editor and viewer for Mermaid diagrams. Double-click labels, drag arrows, swap shapes, and watch the `.mmd` source rewrite itself cleanly. Drop it into React, Tiptap, CodeMirror, Monaco, or vanilla JS, or try the [live playground](https://www.visimer.com/playground).

[![MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![Mermaid 11.13+, 12 and 13](https://img.shields.io/badge/mermaid-v11.13%2B%20%7C%20v12%20%7C%20v13-ff3670.svg)](#mermaid-versions)
[![Types](https://img.shields.io/badge/types-included-3178c6.svg)](#packages)

![A node label is double-clicked and retyped on the canvas; the matching line of Mermaid source rewrites live as it is typed](./assets/hero-loop.webp)

</div>

---

## Why

AI is great at drafting Mermaid diagrams, and Mermaid is great to read in Markdown. Editing Mermaid text by hand for small tweaks is the annoying part. Visimer lets you fix labels, shapes, and arrows right on the rendered diagram without digging through syntax docs or burning another prompt.

## Usage

- Use as a component library that can be embedded in any application: a [React component](#react) or a [vanilla JS canvas](#quick-start).
- Use as a [read-only Mermaid viewer](#use-as-a-read-only-viewer) with pan and zoom.
- Use inside a [markdown WYSIWYG editor](#add-to-a-markdown-wysiwyg-editor) so ```` ```mermaid ```` blocks are editable on the canvas.
- Use with a Markdown editing app like [OpenKnowledge](https://openknowledge.ai/) to edit Mermaid diagrams in your markdown.

Read the [launch post](https://openknowledge.ai/blog/edit-mermaid-diagrams-visually) for the story and a live editable diagram.

## Quick start

```bash
npm i @visimer/core @visimer/dom mermaid
```

```ts
import mermaid from 'mermaid'
import { createEditor, MermaidCanvasView } from '@visimer/dom'

const editor = createEditor({
  code: 'flowchart TD\n  A[Start] --> B{OK?}\n  B -->|yes| C[Ship]',
})

const view = new MermaidCanvasView({
  editor,
  container: document.querySelector('#canvas')!,
  mermaid,
  mermaidConfig: { theme: 'dark' },
})

editor.on('change', ({ code }) => console.log(code)) // always-current source
```

### Choose which diagrams to ship

Import `createEditor` and `MermaidCanvasView` from the same entry point:

| Import from | Editing support |
| --- | --- |
| `@visimer/dom` | All supported types, loaded as the canvas encounters them. Use an ESM build with code splitting. |
| `@visimer/dom/slim` | Only the types you import and pass to `createEditor`. A renderer can still display other types, but the canvas won't edit them. |
| `@visimer/dom/all` | All supported types up front, without dynamic imports from Visimer. Use this for a single file or synchronous editing. |

**Upgrading an existing canvas?** The default `MermaidCanvasView` now loads diagram code on demand even if you still use the synchronous `new MermaidWysiwygEditor()`. Deploy the generated chunks and keep older chunks accessible to open tabs. To avoid runtime imports from Visimer, change the canvas import to `@visimer/dom/all`. The original React components already use this eager canvas. Tiptap loads editing support on demand.

For a flowchart and sequence editor, replace the Visimer import and editor construction in the quick start with:

```ts
import { createEditor, MermaidCanvasView, flowchart, sequence } from '@visimer/dom/slim'

const editor = createEditor({ code: 'flowchart LR\n  A --> B', diagrams: [flowchart, sequence] })
```

The other diagram exports are `agentflow`, `architecture`, `block`, `c4`, `c4beta`, `classDiagram`, `cynefin`, `er`, `eventmodeling`, `gantt`, `gitgraph`, `ishikawa`, `journey`, `json`, `kanban`, `mindmap`, `packet`, `pie`, `quadrant`, `radar`, `railroad`, `requirement`, `sankey`, `state`, `swimlane`, `timeline`, `treemap`, `treeview`, `usecase`, `venn`, `wardley`, `xychart`, `yaml` and `zenuml`. Some share internal code. Your bundler must support tree shaking to omit unused engines.

The canvas loads editing support automatically. For programmatic edits, check `await editor.prepare()` before reading the graph or calling `dispatch`, including after changing the diagram type. It returns `false` if the type isn't available, changed during loading, or the engine couldn't build a graph. The existing `new MermaidWysiwygEditor()` and `parse()` from `@visimer/core` remain synchronous and include all editing engines.

To update a toolbar, listen for both `change` and `prepared`. The editor emits `prepared` when it first loads an engine for a type, not when it returns to a type already loaded. Loading doesn't emit a text change or add an undo step.

If an editor module fails to load, the canvas still shows the rendered diagram, but editing is unavailable. A successful render event means the drawing worked. Check `editor.diagnostics` for the loading warning. Calling `view.render()` tries the import again. If the browser cached the failure or the chunk no longer exists, reload the page to get the current build. A direct call to `editor.prepare()` rejects on a loading failure.

Visimer doesn't bundle your renderer. To limit the renderers too, use [Mermaid 13's base package](https://mermaid.js.org/config/packages) and register the diagram types and plugins you need before passing the instance to Visimer.

### Render in Node or a worker

For a static diagram, install `@visimer/core` and `mermaid@13`. Dispatch edits as usual, then pass `editor.code` to Mermaid's `render`. No canvas, browser or HTML label plugin is needed.

```js
import { MermaidWysiwygEditor } from '@visimer/core'
import { render } from 'mermaid'

const editor = new MermaidWysiwygEditor({ code: 'flowchart LR; A --> B' })
editor.dispatch({ type: 'renameNode', id: 'A', label: 'Review' })
const { svg } = await render('diagram', editor.code)
```

Run the [headless example](./examples/headless/render.mjs) from the Visimer workspace after `pnpm install --frozen-lockfile`. Supply a flowchart with node `A` or use the sample. The example renames `A` to **Review** and stops if the edit fails. The workspace uses its local core build and the `mermaid13` alias instead of the npm package names.

```bash
pnpm --filter @visimer/core build
node examples/headless/render.mjs svg > diagram.svg
node examples/headless/render.mjs unicode 'flowchart LR; A --> B[Publish]'
node examples/headless/render.mjs ascii
node --test examples/headless/render.test.mjs
```

Mermaid's `format: 'ascii'` draws text with either Unicode or ASCII connectors. Labels keep their original characters, so the example rejects non-ASCII output in `ascii` mode. Use `unicode` to keep those labels. The [worker test](./examples/headless/render.test.mjs) runs the same file with Node's `Worker` and reads its standard output.

### Add Mermaid 13 code assistance

Mermaid 13 hosts can add inline errors, completion and hover help to a code pane. Pass the same `editor` as the canvas above. Neither adapter is required by Visimer. These examples load only the flowchart grammar. For an editor that accepts other diagram types, preload those types too, or omit `preload` to load all supported grammars. Keep the language packages at the same version as your renderer. See [Mermaid editor tooling](https://mermaid.js.org/config/editors.html) for optional grammar dependencies.

#### CodeMirror 6

```bash
npm i @visimer/codemirror @codemirror/state mermaid@13.0.0 @mermaid-js/language-service@13.0.0 @mermaid-js/language-service-codemirror@13.0.0
```

Give Mermaid's language higher precedence than Visimer's built-in highlighter so CodeMirror finds the completion source.

```ts
import { Prec } from '@codemirror/state'
import { mermaid } from '@mermaid-js/language-service-codemirror'
import { MermaidCodeMirror } from '@visimer/codemirror'
import type { MermaidWysiwygEditor } from '@visimer/core'

export async function mountCodeMirror(host: HTMLElement, editor: MermaidWysiwygEditor) {
  const support = await mermaid({ preload: { types: ['flowchart'] } })
  const pane = new MermaidCodeMirror(host, editor, [Prec.high(support)])
  return () => pane.destroy()
}
```

#### Monaco

```bash
npm i @visimer/monaco monaco-editor mermaid@13.0.0 @mermaid-js/language-service@13.0.0 @mermaid-js/language-service-monaco@13.0.0
```

Use the official registration instead of `registerMermaidLanguage`. Keep your app's Monaco worker setup. Visimer still handles selections, source updates and undo.

```ts
import { registerMermaid } from '@mermaid-js/language-service-monaco'
import type { MermaidWysiwygEditor } from '@visimer/core'
import { bindMonaco } from '@visimer/monaco'
import * as monaco from 'monaco-editor'

export async function mountMonaco(host: HTMLElement, editor: MermaidWysiwygEditor) {
  const registration = await registerMermaid(monaco, { preload: { types: ['flowchart'] } })
  const pane = monaco.editor.create(host, { language: 'mermaid', value: editor.code })
  const binding = bindMonaco(editor, pane)
  return () => {
    binding.dispose()
    pane.dispose()
    registration.dispose()
  }
}
```

Style the decoration that `bindMonaco` puts on selected source ranges so a canvas selection is visible in the code:

```css
.mw-monaco-entity {
  background: color-mix(in srgb, currentColor 18%, transparent);
  outline: 1px solid currentColor;
}
```

Call the function returned by either example when unmounting the pane.

### Use Pele instead of Mermaid

Install `pele` (tested with 1.13.0) and pass a renderer instead of `mermaid`:

```ts
import * as pele from 'pele'
import { MermaidCanvasView, peleAdapter } from '@visimer/dom'

const renderer = peleAdapter(pele)
new MermaidCanvasView({ editor, container: document.querySelector('#canvas')!, renderer })
```

Use the same `renderer` prop on `MermaidWysiwyg` or `MermaidCanvas` in React
(keep the adapter stable between renders), or `Mermaid.configure({ renderer })` in Tiptap.
The source is still Mermaid. [Renderer coverage and limits](./TESTING.md#pele).

### React

```bash
npm i @visimer/react mermaid
```

```tsx
import { useState } from 'react'
import mermaid from 'mermaid'
import { MermaidWysiwyg } from '@visimer/react/canvas'

export function DiagramEditor() {
  const [code, setCode] = useState('flowchart TD\n  A[Start] --> B{OK?}')
  return <MermaidWysiwyg code={code} onCodeChange={setCode} mermaid={mermaid} />
}
```

The `@visimer/react/canvas` entry loads editing support on demand without importing the synchronous headless editor. In its `onReady` callback, check that `await editor.prepare()` returns `true` before dispatching an edit. The original `@visimer/react` components load all editors up front and keep the synchronous `useMermaidEditor` hook, so existing `onReady` callbacks can still edit immediately.

### Use as a read-only viewer

The same canvas renders a diagram without editing controls. With `panZoom`, scrolling over an embedded diagram moves the page. Choose **Pan & zoom** or drag the background to explore it in place. Swipe on a trackpad to pan and pinch to zoom. On a phone, tap anywhere on the diagram to expand it, then drag or pinch. **Done** returns to the page.

While exploring, use the arrow keys to pan, `+` and `-` to zoom, and `0` to fit. Zoom past Fit to see an overview. Click a spot in it to center the view there. Escape exits navigation and keeps the current view on desktop.

The diagram fits its canvas on load. Canvas edits, Undo and Redo preserve zoom. Each canvas pans only as needed to reveal the target or keep a previously fitting diagram in view. In Fit mode the canvas refits after each code-pane or API change. Panning or zooming keeps that view’s camera across source changes unless the entire diagram would be off-screen. Choose **Fit diagram** to resume automatic fitting.

```tsx
<MermaidWysiwyg code={code} mermaid={mermaid} readOnly panZoom />
```

In vanilla JS, pass `readOnly: true` and `panZoom: true` to `MermaidCanvasView`, and toggle later with `view.setReadOnly(false)`.

### Add to a markdown WYSIWYG editor

Markdown editors built on Tiptap, ProseMirror, Milkdown, BlockNote or Lexical usually show a ```` ```mermaid ```` fence as a code block. On Tiptap, [`@visimer/tiptap`](#in-a-tiptap-editor) does all of this for you. For other editors, render that block with Visimer:

1. In the code block's node view (or decorator), create a `MermaidWysiwygEditor` from the block's text and mount a `MermaidCanvasView` into an element of the node view's DOM marked `contenteditable="false"`, so the canvas and its label editors are not part of the surrounding editable document.
2. On the editor's `change` event, write the new `code` back into the block with a transaction that replaces the block's text. Skip events whose `origin` is `'external'`: those came from step 3, and writing them back would echo the host's own change.
3. When the block's text changes from outside (typing in the code view, undo, collaboration), call `editor.setCode(text, 'external')` so the canvas follows. Call it as soon as the text changes, not after your framework's next render: a canvas edit written in between is built on the old text, and step 2 would write that over the outside change.

```ts
const offChange = editor.on('change', ({ code, origin }) => {
  if (origin === 'external') return
  replaceBlockText(code)
})

onBlockTextChanged((text) => {
  if (text !== editor.code) editor.setCode(text, 'external')
})
```

4. Send undo and redo pressed on the canvas (Cmd/Ctrl+Z, Shift+Cmd/Ctrl+Z, Ctrl+Y) to your editor's own history, as `@visimer/tiptap` does. Host and collaborator changes reach Visimer through step 3 and are never undo steps of the canvas, so Visimer's own undo covers only edits made on it. Listen on the element you mounted the canvas into (`host` below), in the capture phase so the canvas never sees the keys, and leave the keys alone only while a label inside the canvas is being edited. Check that the text field is inside `host`: the editor around it is itself `contenteditable`. While the diagram or the editor is read-only, swallow the keys without running a command, so a view-only diagram cannot undo the document. Wait for `view.whenWritesSettle()` before you undo: a canvas edit normally reaches the document only after its drawing is checked, and an undo that runs first takes back an older change instead. Undo only when it resolves to `true`. `false` means the check refused an edit or a host replacement cancelled one, so the edit was not written and there is nothing of it to undo.

```ts
const onHistoryKey = (event: KeyboardEvent) => {
  if (!event.metaKey && !event.ctrlKey) return
  const key = event.key.toLowerCase()
  const redo = (key === 'z' && event.shiftKey) || (key === 'y' && event.ctrlKey && !event.shiftKey)
  if (key !== 'z' && !redo) return
  const textEntry = (event.target as Element).closest('input, textarea, [contenteditable="true"]')
  if (textEntry && host.contains(textEntry)) return
  event.preventDefault()
  event.stopPropagation()
  void view.whenWritesSettle().then(written => {
    if (!written || isReadOnly()) return
    if (redo) hostRedo()
    else hostUndo()
  })
}
host.addEventListener('keydown', onHistoryKey, { capture: true })
```

5. When the node view is destroyed, call the unsubscribe function `editor.on` returned, remove the key listener and call `view.destroy()`, so a removed or re-rendered block does not leave listeners and a mounted canvas behind:

```ts
function destroy() {
  offChange()
  host.removeEventListener('keydown', onHistoryKey, { capture: true })
  view.destroy()
}
```

`view.destroy()` writes a label still being typed through the `change` event. In the order above that write is dropped, because an editor cannot take a change while it is replacing a node view. To keep the text:

- When the whole editor closes, call `view.destroy()` before `offChange()`, while the document still accepts changes.
- When the editor only redraws the block, compare `editor.code` before and after `view.destroy()`, and write the difference into the block once the redraw is done.

`@visimer/tiptap` does both.

The markdown stays plain Mermaid text, so files round-trip to GitHub, docs sites and other editors unchanged. [OpenKnowledge](https://openknowledge.ai) uses this pattern for every Mermaid block in its markdown editor.

Try everything locally:

```bash
pnpm install && pnpm dev   # playground at http://localhost:5173
```

### In a Tiptap editor

```bash
npm i @visimer/tiptap @tiptap/core@3 @tiptap/pm@3 @tiptap/starter-kit@3 mermaid
```

```ts
import mermaid from 'mermaid'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { Mermaid } from '@visimer/tiptap'

new Editor({
  element: document.querySelector('#editor')!,
  extensions: [StarterKit, Mermaid.configure({ mermaid })],
})
```

Every ` ```mermaid ` code block becomes an editable diagram, and markdown round-trips keep the fence. See [`packages/tiptap`](./packages/tiptap).

### Mermaid versions

Visimer supports Mermaid 11.13 and later 11.x releases, Mermaid 12 and Mermaid 13. Browser tests exercise editable diagram types on the supported versions that render them, and a daily job probes the newest Mermaid release.

Earlier 11.x releases are not supported. They cannot read some of the syntax Visimer writes: Mermaid's native edge animations need 11.5, and a sequence participant with both an alias and a type, such as `participant DB@{ "type": "database" } as Orders`, needs 11.13.

## Try with Open Knowledge

We built Visimer for [OpenKnowledge](https://openknowledge.ai/), our desktop markdown editor for Mac, Windows, and Linux, so every Mermaid block in a doc feels editable out of the box.

## What you can do

- **Type right on the boxes**: double-click any label and edit in place; nodes grow with your text
- **Wire things up on the canvas**: Alt-drag (or use the connect tool) to draw edges between nodes, states, classes, and entities, and add sequence messages from lifeline plus buttons
- **Add what comes next**: a connected shape, a Gantt task, a kanban card, a timeline event or a mindmap node, from the toolbar of the selected item
- **Grow a mindmap from the keyboard**: press Tab for a child or Shift+Enter for a sibling, type, and press Tab again; Escape first closes an open name and then lets go of the node, so that Tab leaves the diagram
- **Drag to reorder** sequence arrows so their lines reorder in the source
- **Popovers where you need them**: swap shapes, arrows, colors, cardinalities, fragments, and notes without digging through docs
- **One ⌘Z for everything**: canvas and code share undo history
- **No blank-screen panic**: syntax errors mid-keystroke keep the last working diagram up
- **Respects your file**: comments, directives, and edge-case syntax stay untouched, so your diff is only what you changed

## Diagram support

**Editing is partial and depends on both the source and renderer.** This table lists canvas controls, not every headless operation. The header column shows spellings recognized by Visimer; a renderer must also support the spelling. For the newer families, version-specific aliases and tested releases are described below. `—` means no selected-item add or connect control is listed here, not that the headless API cannot add anything. The playground supplies additional top-level buttons for some types.

| Diagram | Recognized header(s) | Canvas edits | Selected-item add / connect |
|---|---|---|---|
| [Flowchart](https://mermaid.js.org/syntax/flowchart.html) | `flowchart`, `graph` | Node and edge labels, shapes, styles, deletion | Connected shape; connect nodes |
| [Sequence](https://mermaid.js.org/syntax/sequenceDiagram.html) | `sequenceDiagram` | Participants, messages, notes, fragments, message order and deletion | Messages and notes from lifelines; participant via playground |
| [State](https://mermaid.js.org/syntax/stateDiagram.html) | `stateDiagram`, `stateDiagram-v2` | State and transition labels, types, deletion | Note; connect states |
| [Class](https://mermaid.js.org/syntax/classDiagram.html) | `classDiagram`, `classDiagram-v2` | Names, members, relationships, annotations, deletion | Member or note; connect classes |
| [ER](https://mermaid.js.org/syntax/entityRelationshipDiagram.html) | `erDiagram` | Entity and relationship labels, cardinality, deletion | Attribute; connect entities |
| [Pie](https://mermaid.js.org/syntax/pie.html) | `pie` | Slice labels, values and deletion | Slice via playground |
| [Gantt](https://mermaid.js.org/syntax/gantt.html) | `gantt` | Task names, schedule and deletion | Task below selected task; task via playground |
| [Journey](https://mermaid.js.org/syntax/userJourney.html) | `journey` | Supported task, section and title labels; line edit and deletion | Add a task in a section or after a task |
| [Timeline](https://mermaid.js.org/syntax/timeline.html) | `timeline` | Supported event, section and title labels; line edit and deletion | Event after selection |
| [Quadrant](https://mermaid.js.org/syntax/quadrantChart.html) | `quadrantChart` | Supported point labels; line edit and deletion | Point near selection |
| [Kanban](https://mermaid.js.org/syntax/kanban.html) | `kanban` | Supported card labels; line edit and deletion | Card or card below |
| [Mindmap](https://mermaid.js.org/syntax/mindmap.html) | `mindmap` | Supported labels; line edit and deletion | Child or sibling |
| [Treemap](https://mermaid.js.org/syntax/treemap.html) | `treemap`, `treemap-beta` | Supported labels; line edit and deletion | Add a child to an unvalued parent or a sibling after a subtree |
| [TreeView](https://mermaid.js.org/syntax/treeView.html) | `treeView`, `treeView-beta` | Supported names | Child or sibling |
| [Ishikawa](https://mermaid.js.org/syntax/ishikawa.html) | `ishikawa`, `ishikawa-beta` | Problem and cause labels | Cause, subcause or sibling |
| [Swimlanes](https://mermaid.js.org/syntax/swimlanes.html) | `swimlane`, `swimlane-beta` | Supported lane, step and handoff labels; step and handoff styles; delete step-to-step handoff | Step in lane; lane with step; connect steps |
| [Use Case](https://mermaid.js.org/syntax/usecase.html) | `usecase`, `usecase-beta` | Supported actor, use case and boundary labels | Actor or use case; connect declared elements |
| [Venn](https://mermaid.js.org/syntax/venn.html) | `venn`, `venn-beta` | Supported set and labeled-overlap labels | Set; overlap in the two-set case |
| [Cynefin](https://mermaid.js.org/syntax/cynefin.html) | `cynefin`, `cynefin-beta` | Supported decision labels | Item in declared domain |
| [Wardley map](https://mermaid.js.org/syntax/wardley.html) | `wardley`, `wardley-beta` | Supported component and anchor names, visibility and evolution | Component nearby; connect distinct items |
| [Agentflow](https://mermaid.js.org/syntax/agentflow.html) | `agentflow`, `agentflow-beta` | Supported flow, node, connector and edge labels | Task in selected flow |
| [Event Modeling](https://mermaid.js.org/syntax/eventmodeling.html) | `eventmodeling` | Unique frame identifiers | Independent frame after final frame |
| [JSON](https://mermaid.js.org/syntax/json.html) | `json`, `json-beta` | Supported scalar values | Named object property |
| [YAML](https://mermaid.js.org/syntax/json.html) | `yaml`, `yaml-beta` | Supported scalar values | Block-map property or nested-sequence item |
| [Railroad](https://mermaid.js.org/syntax/railroad.html) | `railroad`, `railroad-ebnf`, `railroad-abnf`, `railroad-peg`; each also has `-beta` | Unique terminals in literal-only rules | Literal alternative |
| [Packet](https://mermaid.js.org/syntax/packet.html) | `packet`, `packet-beta` | Supported field labels; line edit and deletion | Next field with a chosen width |
| [Sankey](https://mermaid.js.org/syntax/sankey.html) | `sankey`, `sankey-beta` | Supported source labels; line edit and deletion | Flow from selected node |
| [Radar](https://mermaid.js.org/syntax/radar.html) | `radar`, `radar-beta` | Supported axis and curve labels; line edit and deletion | Series from a selected axis or curve |
| [Gitgraph](https://mermaid.js.org/syntax/gitgraph.html) | `gitGraph` | Supported branch, commit and tag labels; line edit and deletion | Commit on selected branch |
| [XY chart](https://mermaid.js.org/syntax/xyChart.html) | `xychart`, `xychart-beta` | Supported title; line edit and deletion | — |
| [Requirement](https://mermaid.js.org/syntax/requirementDiagram.html) | `requirement`, `requirementDiagram` | Supported names; line edit and deletion | Requirement or element after a declaration |
| [C4](https://mermaid.js.org/syntax/c4.html) | `C4Context`, `C4Container`, `C4Component`, `C4Dynamic`, `C4Deployment` | Supported element and relationship labels; line edit and deletion | Person or system in C4Context |
| [C4 beta](https://github.com/mermaid-js/mermaid/blob/mermaid@13.0.0/packages/diagram-c4/grammar/c4beta.ebnf) | `c4-beta` | Supported element labels | Similar element or element inside boundary; connect elements |
| [Architecture](https://mermaid.js.org/syntax/architecture.html) | `architecture`, `architecture-beta` | Supported service, group and edge labels; line edit and deletion | Service in a group or beside a service |
| [Block](https://mermaid.js.org/syntax/block.html) | `block`, `block-beta` | Supported block labels; line edit and deletion | Block beside a single block |
| [ZenUML](https://mermaid.js.org/syntax/zenuml.html) | `zenuml` | Supported participant and message labels | Participant or message after selection |

Controls can be unavailable for ambiguous, unsupported or read-only source. Supported edits retain untouched source text and sync selection with the code pane. In Mermaid 12, ZenUML requires the registered external plugin; Mermaid 13 includes it. JSON, YAML and `c4-beta` require Mermaid 13. For Mermaid 12, the `-beta` spellings shown for architecture, block, packet, radar, sankey, treemap and XY chart are a compatible starting point; Mermaid 13 accepts their bare and beta spellings. For the newer families' version-specific aliases and narrower operations, see the notes below.

Quadrant's **Add point nearby** starts from a unique selected point and offers editable coordinates between 0 and 1. It refuses coordinates too close to another point and unavailable nearby positions; long labels can still overlap. Custom radii, directives, frontmatter, shared statements and unrecognized point syntax prevent insertion.

Sankey's **Add flow from this node** asks for a target and positive value, accepting an existing or new target and quoting CSV names when needed. It refuses duplicate flows, cycles, ambiguous rendered names, multiline CSV, non-ASCII names, literal `&`, `#`, `<` or `>` and unsupported rows rather than guessing a node or producing an invalid diagram. An unsupported existing row disables insertion for the whole diagram. A target-only node with several incoming rows can be selected as a source for a new flow but cannot be deleted as a row; a single incoming row remains editable and deletable.

Gitgraph's **Commit on this branch** appends a commit on a selected branch or unambiguous branch member, restoring the previously checked-out branch. It does not execute Git or rewrite existing commits. Unsupported history syntax, cherry-picks, ambiguous branch state or a branch without a commit prevent contextual insertion; bare commit targeting is available only when the rendered commit inventory can be matched safely. If a host configures a main branch name that differs from the source's setting, the canvas refuses insertion rather than guessing. The playground controls need an existing selectable anchor; an empty diagram can be started in source or through the headless API.

Packet's **Next field** action appends after the last occupied bit, with a choice of 1, 8, 16 or 32 bits and a name ready to edit. Explicit bit ranges and relative `+width` fields can be mixed when they are contiguous from bit 0; titles and accessibility metadata are preserved. Gaps, overlapping, invalid or unrecognized fields, inline header content and Mermaid directives refuse insertion; existing fields are not shifted. The playground's selected-field button uses 32 bits.

Radar's **Add series** action appends a uniquely named curve with one value per declared axis. Values begin at zero when the declared or inferred range allows it, otherwise at the minimum; an axis-only chart with no maximum starts at one above its integer minimum. Fractional minima are refused in axis-only charts without a maximum. The curve name opens for editing, and values can be changed with **Edit line**. Grouped axes, grouped curves and multiline numeric curves are supported. Secondary grouped members and implicit-ID captions offer insertion without editing or deleting another member; double-clicking a secondary axis opens its whole source row. Grouped or ambiguous rows cannot be deleted on canvas, though a named, ungrouped row can be deleted even if insertion is unavailable. Simple frontmatter titles are considered when naming; complex or ambiguous frontmatter, duplicate labels across axes, curves or titles, duplicate IDs within the same kind, mismatched values, escaped labels or labels containing `&`, `#`, `<`, `>` or backticks, inline comments, accessibility blocks, directives, `showLegend false`, ticks outside 1–32, more than 256 axes, unrecognized statements and invalid ranges refuse insertion. Mermaid 11 and 12 use `radar-beta`; Mermaid 13 accepts both `radar` and `radar-beta`.

Journey task insertion starts with score 3 and no invented actor; it is available on recognized tasks and sections. Change scores or add actors with Edit line. Treemap insertion starts with value 10, uses the selected subtree's indentation, and never turns a valued leaf into a parent. Directives and accessibility description blocks, Treemap rows with `%%`, trailing spaces or whitespace-only lines, styled or otherwise unrecognized rows, tab-indented Treemaps, and diagrams with duplicate labels are source-only for contextual insertion. The headless `li.addItem` with an omitted anchor remains a legacy document-end append; supply a nonempty `childOf` or `after` to select a location. An explicitly empty anchor is refused.

With Mermaid 12's `usecase-beta`, or Mermaid 13's `usecase` and `usecase-beta`, Visimer can edit supported actor, use case and boundary labels, add an actor beside an existing actor or a use case inside a boundary, and connect declared actors and use cases. Deleting elements, editing relationship labels or types, and adding an initial actor remain source-only. Duplicate labels or identifiers, labels repeated on relationship endpoints, anonymous declarations, JSON, Markdown labels and multiline structures are view-only rather than guessed. JSON or a multiline construct makes the whole diagram view-only. Some other label forms, including Mermaid 12 goals with stereotypes, remain source-only; encoded labels can also prevent additions. Mermaid 11 and Pele do not render Use Case diagrams.

Mermaid 13's `c4-beta` uses a separate grammar from classic C4. Visimer can rename supported element labels, add a similar element or an element inside a boundary, and connect declared elements. Deletion, relation labels, complex labels and duplicate labels or identifiers remain source-only. Mermaid 11, Mermaid 12 and Pele do not render `c4-beta`; classic C4 remains available as before.

JSON's partial support covers visible string, number and boolean values and adding a named property to a visible object, using `json` or `json-beta`. Existing values keep their type, and a new property starts as a string. Strings containing control characters are edited as JSON escapes such as `\n` and `\t`. It does not provide key renaming, deletion, array insertion, null or empty-string editing, duplicate-key documents, or insertion into collapsed or multiline empty objects. Mermaid 11, Mermaid 12 and Pele do not render JSON diagrams.

YAML's partial support covers visible, single-line string, number and boolean values, and insertion into unambiguous nonempty block mappings and nested sequences, using `yaml` or `yaml-beta`. Existing scalar types and quote styles stay intact; inserted values start as strings. Escaped control characters in double-quoted values are edited as JSON escapes such as `\n`. Numeric replacements must use decimal syntax even when the original uses hexadecimal or a leading plus. Block and multiline scalar edits, null or empty-string edits, deletion, and insertion into root sequences, flow or collapsed collections are unavailable on canvas. Documents with aliases, anchors, explicit tags, duplicate, non-string or Mermaid-dropped prototype keys are view-only. Ambiguous insertion points and plain values that would change type, require quoting (such as `x: y` or `x # y`), or are interpreted differently by Mermaid are refused. Mermaid 11, Mermaid 12 and Pele do not render YAML diagrams.

Railroad supports editing unique literal terminals in single-line, literal-only rules and appending alternatives to those rules. IR uses `terminal` and `choice`; EBNF uses `|`, ABNF and PEG use `/`. A reference, sequence, repetition, nested expression, multiline rule, escaped literal, literal containing either quote or a control character, Mermaid entity code, or other unrecognized construct makes the whole diagram view-only. Standalone notation comments and accessibility descriptions are preserved. Repeated literals cannot be selected; quotes, backslashes, control characters, entity codes and empty replacement values are refused. Mermaid 12.4.1 also draws `<` differently, so those terminals are source-only on that version. Mermaid documents Railroad from 11.16 with `railroad-beta`, `railroad-ebnf-beta`, `railroad-abnf-beta` and `railroad-peg-beta`; Mermaid 13 also accepts the bare forms. These controls were tested on Mermaid 12.0.0, 12.4.1 and 13.0.0, not every supported release. Pele is not supported.

TreeView supports name editing and adding a child or sibling on Mermaid 12.4.1 (`treeView-beta`) and Mermaid 13 (`treeView` or `treeView-beta`). Deletion and unanchored addition are unavailable. Box-drawing and tab-indented trees permit recognized name edits but not additions; duplicate labels cannot be selected, and additions are refused when source structure is ambiguous. Names entered through the canvas are limited to letters, digits, spaces, periods, underscores, and hyphens. Mermaid 11.13 and Pele do not render TreeView.

Ishikawa supports problem and cause label edits and anchored cause or subcause additions on Mermaid 12.4.1 and Mermaid 13, using either `ishikawa` or `ishikawa-beta`. Deletion, unanchored additions, duplicate-label selection and additions with a problem on the header line, tab-indented or unrecognized source are unavailable. Labels containing angle brackets, line breaks or `%%`, labels beginning with `ishikawa`, and labels with non-ASCII indentation cannot be edited on the canvas.

Venn supports set and labeled-overlap display-label edits and anchored set additions with Mermaid 12.4.1 (`venn-beta`) and Mermaid 13 (`venn` or `venn-beta`). A set can add an overlap only when exactly two unambiguous sets exist and no overlap is already declared. Existing set identifiers and references remain unchanged. Diagrams containing text nodes are view-only on the canvas to avoid ambiguous hit targets; unlabeled overlaps cannot be selected. Deletion, unanchored additions, duplicate-label targeting, quoted identifiers, and unrecognized source forms are not edited on the canvas. Style statements currently prevent additions.

Cynefin supports editing double-quoted decision items and adding an item within an explicitly declared domain on Mermaid 12.4.1 (`cynefin-beta`) and Mermaid 13 (`cynefin` or `cynefin-beta`); the colon-terminated header forms also work. An empty framework cannot create its first domain on the canvas, and transition editing is unavailable. Duplicate domain blocks, accessibility metadata, inline comments, escaped transition labels, single-quoted or unrecognized source, deletion, unanchored additions and additions beyond the three visible confusion items are unavailable on the canvas. Visible decisions with formatting markers, entities or tags make the diagram view-only to avoid confusing rendered and hidden labels; ordinary `snake_case` remains editable. Duplicate decision labels cannot be selected or created by rename; renames containing `#`, `&`, `<` or `>` are refused. Tab indentation or an item containing `#` or `&` prevents additions.

Wardley maps support renaming components and anchors, editing visibility and evolution coordinates, adding a component near a selected item, and connecting two distinct items on Mermaid 12.4.1 (`wardley-beta`) and Mermaid 13 (`wardley` or `wardley-beta`). Tab to a component and press Enter to edit its name; Alt+F10 opens its toolbar, including the keyboard- and tap-accessible **Connect to** menu. Alt-drag and the Connect tool also connect items. Connections are directed; existing ordered pairs, self-links and coincident endpoints are refused. Coordinate changes that would coincide with a linked component or its own evolution target are also refused. Rename updates recognized dependency and evolution references while preserving coordinates, decorators, comments and unrelated text. The canvas supports a conservative flat subset with unique simple names (including internal hyphens), decimal positions from `0.0` to `1.0`, basic arrow links and evolution statements. Lexer-sensitive names are quoted when renamed. Names with paired underscores, compact `-->` or `-.->` links after unquoted names, pipelines, notes, annotations, accessibility metadata, directives inside the map, other link forms, ambiguous names or unrecognized syntax remain view-only; deletion and unanchored insertion are unavailable. New components start at a nearby unoccupied position; their visibility and evolution can then be adjusted independently. If all nearby candidate positions are occupied, the insertion control is unavailable.

For example, this editable subset works with Mermaid 12.4.1 and 13; on Mermaid 13 `wardley` also works as the header:

```mermaid
wardley-beta
  anchor Customer [0.90, 0.95]
  component API [0.60, 0.40] (build)
  component Database [0.30, 0.75]
  Customer -> API
  API -> Database
  evolve API 0.80
```

You can edit individual shapes, arrows and labels in [semicolon-separated flowchart statements](https://mermaid.js.org/syntax/flowchart.html#spaces-and-semicolons), such as `A[Draft] --> B; B --> C[Publish]`. Put each statement on its own line for full editing. Visimer can refuse additions, connections, deletions, colors or animations when shared lines make group boundaries, multiline labels or numbered styles ambiguous. A `direction LR` declaration takes the rest of its line.

Swimlane diagrams support lane and step labels, handoff labels and connections, inserting a step in a selected lane, and adding a lane with a starter step. Mermaid 11.16 and later and Mermaid 12 use `swimlane-beta`; Mermaid 13 also accepts `swimlane`. Nested boxes are not lanes. Ambiguous lane ownership and unread group boundaries are refused; pending lane and step insertions are also refused if the source changes externally. Renaming an implicit multi-word or quoted lane is unavailable; give it an explicit ID and bracketed title to edit its heading. To avoid changing generated lane IDs, adding a lane is refused when an implicit lane is present, and lane selection and insertion are refused when an implicit lane could collide with a generated-style explicit ID. Swimlane node deletion and duplication, and deletion of a handoff to a lane, are not available. Mermaid 12.4.1 may omit a nested box title in its own rendering.

The default canvas loads the swimlane editor on demand. For a selected `@visimer/dom/slim` build, include `swimlane` in the `diagrams` array; the synchronous `@visimer/dom/all` entry includes it automatically.

Architecture supports inserting a service inside a selected group or beside a selected service, preserving group membership. Block supports inserting a block beside a recognized single block in a balanced scope; ambiguous multi-block rows, anchors inside multiple anonymous composites and unrecognized constructs refuse insertion. Classic C4 supports adding a person or system beside a selected element or inside a selected boundary in `C4Context`; other C4 views refuse these additions. Requirement diagrams support adding a requirement or element after a selected declaration, outside its braces. These actions create unique identifiers; insertion is refused when scope or ownership cannot be established, including when a directive and statement share a line. Classic C4 and Requirement insertion also refuse multiline quoted text. Standalone directives and comments are retained. Existing explicit source additions remain available through the API.

Event Modeling supports renaming unique frame identifiers and appending an independent command, event, view, screen or processor from the final frame. The new `rf` reset frame does not infer a connection from the preceding frame; existing explicit and inferred relationships are retained. Compact and relaxed frame and kind keywords and namespaces are preserved. The canvas accepts identifier names, not arbitrary display labels. Repeated names cannot be selected, so a repeated final frame has no insertion control. Long names that Mermaid 12 wraps with a hyphen are source-only. In headless WebKit, Mermaid 11.17.2 and 12.4.1 can fail to render a referenced data block with `svg element not in render tree`. A diagram containing inline data, data blocks, directives after the header, other declarations, unsupported frame syntax, ambiguous numbers or non-ASCII indentation is view-only on the canvas. Non-final frames cannot be used as insertion anchors. Existing frames are not deleted or connected by these controls. Tested with Mermaid 11.17.2, 12.4.1 and 13.0.0; Mermaid documents `eventmodeling` from 11.15. Pele is not supported. The default editor loads it on demand; select `eventmodeling` for `@visimer/dom/slim`.

```mermaid
eventmodeling
  tf 01 ui CartUI
  tf 02 command AddItem
  tf 03 event ItemAdded
  rf 04 readmodel CartItems ->> 03
```

Agentflow diagrams support editing explicit bracketed node, connector and flow labels and existing edge labels, and inserting a task into a selected flow. `agentflow-beta` is supported on Mermaid 12; Mermaid 12.4.0 and later also accept `agentflow` (tested with 12.4.1 and 13.0.0). Shape aliases, typed arrows and metadata are retained rather than converted to flowchart syntax. Editing requires unambiguous, balanced flows: `global` blocks, unsupported flow headers, semicolon-separated scope boundaries or connector declarations, and end comments make the diagram read-only. Task insertion is also refused when the source contains the word `view`, a backslash, ampersand or asterisk, so a collapsed or uncertain flow cannot receive an invisible task. Connector labels with metadata label overrides, metadata-only node labels and mid-arrow labels ending in `o` or `x` without a separating space are read-only. If an edge statement cannot be parsed, all edge labels are view-only to avoid retargeting. Mermaid 12.4.1 does not select collapsed flow cards. Shape, connector and edge creation, arrow type changes, deletion and workflow execution are not supported. Duplicate edge endpoints may be view-only when the renderer does not expose an unambiguous identity. The default editor loads Agentflow on demand; selected `@visimer/dom/slim` builds include it by selecting `agentflow`.

```text
agentflow-beta LR
  flow review["Review"]@{ model: "example" }
    inspect["Inspect"]@{ shape: task }
    decide["Ready?"]@{ shape: decision }
    inspect -->|yes| decide
  end
```

ZenUML supports selecting participant and message captions, editing their labels, and inserting after a selected participant or message in flat diagrams with explicit, uniquely named participants declared before messages and unique labels. Message labels support ordinary punctuation and Unicode; quoted participant aliases are limited to simple ASCII text, unquoted aliases to non-keyword identifiers, and special markup or comment delimiters are refused. IDs and references remain unchanged. The whole diagram stays view-only for implicit participants, duplicate labels or IDs, nested calls, creation/reply messages and other unsupported syntax; deletion and unanchored insertion are unavailable. Mermaid 13 draws it by itself. Mermaid 11 and 12 need [`@mermaid-js/mermaid-zenuml`](https://www.npmjs.com/package/@mermaid-js/mermaid-zenuml) version 1.0.1 or later, registered with `mermaid.registerExternalDiagrams`. Pele does not draw ZenUML.

## Packages

| Package | Purpose |
|---|---|
| `@visimer/core` | Headless engine: lossless CST, semantic graphs, ops → minimal text edits, unified history. Zero DOM deps |
| `@visimer/dom` | Interactive canvas: renders through your `mermaid` instance, correlates SVG ⇄ graph, all gestures |
| `@visimer/codemirror` | CodeMirror 6 pane: two-way sync, entity decorations, mermaid syntax highlighting, shared undo |
| `@visimer/monaco` | Monaco binding for an editor instance you own; zero monaco dependency of its own |
| `@visimer/react` | React bindings: `<MermaidWysiwyg code onCodeChange />` drop-in component plus `useMermaidEditor` hook |
| [`@visimer/tiptap`](./packages/tiptap) | Tiptap extension: WYSIWYG Mermaid code blocks for markdown editors; canvas edits write back to the ` ```mermaid ` fence |

The code-editor integration is a contract, not a dependency. `core` exposes
`bindTextPane`, a five-method adapter that gives any editor the same two-way sync;
the CodeMirror and Monaco packages are implementations of it, and neither is pulled
in unless you install it (editor libraries are peer dependencies or absent entirely).
Some other editor? Implement the adapter, it's about forty lines.

## Architecture
- Leverages the native Mermaid.js renderer for visualizing the Mermaid diagram true to how it’s intended. We just overlay/add point-edit functionality on top.
- We map the rendered SVG elements back to a Concrete Syntax Tree (CST) representation, which we can then use to edit only the parts of the Mermaid source that need updating (without affecting the rest of the file).

## Design

```mermaid
flowchart TD
  SRC["Your Mermaid source"] --> MR["Mermaid.js renderer (unmodified)"]
  MR --> SVG["Rendered SVG"]
  SVG --> COR["Correlator: SVG element → CST span"]
  COR --> OV["Point-edit overlay"]
  OV -->|"minimal text edit"| SRC
```

## Contributing

Found a bug or have an idea? Please [open a detailed issue](https://github.com/inkeep/visimer/issues/new/choose). We build and review every change ourselves, so we do not accept pull requests. [CONTRIBUTING.md](./CONTRIBUTING.md) covers what makes an issue easy to act on and how to run Visimer locally.

## License

[MIT](./LICENSE) © [Inkeep](https://inkeep.com)
