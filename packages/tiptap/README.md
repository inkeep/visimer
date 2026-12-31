# @visimer/tiptap

Visual Mermaid diagram editing for Tiptap: WYSIWYG Mermaid code blocks for your markdown editor.

Add one extension and every ` ```mermaid ` code block in your Tiptap editor renders as a live diagram you can edit in place: double-click a label to rename it, drag to connect nodes, pick shapes and arrows from popovers. Each canvas edit is written back into the code block as a minimal text change, so your markdown keeps a plain ` ```mermaid ` fence. Powered by [Visimer](https://github.com/inkeep/visimer).

## Install

```bash
npm i @visimer/tiptap @tiptap/core@3 @tiptap/pm@3 @tiptap/starter-kit@3 mermaid
```

## Quick start

The extension now loads editing support on demand. Use ESM code splitting and deploy the generated chunks, including older ones used by open tabs. If a chunk fails to load, the block still displays the diagram and reports that editing is unavailable. Reload the page to pick up a fresh deployment.

```ts
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import mermaid from 'mermaid'
import { Mermaid } from '@visimer/tiptap'

new Editor({
  element: document.querySelector('#editor')!,
  extensions: [StarterKit, Mermaid.configure({ mermaid })],
  content: '<pre><code class="language-mermaid">flowchart TD\n  A[Start] --> B[Ship]</code></pre>',
})
```

The extension uses a plain ProseMirror node view, so it works the same in React (`useEditor` from `@tiptap/react`), Vue (`@tiptap/vue-3`) and vanilla Tiptap: add `Mermaid.configure({ mermaid })` to your `extensions`.

## Markdown round-trip

With [`@tiptap/markdown`](https://tiptap.dev/docs/editor/markdown):

````ts
import { Markdown } from '@tiptap/markdown'

const editor = new Editor({
  element,
  extensions: [StarterKit, Markdown, Mermaid.configure({ mermaid })],
  content: '```mermaid\nflowchart TD\n  A[Start] --> B[Ship]\n```',
  contentType: 'markdown',
})

editor.getMarkdown()
````

With [`tiptap-markdown`](https://github.com/aguingand/tiptap-markdown), read it back with `editor.storage.markdown.getMarkdown()`.

- **No new node type.** `@visimer/tiptap` renders the `codeBlock` node you already have whenever its `language` is `mermaid`. Any markdown parser and serializer that handles fenced code blocks therefore keeps the ` ```mermaid ` fence. Both libraries above are covered by this package's tests.
- **Minimal edits.** Renaming a node changes only that label in the block's text. Comments, spacing and syntax Visimer does not understand stay exactly as written.
- **Other languages are untouched.** Code blocks with any other language, or none, render as normal code blocks.

## Options

| Option | Type | Default | Description |
|---|---|---|---|
| `mermaid` | `MermaidLike` | required, unless you pass `renderer` | Your mermaid instance: `import mermaid from 'mermaid'`. |
| `renderer` | `RendererAdapter` | none | A renderer to use instead of `mermaid`: `peleAdapter(pele, options)` or `mermaidAdapter(mermaid, config)` from `@visimer/dom`. Passing both throws. |
| `mermaidConfig` | `Record<string, unknown>` | `{}` | Passed to `mermaid.initialize`, for example `{ theme: 'dark' }`. Only with `mermaid`: an adapter takes its config when you create it, so passing this with `renderer` throws. |
| `readOnly` | `boolean` | `false` | Show diagrams without canvas editing. Diagrams are also read-only whenever the editor is not editable (`editor.setEditable(false)`). |
| `accentColor` | `string \| null` | `null` | CSS color for the canvas selection, hover and connect highlights, for example `'#0e7c6b'` or `'var(--ring)'`. |

## Changing the theme

Change `mermaidConfig` or the accent color on a live editor, for example when your app switches between light and dark, with the `setMermaidConfig` and `setAccentColor` commands. `setMermaidConfig` is merged into the current config and re-renders every diagram; with `renderer` it does nothing and returns `false`. Both apply to diagrams added later:

```ts
editor.commands.setMermaidConfig({ theme: isDark ? 'dark' : 'default' })
editor.commands.setAccentColor(isDark ? '#5eead4' : '#0e7c6b')
```

## Behavior

- **Canvas and source stay in sync.** Each mermaid block shows the diagram above its source text. Edit either one; the other follows. Canvas edits land as the engine's exact text edits, so the cursor and the rest of the source stay where they were.
- **The document has the last word.** If the editor is not editable, or another extension rejects the change (for example a `CharacterCount` limit), the diagram goes back to the text in the document.
- **Locking stops a label edit where it stands.** If the editor becomes read-only while a label is open for editing, the edit stops: text the canvas already wrote into the document (it writes a label you are typing after a short pause) stays there as a normal, undoable change, nothing more is written, the canvas names the label whose newer text it did not write, and the diagram redraws from the document.
- **One undo history.** Cmd+Z / Ctrl+Z and redo (Shift+Cmd+Z, Ctrl+Y) on the canvas run the editor's own `undo` / `redo` commands, so diagram edits and text edits share the document's history. StarterKit's undo/redo provides these commands; without any `undo` command, the canvas falls back to its own undo, which still writes through the document but covers only edits made on the canvas, and a change made to the block outside the canvas clears its redo. Pressed while a canvas edit is still being checked, these keys wait for the result, so the newest edit is undone first; if the check refuses the edit or a change to the document cancels it, they change nothing. While a label is open for editing on the canvas, Cmd+Z / Ctrl+Z is left to that label, which keeps its own undo history for the text typed into it. While diagrams are read-only these keys do nothing on the canvas.
- **Closing keeps the text.** A label still open when you call `editor.unmount()` or `editor.destroy()` is in the document before the call returns, unless the check has already refused its text.
- **The canvas keeps its own input.** Clicks and keys on the diagram stay with the diagram; they do not move the text cursor or edit the surrounding document.

## Styling

| Selector | Element |
|---|---|
| `.visimer-mermaid` | Wrapper around one mermaid block |
| `.visimer-mermaid-canvas` | The diagram canvas |
| `.visimer-mermaid pre` | The source pane, rendered by your code block extension with its usual attributes |

## Requirements

- Tiptap 3.0.1 or later (`@tiptap/core` and `@tiptap/pm`).
- `mermaid` 11.13 or a later 11.x release, 12, or 13.
- A code block node named `codeBlock` with a `language` attribute that does not set its own node view. StarterKit's code block qualifies. If your code block uses its own node view (for example a React node view), that view takes precedence and diagrams are not rendered.

## Related packages

- [`@visimer/core`](https://github.com/inkeep/visimer/tree/main/packages/core): the headless editing engine.
- [`@visimer/dom`](https://github.com/inkeep/visimer/tree/main/packages/dom): the interactive canvas this extension mounts.
- [`@visimer/react`](https://github.com/inkeep/visimer/tree/main/packages/react): a standalone React component.

## License

[MIT](https://github.com/inkeep/visimer/blob/main/LICENSE) © [Inkeep](https://inkeep.com)
