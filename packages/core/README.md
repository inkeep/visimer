# @visimer/core

Headless bidirectional editing engine for [Mermaid](https://mermaid.js.org) diagrams.
Text is the source of truth: a lossless CST and per-type semantic graphs turn visual
operations (rename, connect, reorder, restyle) into **minimal text edits** against your
actual Mermaid source. Zero DOM dependencies.

```ts
import { MermaidWysiwygEditor } from '@visimer/core'

const editor = new MermaidWysiwygEditor({ code: 'flowchart TD\n  A --> B' })
editor.dispatch({ type: 'renameNode', id: 'A', label: 'Start' })
editor.code // 'flowchart TD\n  A[Start] --> B'
editor.undo()
```

The root import includes all editing engines. To include just the engines you need, import `DiagramEditor` from `@visimer/core/base` and select modules under `@visimer/core/diagrams/*`:

```ts
import { DiagramEditor } from '@visimer/core/base'
import { flowchart } from '@visimer/core/diagrams/flowchart'
import { sequence } from '@visimer/core/diagrams/sequence'

const editor = new DiagramEditor({ code: 'flowchart LR\n  A --> B' }, [flowchart, sequence])
```

Other modules are `agentflow`, `swimlane`, `class` (exports `classDiagram`), `er`, `gantt`, `json`, `yaml`, `railroad`, `pie`, `state` and `lineItems` (named exports such as `mindmap` and `timeline`). Unselected types have no graph. For a browser canvas, use `createEditor` from `@visimer/dom` for automatic loading or `@visimer/dom/slim` for explicit selection.

Agentflow supports `agentflow.addTask` with a `flow` ID for a selected, unambiguous flow. Unsupported or ambiguous operations return `null`.

For contextual insertions, `quadrant.addPoint` takes a selected point's `after` entity ID and optional numeric `x` and `y` coordinates (both or neither). `sankey.addFlow` takes an existing `source`, an existing or new `target` node name, and a positive numeric `value`. `gitgraph.addCommit` takes a selected branch or branch-member `after` entity ID and appends on that branch rather than inserting mid-history. A merge-row anchor normally means the receiving branch; when that row owns the merged-in branch's rendered caption, supply its exact `branch` name to target that caption instead. These operations return `null` for unsafe or unsupported source; see the main README for their limits. The unanchored `li.addItem` retains its legacy defaults when safe, choosing an unused point or Sankey placeholder when necessary and refusing unsupported source. For these families, `li.addItem` with an anchor and no explicit `text` is refused, even when the anchor exists. Explicit `text` remains supported.

Classic C4 `C4Context` supports `li.addC4` with `kind: 'person' | 'system'` and an optional `anchor` entity ID, placing inside a boundary or beside an element. Requirement supports `li.addRequirement` with `kind: 'requirement' | 'element'` and an optional `after` entity ID from `editor.result.lineItems.items`. Omitted anchors select a safe default; empty, missing or ambiguous IDs refuse. Multiline quoted declarations and directive-hidden statements remain source-only for these automatic insertions.

Packet fields appear in `editor.result.lineItems.items`. Dispatch `li.addPacketField` with a field's `entityId` as `itemId` and an integer `width` from 1 through 1024 to append the next range. Fields must be contiguous from bit 0; unsupported or ambiguous source, invalid widths and unknown IDs return `null`. `li.addItem` without explicit text appends a 32-bit field, optionally using an `after` field ID; explicit custom text remains available. `lineItems.addTemplate` contains the next safe field when available, or an empty string when insertion is unsafe.

Radar axis and curve source rows appear in `editor.result.lineItems.items`; a grouped row has one entity ID shared by its members. Dispatch `li.addRadarSeries` with that row's `entityId` as `itemId` to append a uniquely named curve with one value per axis. Unsupported or ambiguous source and unknown IDs return `null`. `li.addItem` without explicit text retains its unanchored default and uses the same safe series calculation; explicit custom text remains available. Explicitly empty anchors are refused. `lineItems.addTemplate` contains the next safe curve or an empty string when insertion is unsafe.

Event Modeling frames appear in `editor.result.lineItems`. `li.setLabel` renames an unambiguous frame identifier; `eventmodeling.addFrame` with the final frame's `after` ID and `kind` set to `cmd`, `evt`, `rmo`, `ui` or `pcr` appends an independent reset frame; omit `kind` to copy the selected frame's kind, or supply an optional `name` identifier. Unsupported source, repeated identifiers and ambiguous edits return `null`.

Wardley components and anchors appear in `editor.result.lineItems.items`. Use their `entityId` values as `itemId` for `li.setLabel` or `li.setPosition`, as `after` for `li.addItem`, and as `source` and `target` for `li.connect`. For `li.setPosition`, pass `axis: 'visibility' | 'evolution'` and a string `value` from `0` to `1`; invalid inputs return `null`. Wardley's optional `lineItems.connectable` reports whether any distinct, non-coincident ordered pair remains unconnected. Its `wardleyLinks` contains existing directed pairs by component name. These fields are Wardley-specific; their absence does not imply other diagram types cannot connect. Unsupported or ambiguous maps remain view-only.

YAML operations `yaml.setScalar`, `yaml.addProperty`, and `yaml.addItem` take a source path such as `users[0].name` or `$` for the root. Created entity IDs use the same path prefixed with `json:`; omit that prefix when dispatching an operation. Unsupported or ambiguous edits return `null`.

Railroad operations `railroad.setTerminal` and `railroad.addAlternative` take the generated terminal `id` from `editor.result.railroad.terminals` (for example, `railroad:rule:0`). Unsupported or ambiguous edits return `null`.

The headless editor is synchronous. With a canvas attached, use the same
`undo()` and `redo()` methods. Undo can cancel a submitted edit before it
changes the source. The optional `historyChange` event reports
`{ canUndo, canRedo }` on the next microtask, including changes that do not
emit a source edit. Undo and redo cover only changes made through this editor:
a change set with `setCode(code, 'external')` is never a step of its own, and it
clears redo. See [canvas history and host updates](../dom/README.md#history-and-host-updates).

Canvas adapters use `stageWrite` to register a pending validation. Its
`current` predicate distinguishes the active request from obsolete work;
`cancel` retires it on Undo or external replacement, and `replay` resubmits
it for validation. Use the registration’s `publish` to apply the validated
mutation or `release` to retire it without a write. If another pending edit
finishes first, `rebase` can remap a cancelled edit’s target for Redo.
The canvas also publishes with `{ unchecked: true }` when it must write before
its check finishes, then calls `confirm`; until then, Undo treats the write as
pending and Redo resubmits it for validation. A listener that throws no longer
keeps the other listeners from hearing an event; a call from your own code
still throws its error. Canvas writes and the asynchronous `prepared` event
use `isolateListeners`, which rethrows listener errors from a microtask. A
`prepared` listener's error is not a failed module import and does not reject
`prepare()`. The event fires once per newly loaded type, not on every type switch.
Hosts using `@visimer/dom` do not register writes themselves.

## Bring your own code editor

`bindTextPane` syncs the engine with any code editor behind a five-method adapter.
For CodeMirror use [`@visimer/codemirror`](https://npmjs.com/package/@visimer/codemirror),
for Monaco use [`@visimer/monaco`](https://npmjs.com/package/@visimer/monaco);
both are implementations of this contract. For anything else, implement the adapter:

```ts
import { bindTextPane } from '@visimer/core'

const binding = bindTextPane(editor, {
  getText: () => /* current document text */,
  applyEdits: (edits) => /* apply {start, end, text} offsets to the document */,
  setText: (text) => /* replace the whole document (resync safety net) */,
  setHighlights: (spans) => /* highlight the selected entities' ranges */,
  revealPosition: (offset) => /* optional: scroll an offset into view */,
})

// then wire your editor's events:
//   document changed  -> binding.notifyTextChange()
//   caret moved       -> binding.notifyCaretMove(offset)
//   undo/redo keys    -> binding.undo() / binding.redo()
```

Typing flows into the engine, engine changes come back as minimal edits, entity
selection syncs both ways, and undo/redo shares the canvas history stack. The
notify methods no-op while the binding is applying engine edits, so there is no
echo loop to guard against.

Pairs with [`@visimer/dom`](https://npmjs.com/package/@visimer/dom)
(interactive canvas). Docs: [github.com/inkeep/visimer](https://github.com/inkeep/visimer)
