# Testing substrate

A map of the product seams, what covers each one today, and what no current
substrate can prove. Grades: **A** real component over its real interface,
**B** narrow integration against a realistic fake, **uncovered** no automated
test exercises the seam.

## Seams

| Seam | What crosses it | Substrate | Grade |
|---|---|---|---|
| Core engine (parse → ops → minimal edits → history) | Public contract of `@visimer/core`; every op for all 22 editable diagram types | `packages/core/test/*.test.ts` (74 tests) run the real engine on real Mermaid source and assert emitted code, round-trips, and undo | A |
| `bindTextPane` editor contract | The adapter contract any code editor integration implements | `packages/core/test/textpane.test.ts` drives the binding through an in-memory pane that implements exactly the shipped adapter interface: both sync directions, caret selection, reveal, drift resync, dispose | B |
| CodeMirror binding | `@visimer/codemirror` against a real CodeMirror 6 `EditorView` | `packages/codemirror/test/binding.test.ts` (jsdom): engine ops → view, view edits → engine, decorations in the DOM, caret → entity selection, engine-authoritative undo, teardown | A |
| Monaco binding | `@visimer/monaco` against the structural editor interface it binds | `packages/monaco/test/binding.test.ts`: fake implementing exactly the bound surface (both sync directions, decorations, caret reasons, undo keys, dispose), plus a compile-time conformance check that real `monaco-editor` types satisfy the interface | B |
| Tiptap extension | `@visimer/tiptap` inside a real Tiptap 3 editor (StarterKit): `codeBlock` nodes with language `mermaid` ⇄ canvas | `packages/tiptap/test/mermaid.test.ts` (jsdom, fake mermaid): canvas label edits write back into the document, document edits re-render the canvas, other code blocks stay plain, language switches swap views, canvas keys stay out of the surrounding text, undo/redo on the canvas runs the editor history (and is left to an open label edit), node deletion lands as the engine's exact edits, a write-back another plugin rejects re-syncs the canvas, `setMermaidConfig` and `setAccentColor` reach mounted and later diagrams, a lock during a label edit keeps only what was already live-committed, code blocks keep ProseMirror's attribute-array guard, read-only follows every editability change (including `setEditable(x, false)` and `setOptions({ editable })`, which emit no update event), canvas edits never write into a non-editable document, and the ` ```mermaid ` fence round-trips through `@tiptap/markdown` and `tiptap-markdown` | A |
| Canvas render loop (what makes `@visimer/dom` re-render) | The triggers and the guards on them: source changes, config changes, and the webfont-settled re-measure that keeps labels from being clipped on a cold load | `packages/dom/test/fonts.test.ts` drives a real `MermaidCanvasView` over a fake mermaid and a stubbed `FontFaceSet`: re-renders once when fonts land late, never when they were already there, never after `destroy()`, never where the document exposes no font set | B |
| SVG correlation (dom package ↔ Mermaid's rendered DOM) | Mermaid's SVG structure can shift between releases | [Chromium smoke tests](tests/browser/smoke.spec.ts) render the 23 diagram types with real Mermaid and count distinct tagged engine entities. On Mermaid 13 the suite also checks exposed SVG identities against the sample. | A for these samples |
| Canvas interaction layer | `@visimer/dom` gestures compiled to engine ops | Playwright clicks visible labels and edge lines, edits labels and class/ER rows, changes a participant type and drags connections. Each edit must match the complete source from a fresh editor given the intended op and render successfully. | A for these gestures |
| React bindings | `@visimer/react` hooks/components over core events | None automated. Thin subscription layer; exercised manually via the playground | uncovered |

## Honest residual

What the current suite cannot catch:

- **Reordered Gantt tasks.** The gesture targets the first task. Mermaid
  draws tasks in date order, but `correlateGantt` assigns source IDs by
  index. On 11, 12 and 13, editing a later bar can therefore change a
  different line. A regression case for that edit belongs with the fix,
  not in the list of accepted gaps.
- **Connected architecture and requirement samples.** The architecture
  fixture keeps the services and group but omits unlabeled edges, which
  trigger warnings in older Mermaid versions. The requirement fixture
  renames an unreferenced element so no relationship refers to its old name.
- **Other labels, layouts and gestures.** A correct count does not guarantee
  that every label is mapped correctly. The suite edits one target per
  sample, not every entity. It does not cover touch, drag thresholds, all
  popovers, alternate renderers, or engines other than Chromium.
- **Pixel-level text fit.** The font-settled re-measure
  is pinned at the contract level (does the view re-render, and only when it
  should), not at the pixel level: jsdom cannot tell us whether a label
  actually fits its box. The browser suite uses actual layout for clicks
  but does not compare screenshots or measure text clipping.
- **Tiptap in a real browser.** The Tiptap suite runs in jsdom with a fake
  mermaid: caret, focus and pointer isolation between the canvas and
  ProseMirror, and the browser's own text undo inside an open label edit,
  are unproven. So are Tiptap 2, `CodeBlockLowlight` (decorations in the
  source pane), Yjs collaboration and its undo commands, and Tiptap with
  real Mermaid 12 (the browser suite mounts the DOM package directly).
- **React render-loop regressions** (stale subscriptions, effect ordering).
  Would need @testing-library/react coverage.

The playground doubles as a manual harness: every editable
type has a sample, and the toolbar/popovers exercise the gesture surface.

## Running

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm test        # package and site suites
corepack pnpm typecheck   # packages, apps and browser suite
corepack pnpm exec playwright install --with-deps chromium
corepack pnpm run smoke
corepack pnpm run smoke --project=11.17.2 -g flowchart
MERMAID_PATH=/absolute/path/to/node_modules/mermaid corepack pnpm run smoke
```

