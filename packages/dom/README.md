# @visimer/dom

Interactive WYSIWYG canvas for [Mermaid](https://mermaid.js.org): renders through your
`mermaid` instance for full fidelity, then overlays selection, drag-to-connect,
in-place text editing, entity popovers (shapes, arrow types, colors, cardinalities),
and keyboard editing, every gesture compiled to a minimal source edit by
[`@visimer/core`](https://npmjs.com/package/@visimer/core).

```ts
import mermaid from 'mermaid'
import { createEditor, MermaidCanvasView } from '@visimer/dom'

const editor = createEditor({ code: 'flowchart TD\n  A --> B' })
new MermaidCanvasView({ editor, container: el, mermaid })
```

Supports Mermaid 11.13 and later 11.x releases, Mermaid 12 and Mermaid 13.

### Choose the editing code to ship

- `@visimer/dom` loads the current diagram's editing code on demand, including when you pass an existing headless editor. Use ESM code splitting and deploy the chunks alongside your app.
- `@visimer/dom/all` provides the same imports with all editors ready immediately. Use it for a single-file build.
- `@visimer/dom/slim` lets you choose editors. For example, import `createEditor`, `MermaidCanvasView`, `flowchart` and `sequence` from that entry and call `createEditor({ code, diagrams: [flowchart, sequence] })`. Other types can still render without editing.

The canvas loads its editor automatically. For direct edits, check `await editor.prepare()` first. It returns `false` if the type changed during loading or has no editor. A failed import rejects that call. In a canvas, a failed import leaves the SVG visible, with a warning in `editor.diagnostics`. Reload the page if the old chunks are no longer available.

### Use Pele

For Pele, install `pele` and pass the module through `peleAdapter`:

```ts
import * as pele from 'pele'
import { MermaidCanvasView, peleAdapter } from '@visimer/dom'

new MermaidCanvasView({ editor, container: el, renderer: peleAdapter(pele) })
```

The code that reads Pele's drawings comes with `peleAdapter`; a bundler leaves it out
of an app that doesn't import it.

Pass exactly one of `mermaid` and `renderer`. Both `peleAdapter(pele, options)`
and `mermaidAdapter(mermaid, config)` accept an optional second argument.
Configure an adapter when creating it: `mermaidConfig` and `setMermaidConfig`
only work for views constructed with `mermaid`. Use a trusted renderer: its SVG is inserted into the page.
Pele uses an overlay for SVG text and does not offer edge animation.

Canvas edits are asynchronous. Every view sharing the editor checks the proposed
source with its renderer before the editor publishes a change. For a label edit
each view also checks that the target draws the text entered, allowing line
wrapping and renderer truncation marked by an ellipsis. A rejection leaves
the source and undo history unchanged. Two kinds of edits are written first and
checked right after: text in a label that the person leaves, as the next section
says, and an edit that outside changes overtook while it waited: two of them, or
one for a label that has waited for a second.

For a Packet toolbar action, call `view.addPacketField(itemId, width)` with the sole selected field's entity ID and an integer width from 1 through 1024. The new field opens for naming. To keep selection when pressing a host-owned toolbar button, register it with `const unregister = view.registerInteractionTarget(button)` and call `unregister()` when the button is removed. Check the selection and `editor.preview({ type: 'li.addPacketField', itemId, width })` before calling: `whenWritesSettle()` only observes work still pending when called, not an immediate refusal. A Packet insertion already under validation is conservatively discarded if any source change overtakes it, including a comment.

For Radar, `view.addRadarSeries(itemId)` appends a curve from the sole selected axis or curve and opens its name for editing. Register an outside toolbar button the same way and preview `li.addRadarSeries` before calling. A series insertion under validation is conservatively discarded if any source change overtakes it. For host-owned Delete controls, register the button as an interaction target and use `view.canDeleteSelection()` and `view.deleteSelection()`; these refuse grouped or ambiguous rows and require a matching displayed row, so hidden or source-only rows cannot use the canvas Delete path. Refresh button state on `selectionTargetChange` and `render`; the former also fires when read-only state changes with a selection, and on selection clicks even when the source-row ID stays the same.

### Render and validation diagnostics

Read `editor.diagnostics` or listen for `editor.on('diagnostics', diagnostics => …)`.
Check each entry's `severity`: a warning can accompany a successful drawing.
For example, Mermaid 13 can report `HTML_NOT_RENDERED` when it shows HTML tags
as text. A failed render keeps the last good drawing and sets `view.renderError`.

Use `code` for a specific diagnostic (such as `UNCLOSED`) and `errorCode` for
the enclosing error (such as `SYNTAX`), when available. A non-null `span`
selects `editor.code.slice(span.start, span.end)` in UTF-16 offsets.
`line` and `column` start at 1. A warning without a location has `span: null`.

`await view.validate()` checks the source without redrawing. Warnings don't
make it return `false`. A successful parse doesn't dismiss a rendering problem
for the same source.

Views sharing an editor contribute their own diagnostics. Destroying a view
removes its entries. Pass the built-in adapter's `validate` function through
unchanged to get all parser diagnostics. A wrapper that forwards only the
return value carries the first error or `null`, not warnings. For a custom
validator, `{ message }` is enough to report an error. To forward its codes
and location too, return a `Diagnostic` with `severity: 'error'` and `source`
matching the adapter's `id`.

### History and host updates

Call `editor.undo()` and `editor.redo()` directly. Both still return a boolean
synchronously. Undo during validation cancels the newest submitted edit, even
one that would have been refused. It returns `true` without undoing an earlier
transaction. Redo of that cancellation submits the edit for validation again;
`true` means submitted, not guaranteed to pass. Listen for `change` for writes
and `historyChange` for updates to `canUndo` and `canRedo` without a write.

A change set with `editor.setCode(text, 'external')` is never an undo step, also
when it is the same person typing in the host's own text field. Undo steps made
on the canvas are moved past it, and it clears Redo. A step is dropped, with the
steps before it, when the change touches its text or a word it altered. A
change counts from its first to its last altered character.

Redo during validation returns `false`: acceptance clears the old redo stack;
refusal leaves it available for a later Redo.

Other editor mutations operate on committed source immediately. A pending
canvas edit follows its target through the change and is validated again.
If the target is gone or validation fails, the canvas names the discarded edit.
Use `editor.setCode(text, 'external')` for an authoritative replacement, such as
a collaborator's revision. The new source applies at once. A canvas edit that
is still being checked is made again on the new source, unless that is a
different diagram. Pending swimlane lane or step insertions and Agentflow task
insertions are instead refused on any external source change, so a reused
group ID cannot redirect an insertion. Event Modeling edits and insertions are
refused when the target frame's number, kind, identifier or reset status changes;
unrelated frame changes may still be followed.
Pending Quadrant, Sankey and Gitgraph contextual insertions are refused on any
intervening source change, including another canvas or a host-dispatched edit.
Cynefin also refuses a pending edit if a source, API or external change alters
its decision text or owning domain, rather than following a potentially different target.
Wardley similarly refuses a pending edit when its component declaration changes.
Journey and Treemap also refuse pending insertion or label edits when their selected section or ancestor changes; score or value changes alone preserve an unchanged label draft.
Architecture, Block, classic C4 and Requirement refuse a pending scope-dependent insertion on an intervening source change; other toolbar actions retain their normal target checks.
If what it edits is gone, the canvas names the discarded edit.
A label being typed stays open when the replacement leaves that label's text
and element unchanged: typing continues on the new source, and text already
written stays as its own undo step. Otherwise the canvas reports the lost text
and clears the selection, so that a Backspace meant for the text deletes nothing.
A click or drag under way continues when the replacement leaves its item
unchanged. Otherwise the canvas cancels it with a notice, also when a drag is
released before Pele has redrawn.

JSON, YAML and Railroad are more conservative: a source-text replacement cancels an open or pending
canvas edit, even when its value appears unchanged, to avoid retargeting it.

`view.whenWritesSettle(): Promise<boolean>` is optional. Use it for **host-owned
history** or when a host operation must depend on the outcome of a canvas edit
(for example, computing raw edit offsets). It waits for submitted work shared
by views of that editor, not the next paint or text still being typed. It
resolves to `true` when every edit that was waiting at the call was written,
and to `false` when the check refused one or a change removed what one edits.

```ts
async function undoInHost() {
  if (await view.whenWritesSettle()) hostHistory.undo()
}
```

Run a host's undo only on `true`. On `false` the newest edit was not written,
so there is nothing of it to undo; the next Undo works on the newest step.

A press outside the canvas, `view.destroy()` and an unmount write the text
still being typed before host handlers run and before they return. Focus
leaving by keyboard, a window blur and `pagehide` write it and keep the label
open. Text that the check has already refused is not written, and
`view.destroy()` and an unmount discard it.

An edit that was written first is checked right after, so a host that saves on
every `change` can briefly hold a source the diagram cannot draw:

- **Refused while the write is still the newest step in history:** the canvas
  takes the write back and reopens the draft of a label. The host sees a second `change`,
  back to the text before that write, which can be text the same label saved
  earlier. If an outside change came in between, the label goes back to the text
  it had when it was opened. In a history the host owns, that is a step like any other: undoing
  it brings the refused text back.
- **Refused after something else reached history** (a change on top of it, an
  Undo or a Redo): nothing changes, and an open label stays as it is. While the
  written text is still in the source, the canvas says that it kept the edit
  but cannot apply it safely.
- **Written by `view.destroy()` or an unmount:** not checked, because there is
  nothing left to check with.

Use `await view.commitEdit()` when the host needs the check to finish first. It
resolves to the same value as `whenWritesSettle()`.

When drawing the diagram blocks the page for more than 100 ms, a label being
typed grows at a short pause in typing instead of on every key. Until then the
typed text and the caret stay on top of neighbouring shapes, over a background
in the label's own fill, and the view follows the caret.

As a viewer, pass `readOnly: true` (toggle later with `view.setReadOnly(false)`) and
`panZoom: true` for navigation. Drag the background or choose **Pan & zoom** to
pan with the trackpad or arrow keys. Pinch or press `+` or `-` to zoom. When
zoomed past Fit, click the overview to center the view there. Press `0` to
fit or Escape to leave navigation.

On touch screens with a coarse primary pointer and a shorter side of 640 CSS
pixels or less, a swipe scrolls the page and a tap expands the diagram.
Drag with one finger and pinch with two. Choose **Done** to return to the page.

The canvas fits the diagram when it loads. Editing keeps the current zoom, including when you press
Enter. The canvas pans just enough to reveal the edited element, or the caret if
the element is larger than the canvas. You can pan or zoom without closing the
editor. Escape restores the zoom and pan from when editing began. Undo and
Redo keep the zoom. In Fit mode each canvas refits when the code pane or
`setCode` changes the source. Panning or zooming leaves Fit mode for that
canvas only. Source changes then preserve its camera unless the entire
diagram would be off-screen. After a shape or style
change each canvas pans by the minimum needed to keep a previously fitting
diagram visible at the same zoom. If the diagram no longer fits, the view
reveals an off-screen selection or newly created element instead.
Choose **Fit diagram** to resume automatic fitting.

Docs: [github.com/inkeep/visimer](https://github.com/inkeep/visimer)
