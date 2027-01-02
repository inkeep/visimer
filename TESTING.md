# Testing substrate

A map of the product seams, what covers each one today, and what no current
substrate can prove. Grades: **A** real component over its real interface,
**B** narrow integration against a realistic fake, **uncovered** no automated
test exercises the seam.

Journey and Treemap insertion is covered by `packages/core/test/contextual-journey-treemap.test.ts`, `packages/dom/test/journey-treemap-rebase.test.ts` and `tests/browser/journey-treemap.spec.ts`.

## Seams

| Seam | What crosses it | Substrate | Grade |
|---|---|---|---|
| Core engine (parse → ops → minimal edits → history) | Public contract of `@visimer/core`; diagram editing operations | `packages/core/test/*.test.ts` run the real engine on real Mermaid source and assert emitted code, round-trips, and undo | A |
| `bindTextPane` editor contract | The adapter contract any code editor integration implements | `packages/core/test/textpane.test.ts` drives the binding through an in-memory pane that implements exactly the shipped adapter interface: both sync directions, caret selection, reveal, drift resync, dispose | B |
| CodeMirror binding | `@visimer/codemirror` against a real CodeMirror 6 `EditorView` | `packages/codemirror/test/binding.test.ts` (jsdom): engine ops → view, view edits → engine, decorations in the DOM, caret → entity selection, engine-authoritative undo, teardown | A |
| Monaco binding | `@visimer/monaco` against the structural editor interface it binds | `packages/monaco/test/binding.test.ts`: fake implementing exactly the bound surface (both sync directions, decorations, caret reasons, undo keys, dispose), plus a compile-time conformance check that real `monaco-editor` types satisfy the interface | B |
| Tiptap extension | `@visimer/tiptap` inside a real Tiptap 3 editor (StarterKit): `codeBlock` nodes with language `mermaid` ⇄ canvas | `packages/tiptap/test/mermaid.test.ts` (jsdom, fake mermaid): writes in both directions, undo, read-only, rejected write-backs, unmounting with an open label, and Markdown round trips | A |
| Canvas render loop (what makes `@visimer/dom` re-render) | The triggers and the guards on them: source changes, config changes, and the webfont-settled re-measure that keeps labels from being clipped on a cold load | `packages/dom/test/fonts.test.ts` drives a real `MermaidCanvasView` over a fake mermaid and a stubbed `FontFaceSet`: re-renders once when fonts land late, never when they were already there, never after `destroy()`, never where the document exposes no font set | B |
| SVG correlation (dom package ↔ Mermaid's rendered DOM) | Mermaid's SVG structure can shift between releases | [Chromium smoke tests](tests/browser/smoke.spec.ts) render the 23 diagram types with real Mermaid and count distinct tagged engine entities. On Mermaid 13 the suite also checks exposed SVG identities against the sample. | A for these samples |
| Canvas interaction layer | `@visimer/dom` gestures compiled to engine ops | Playwright clicks labels and edge lines, edits class/ER rows and a date-reordered Gantt task, changes a participant type while preserving its visible alias, and drags connections. Each edit must match the complete source from a fresh editor given the intended op and render successfully. | A for these gestures |
| React bindings | `@visimer/react` component over core events | `packages/react/test/react.test.ts` (jsdom, fake mermaid, controlled clock) and browser smoke tests through `apps/playground/test/react-host.ts`: open labels, late or reordered `code` values, and a new renderer. `useMermaidEditor` is exercised manually via the playground | B |
| Published packages in an app's bundle | What a bundler keeps of the built packages | `corepack pnpm run test:packed` packs core, dom, React and Tiptap after `corepack pnpm build`, bundles one entry for each with esbuild and Vite, and checks that only the Pele entry holds the code that matches Pele drawings. It also checks that the default entry defers diagram code until first use, the slim build omits unselected editors, and the all entry works without dynamic imports. It prints the sizes | A |

## Honest residual

What the current suite cannot catch:

- **Packet insertion:** The browser tests cover representative Mermaid versions and the default Packet renderer; other renderer configurations and escaped or multiline field labels are not exhaustively exercised.

- **Radar insertion:** Representative grouped and multiline data are tested against Mermaid 12 and 13; escaped labels, unusual options and other renderer configurations remain outside the exercised insertion subset.

- **JSON diagrams:** `tests/browser/json.spec.ts` covers representative
  Mermaid 13 interactions. It does not exercise every JSON string, object
  layout or host integration. JSON diagrams are unavailable in Mermaid 11,
  12 and Pele.
- **YAML diagrams:** `tests/browser/yaml.spec.ts` covers representative
  Mermaid 13 interactions; not every scalar style, collection layout or host
  integration is exercised. YAML diagrams are unavailable in Mermaid 11,
  12 and Pele.
- **Railroad diagrams:** `tests/browser/railroad.spec.ts` exercises literal-only
  IR, EBNF, ABNF and PEG rules on Mermaid 12.0.0, 12.4.1 and 13. Complex grammars,
  references, escaped and repeated terminals remain source-only; Pele and
  older Mermaid versions are not covered by these editing controls.

- **Wardley maps:** `tests/browser/wardley.spec.ts` checks representative component rename,
  references, coordinates, connections, nearby insertion and undo using real Mermaid 12.4.1 and 13;
  it does not cover every supported name, layout or host integration.

- **Connected architecture and requirement samples.** The architecture
  fixture keeps the services and group but omits unlabeled edges, which
  trigger warnings in older Mermaid versions. The requirement fixture
  renames an unreferenced element so no relationship refers to its old name.
- **Other labels, layouts and gestures.** A correct count does not guarantee
  that every label is mapped correctly. The suite edits representative
  targets, not every entity. Continuous touch gestures use Chromium's
  emulation, not a physical phone or trackpad. The suite does not cover
  every drag threshold, popover or renderer. Each selected browser runs
  the whole suite with one worker per job. Chromium uses 9 shards, Firefox
  16 and WebKit 12. `tests/browser/shard.mjs` deals the listed tests
  out round-robin, so the slower Mermaid 12 cases spread over every shard,
  and refuses a shard whose test list would select anything else. Sized
  from CI's 4-vCPU runners, each job should take about 9 of its 15 minutes.
  Add shards when an engine's jobs pass 12.
- **Pixel-level text fit.** The font-settled re-measure
  is pinned at the contract level (does the view re-render, and only when it
  should), not at the pixel level: jsdom cannot tell us whether a label
  actually fits its box. The browser suite uses actual layout for clicks
  and does not compare screenshots. Its one pixel check reads a screenshot
  to confirm that letters typed past a label's box on a slow diagram are
  painted; it does not measure clipping inside the box.
- **Tiptap beyond StarterKit.** The browser suite mounts a Tiptap 3 editor
  with StarterKit and the Mermaid extension around real Mermaid
  (`packages/tiptap/test/browser-host.ts`). It covers label edits, keys at
  a label's edges, label undo inside the document, outside changes and
  refused writes in that host. Tiptap 2, `CodeBlockLowlight` (decorations
  in the source pane), Yjs collaboration and its undo commands, and Tiptap
  with Pele are unproven.

The playground doubles as a manual harness for its bundled samples. Other diagrams can be pasted when the selected renderer supports them, and the toolbar and popovers exercise the gesture surface. Version-gated JSON, YAML, Use Case and C4 beta fixtures live in `tests/browser/json.spec.ts`, `tests/browser/yaml.spec.ts` and `tests/browser/usecase.spec.ts` and `tests/browser/c4-beta.spec.ts`.

## Running

`tests/browser/quadrant-insert.spec.ts`, `sankey-insert.spec.ts` and
`gitgraph-insert.spec.ts` exercise selection-relative insertion against real
Mermaid. `context-insert-races.spec.ts` checks stale gestures and read-only
behavior; `playground-context-insert.spec.ts` covers the React and JS hosts.
`context-insert-legacy.spec.ts` renders and undoes repeated unanchored defaults.
The corresponding core tests cover source preservation and refused inputs.
Run a single fixture with `corepack pnpm exec playwright test --config
tests/browser/playwright.config.ts tests/browser/quadrant-insert.spec.ts`;
use `MERMAID_PATH` to select a renderer version.

Contextual insertion coverage for Architecture, Block, classic C4 and Requirement lives in `tests/browser/architecture-insert.spec.ts`, `tests/browser/block-insert.spec.ts` and `tests/browser/c4-requirement-insert.spec.ts`, with focused core and stale-write tests beside the implementations.

The Event Modeling browser fixture in `tests/browser/eventmodeling.spec.ts` runs on the default Mermaid 11.17.2, 12.4.1 and 13.0.0 projects; use `MERMAID_PATH` to probe a different version.

The Agentflow browser fixture in `tests/browser/agentflow.spec.ts` uses the
real Mermaid 12 and 13 renderers, with version-gated headers. It checks a
task label, typed branch label, nested-flow insertion, undo and read-only
behavior. Unit tests cover preserved metadata, connector labels, typed edges,
external replacement and conservative refusal of `global` containment.
Run the focused browser fixture with `corepack pnpm exec playwright test --config tests/browser/playwright.config.ts tests/browser/agentflow.spec.ts`.

The swimlane browser fixture in `tests/browser/swimlane.spec.ts` exercises
`swimlane-beta` on Mermaid 11.16 and later and Mermaid 12, and both `swimlane` and `swimlane-beta` on
Mermaid 13. It checks lane and handoff labels, a nested box, lane-scoped step
insertion, a new lane with a starter step, a cross-lane connection, undo and
read-only behavior. The test skips renderers that do not support these
headers. Mermaid 12.4.1 does not visibly draw the nested box title in this
fixture; the box can still be selected. Ambiguous ownership and unrecognized
group boundaries are refused, and node deletion and duplication remain
unavailable for swimlanes.

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm test        # package and site suites
corepack pnpm typecheck   # packages, apps and browser suite
corepack pnpm exec playwright install --with-deps chromium
corepack pnpm run smoke
corepack pnpm run smoke --project=11.17.2 -g flowchart
corepack pnpm exec playwright install --with-deps firefox webkit
VISIMER_SMOKE_BROWSER=firefox corepack pnpm run smoke
node tests/browser/shard.mjs 3 18 > shard.txt && VISIMER_SMOKE_BROWSER=webkit corepack pnpm run smoke --test-list shard.txt
MERMAID_PATH=/absolute/path/to/node_modules/mermaid corepack pnpm run smoke
```

Run from the Visimer workspace root. The [Playwright projects](tests/browser/playwright.config.ts)
use the workspace sources, not published Visimer packages. The default run
covers Mermaid 11.13.0, 11.17.2, 12.4.1 and 13.0.0, plus Pele. To add a project,
pin a Mermaid alias in `devDependencies`, add its alias to
`pins`, then refresh the lockfile. `MERMAID_PATH` replaces the matrix for one
run. CI checks all five projects in Chromium on each pull request update
that selects Visimer. Each update to the Visimer release pull request
also runs Firefox and WebKit.

The daily watch probes a fresh Mermaid install in Chromium under the
same release-age policy. It deliberately includes
new majors before Visimer declares support. Reproduce the reported version
with `MERMAID_PATH` and compare it with the pinned projects.

The oldest browser project tests Mermaid 11.13.0. Earlier 11.x releases
can lose the visible alias when a participant changes type.

To exercise the optional HTML labels plugin, point both variables at packages
from the same external Mermaid 13 installation:

```bash
MERMAID_PATH=/absolute/path/to/node_modules/mermaid \
MERMAID_HTML_LABELS_PATH=/absolute/path/to/node_modules/@mermaid-js/plugin-html-labels \
corepack pnpm run smoke
```

Each case gets a fresh context. Only the in-memory page and bundle can load.
Console errors, warnings, page errors and unexpected requests fail the test.
Set `SMOKE_PLANT_MISMATCH=1` or `SMOKE_PLANT_CONSOLE=1` on the flowchart
command to check that an incorrect edit or console error makes it fail.

**Known gaps are assertions, not skips.** A fixed gap fails until its
[expectation](tests/browser/samples.ts) changes. Never accept a wrong source
edit as a gap.

- On 11 and 12, Sankey maps two shared source captions for five ribbons.
  On 13, all five ribbons must map to distinct links and support selection.
  The architecture sample maps all five items on every pin.
- Gitgraph's branch captions remain partial when branch and checkout rows share
  a name; matched bare commits are selectable. Block remains partial (5/7,
  missing labels) on all three majors.
- ZenUML's flat explicit-participant subset is editable; other forms remain view-only. `tests/browser/zenuml.spec.ts` checks 11 and 12 with the plugin and 13 by itself, including ordered insertion, undo, read-only, nested-source refusal and a stale-target interruption.

## Pele

`corepack pnpm run smoke --project=pele` runs the Chromium suite
with Pele 1.13.0, pinned in `packages/dom`. The default matrix includes Pele;
`MERMAID_PATH` still selects only the requested Mermaid install. All 23 editable
samples (including the second flowchart) check a real click and compare the
complete edited source with a fresh core editor. The suite also clicks edge
paths, drags connections, changes a participant type, and edits class, ER
and Gantt rows. The Sankey case clicks a ribbon, not a shared node caption.

The partial samples pin the exact editable IDs: Gitgraph (3/5, repeated
branch references) and block (6/7, no composite label). ZenUML must report
Pele's unsupported-diagram error without edits.
The DOM package tests also exercise ambiguous and missing matches, hidden
or invisible elements, diagnostics and undo with real Pele output.

## Parser parity with Mermaid

`node tests/parity/parity.mjs` reads each diagram with `@visimer/core` and
with Mermaid's own parser (`prepare()`, Mermaid 13 or later), then compares
what both found. `core-facts.js` and `mermaid-facts.js` list the facts per
diagram type.
It prints, per diagram type, how many diagrams differ.

```bash
node tests/parity/parity.mjs
node tests/parity/extract.mjs /path/to/mermaid-checkout /tmp/corpus.json
node tests/parity/parity.mjs --corpus /tmp/corpus.json --report /tmp/parity.txt
MERMAID_PATH=/absolute/path/to/node_modules/mermaid node tests/parity/parity.mjs
```

Without `--corpus` it checks the cases in `tests/parity/cases.json`, written
by `cases.mjs`, which must all agree. A diagram that Mermaid rejects, or whose
type either side does not read, counts as a difference. `extract.mjs` collects the examples in a
Mermaid checkout's docs, `dev-diagrams` and `e2e` folders. Differences that
are recorded in the file named by `--known` (default `known.json`, written by
`--write-known`) are not reported again; any new one makes the command exit 1.
Differences that remain on the full corpus are design limits: a line-based
item holds one label per line, so a timeline line with two events, a radar
line with several axes and a block line with several blocks expose one label
each; an ER relation to a subgraph makes an entity; and quoted subgraph ids
keep their quotes.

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
