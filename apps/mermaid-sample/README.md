# Visimer renderer samples

From the Visimer workspace root, use Node 24 and run `corepack pnpm install --frozen-lockfile` once. Choose a sample, then open the URL Vite prints:

| Sample | Start | What it shows |
| --- | --- | --- |
| [Compare](../compare-sample/src/main.ts) | `corepack pnpm --filter compare-sample dev` | Two editable canvases and one source document |
| [Mermaid](src/main.ts) | `corepack pnpm --filter mermaid-sample dev` | Switch Mermaid versions without losing edits |
| [Pele](../pele-sample/src/main.ts) | `corepack pnpm --filter pele-sample dev` | Visimer with the Pele renderer adapter |

Start with **Compare**. Double-click **Customer order** in Pele, type **Web order** and press Enter. Check the source on the left and the updated Mermaid canvas. Rename it again in Mermaid, then click **Undo**. Both views use the same editor, so there’s only one history per diagram.

Try **Connect** and drag between nodes, or pick **Sequence diagram** and drag a message up or down. Switch back to the flowchart to see your edits. Reload to reset all examples.

## Override Mermaid 13.0.0

Mermaid and Compare include Mermaid 11.13.0, 12.4.1 and 13.0.0. To test a separate 13.0.0 installation, set `MERMAID_PATH` to its absolute package directory, not its parent or a JavaScript file. For example:

```sh
probe=$(mktemp -d)
npm install --prefix "$probe" --ignore-scripts mermaid@13.0.0
MERMAID_PATH="$probe/node_modules/mermaid" corepack pnpm --filter compare-sample dev
```

Replace `dev` with `build` to bundle the sample. Set the variable when starting Vite or building, not when serving a finished build.

The picker uses the [playground examples](../js-playground/src/samples.ts) for editable diagram types, except ZenUML: these samples do not register its Mermaid 11/12 plugin, and Pele does not support it. See [Testing](../../TESTING.md) for renderer-specific limitations.