Run from the Visimer workspace root. The [Playwright projects](tests/browser/playwright.config.ts)
use the workspace sources, not published Visimer packages. To add a project,
pin a Mermaid alias in `devDependencies`, add its alias to
`pins`, then refresh the lockfile. `MERMAID_PATH` replaces the matrix for one
run. CI runs the pins on Visimer changes and probes a fresh install daily
under the same release-age policy. The daily watch deliberately includes
new majors before Visimer declares support. For example, if Mermaid 13
becomes eligible before the compatibility fixes land, its wrong class and
ER edits should turn the watch red. Reproduce the reported version with
`MERMAID_PATH` and compare it with the pinned projects.

The oldest browser project tests Mermaid 11.13.0. This is a test floor,
not a peer range: the Tiptap adapter currently allows earlier 11.x versions
that the browser suite does not cover.

Each case gets a fresh context. Only the in-memory page and bundle can load.
Console errors, warnings, page errors and unexpected requests fail the test.
Set `SMOKE_PLANT_MISMATCH=1` or `SMOKE_PLANT_CONSOLE=1` on the flowchart
command to check that an incorrect edit or console error makes it fail.

**Known gaps are assertions, not skips.** [The samples](tests/browser/samples.ts)
pin architecture (0/5, icon names instead of captions), sankey (2/5, shared
source labels and an obstructed click), gitgraph (3/5, repeated branch names)
and block (5/7, missing labels). Architecture and sankey must leave selection
empty and source unchanged. ZenUML is view-only: 11 uses the playground plugin,
12 must report the specific missing-diagram error because the plugin excludes
12, and 13 uses its native renderer. A fixed gap fails until its expectation
changes. Never accept a wrong source edit as a gap.

## Triage the daily watch

- `scheduled-lane:visimer-mermaid-suite`: a failing test reached the canvas
  render event. Inspect the failure and the resolved version in the run log.
  Compare it with the same sample on a pinned project.
- `scheduled-lane:visimer-mermaid-infra`: the run was cancelled or lacked
  a failing canvas observation for this attempt. Check installation, browser
  launch and the test report. A reporter-only rerun can have stale evidence;
  rerun the whole workflow to collect a new observation.

To reproduce a reported release, replace `12.4.1` below with the version
from the install step. The fresh install keeps the workspace release policy.

```bash
probe=$(mktemp -d)
cp pnpm-workspace.yaml "$probe/"
printf '%s\n' '{"private":true,"dependencies":{"mermaid":"12.4.1"}}' > "$probe/package.json"
corepack pnpm --dir "$probe" install --ignore-scripts --no-frozen-lockfile
MERMAID_PATH="$probe/node_modules/mermaid" corepack pnpm run smoke
```
