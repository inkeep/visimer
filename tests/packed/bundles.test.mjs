import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'

const root = resolve(import.meta.dirname, '../..')
const domSource = join(root, 'packages/dom/src')
const PELE_MATCHING = 'correlate.pele.ts'
const peleClasses = text => new Set(text.match(/\bpele-[a-z0-9-]*[a-z0-9]/g))
const shared = peleClasses(readdirSync(domSource, { recursive: true }).filter(file => file.endsWith('.ts') && file !== PELE_MATCHING).map(file => readFileSync(join(domSource, file), 'utf8')).join('\n'))
const matched = [...peleClasses(readFileSync(join(domSource, PELE_MATCHING), 'utf8'))].filter(name => !shared.has(name))
const peers = ['react', 'react/jsx-runtime', '@tiptap/core', '@tiptap/pm/model', '@tiptap/pm/state', '@tiptap/pm/view']

const entries = {
  'Mermaid canvas': {
    pele: false,
    code: `import { MermaidWysiwygEditor } from '@visimer/core'
import { MermaidCanvasView } from '@visimer/dom'
export const mount = (container, mermaid) => new MermaidCanvasView({ editor: new MermaidWysiwygEditor({ code: '' }), container, mermaid })`,
  },
  'Pele canvas': {
    pele: true,
    code: `import { MermaidWysiwygEditor } from '@visimer/core'
import { MermaidCanvasView, peleAdapter } from '@visimer/dom'
export const mount = (container, pele) => new MermaidCanvasView({ editor: new MermaidWysiwygEditor({ code: '' }), container, renderer: peleAdapter(pele) })`,
  },
  'React with Mermaid': { pele: false, code: "export { MermaidWysiwyg } from '@visimer/react'" },
  'Tiptap with Mermaid': { pele: false, code: "export { Mermaid } from '@visimer/tiptap'" },
}

let scratch

before(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'visimer-bundles-')))
  for (const name of ['core', 'dom', 'react', 'tiptap']) {
    const target = join(scratch, 'node_modules/@visimer', name)
    const tarball = join(scratch, name + '.tgz')
    mkdirSync(target, { recursive: true })
    execFileSync('pnpm', ['pack', '--out', tarball], { cwd: join(root, 'packages', name), stdio: 'pipe' })
    execFileSync('tar', ['-xzf', tarball, '-C', target, '--strip-components=1'])
    const { exports } = JSON.parse(readFileSync(join(target, 'package.json'), 'utf8'))
    assert.equal(exports['.'].import, './dist/index.js', name + ' must resolve to its built files')
    readFileSync(join(target, 'dist/index.js'))
  }
  const { dependencies = {} } = JSON.parse(readFileSync(join(scratch, 'node_modules/@visimer/core/package.json'), 'utf8'))
  for (const name of Object.keys(dependencies)) {
    const target = join(scratch, 'node_modules', name)
    mkdirSync(dirname(target), { recursive: true })
    symlinkSync(realpathSync(join(root, 'packages/core/node_modules', name)), target, 'dir')
  }
})

after(() => rmSync(scratch, { recursive: true, force: true }))

const bundlers = {
  async esbuild(code) {
    const { build } = createRequire(join(root, 'package.json'))('esbuild')
    const { outputFiles } = await build({
      stdin: { contents: code, resolveDir: scratch },
      bundle: true, minify: true, format: 'esm', write: false, logLevel: 'error',
      external: peers,
    })
    return outputFiles[0].text
  },
  async Vite(code) {
    const vite = createRequire(join(root, 'apps/js-playground/package.json')).resolve('vite')
    const { build } = await import(pathToFileURL(vite).href)
    const entry = join(scratch, 'entry.js')
    const result = await build({
      root: scratch, configFile: false, logLevel: 'error',
      plugins: [{ name: 'entry', enforce: 'pre', resolveId: id => id === entry ? id : null, load: id => id === entry ? code : null }],
      build: { write: false, minify: true, lib: { entry, formats: ['es'] }, rollupOptions: { external: peers } },
    })
    return [result].flat().flatMap(({ output }) => output).map(chunk => chunk.code ?? '').join('')
  },
}

const slim = `import { createEditor, MermaidCanvasView, flowchart } from '@visimer/dom/slim'
export const mount = (container, mermaid, code) =>
  new MermaidCanvasView({ editor: createEditor({ code, diagrams: [flowchart] }), container, mermaid })`
const eager = "export { createEditor, MermaidCanvasView } from '@visimer/dom/all'"
const features = ['setEdgeAnimation', 'seq.reverseMessage', 'cl.setCardinality', 'st.setStateType', 'er.setIdentifying', 'pie.addSlice', 'gantt.setTaskMeta', 'Add JSON property', 'New point', 'Map keys must be unique']
const included = code => features.filter(feature => code.includes(feature))

async function splitBundle(name, contents, t) {
  const { build } = createRequire(join(root, 'package.json'))('esbuild')
  const outdir = join(scratch, name)
  const { metafile } = await build({
    stdin: { contents, resolveDir: scratch }, external: peers,
    bundle: true, minify: true, format: 'esm', splitting: true, outdir, outExtension: { '.js': '.mjs' },
    absWorkingDir: scratch, metafile: true, logLevel: 'error',
  })
  const initial = new Set()
  function follow(path) {
    if (initial.has(path)) return
    initial.add(path)
    for (const link of metafile.outputs[path].imports) if (!link.external && link.kind !== 'dynamic-import') follow(link.path)
  }
  follow(name + '/stdin.mjs')
  const read = file => readFileSync(join(scratch, file), 'utf8')
  const entry = [...initial].map(read)
  assert.deepEqual(included(entry.join('')), [])
  assert.deepEqual(included(Object.keys(metafile.outputs).map(read).join('')), features)
  const bytes = entry.reduce((sum, js) => sum + gzipSync(js).length, 0)
  t.diagnostic(`${name} before first diagram: ${(bytes / 1024).toFixed(1)} KiB gzipped`)
  return pathToFileURL(join(outdir, 'stdin.mjs')).href
}

test('the default canvas loads diagram editors only on demand from the packed modules', async t => {
  const entry = await splitBundle('dom', "export { createEditor, MermaidCanvasView } from '@visimer/dom'", t)
  const { createEditor } = await import(entry)
  const editor = createEditor({ code: 'flowchart LR\nA --> B' })
  assert.equal(editor.result.flowchart, null)
  await editor.prepare()
  assert.equal(editor.result.flowchart.nodes.length, 2)
  editor.setCode('sequenceDiagram\nAlice->>Bob: test')
  assert.equal(editor.result.sequence, null)
  await editor.prepare()
  assert.equal(editor.result.sequence.events.length, 1)
})

test('packed default, selected and all editors support contextual insertions', async t => {
  const entry = await splitBundle('context-insert-lazy', "export { createEditor } from '@visimer/dom'", t)
  const lazy = await import(entry)
  const slim = await import(pathToFileURL(join(scratch, 'node_modules/@visimer/dom/dist/slim.js')).href)
  const all = await import(pathToFileURL(join(scratch, 'node_modules/@visimer/dom/dist/all.js')).href)
  for (const [diagram, code, op, expected, legacy] of [
    ['quadrant', 'quadrantChart\n A: [0.2, 0.2]', { type: 'quadrant.addPoint', after: 'item:1', x: 0.6, y: 0.2 }, '\n New point: [0.6, 0.2]', '\n New point: [0.5, 0.5]'],
    ['sankey', 'sankey-beta\nA,B,1', { type: 'sankey.addFlow', source: 'B', target: 'C', value: 2 }, '\nB,C,2', '\nSource,Target,10'],
    ['gitgraph', 'gitGraph\n commit', { type: 'gitgraph.addCommit', after: 'item:1' }, '\n commit id: "New commit"', '\n commit'],
  ]) {
    for (const editor of [lazy.createEditor({ code }), slim.createEditor({ code, diagrams: [slim[diagram]] }), all.createEditor({ code })]) {
      assert.equal(await editor.prepare(), true)
      assert.ok(editor.dispatch(op), diagram)
      assert.equal(editor.code, code + expected)
      assert.equal(editor.undo(), true)
      assert.equal(editor.code, code)
      assert.ok(editor.dispatch({ type: 'li.addItem' }), diagram)
      assert.equal(editor.code, code + legacy)
      assert.equal(editor.undo(), true)
      assert.equal(editor.code, code)
    }
  }
})

test('packed default, slim and all editors load Ishikawa operations', async t => {
  const code = 'ishikawa-beta\n  Problem\n  Cause\n    Detail'
  const entry = await splitBundle('dom-ishikawa', "export { createEditor } from '@visimer/dom'", t)
  const lazy = await import(entry)
  const slim = await import(pathToFileURL(join(scratch, 'node_modules/@visimer/dom/dist/slim.js')).href)
  const all = await import(pathToFileURL(join(scratch, 'node_modules/@visimer/dom/dist/all.js')).href)
  for (const editor of [lazy.createEditor({ code }), slim.createEditor({ code, diagrams: [slim.ishikawa] }), all.createEditor({ code })]) {
    assert.equal(await editor.prepare(), true)
    assert.ok(editor.dispatch({ type: 'li.setLabel', itemId: 'item:2', label: 'Method' }))
    assert.equal(editor.code, code.replace('Cause', 'Method'))
  }
})

test('packed default, slim and all editors load Venn operations', async t => {
  const code = 'venn-beta\n  set A["Alpha"]\n  set B["Beta"]'
  const entry = await splitBundle('dom-venn', "export { createEditor } from '@visimer/dom'", t)
  const lazy = await import(entry)
  const slim = await import(pathToFileURL(join(scratch, 'node_modules/@visimer/dom/dist/slim.js')).href)
  const all = await import(pathToFileURL(join(scratch, 'node_modules/@visimer/dom/dist/all.js')).href)
  for (const editor of [lazy.createEditor({ code }), slim.createEditor({ code, diagrams: [slim.venn] }), all.createEditor({ code })]) {
    assert.equal(await editor.prepare(), true)
    assert.ok(editor.dispatch({ type: 'li.setLabel', itemId: 'item:1', label: 'First' }))
    assert.equal(editor.code, code.replace('Alpha', 'First'))
  }
})

test('packed Event Modeling editors edit frames through lazy, selected and all entries', async t => {
  const code = 'eventmodeling\n  tf 01 evt First'
  const entry = await splitBundle('eventmodeling-lazy', "export { createEditor } from '@visimer/dom'", t)
  const lazy = await import(entry)
  const slim = await import(pathToFileURL(join(scratch, 'node_modules/@visimer/dom/dist/slim.js')).href)
  const all = await import(pathToFileURL(join(scratch, 'node_modules/@visimer/dom/dist/all.js')).href)
  for (const editor of [lazy.createEditor({ code }), slim.createEditor({ code, diagrams: [slim.eventmodeling] }), all.createEditor({ code })]) {
    assert.equal(await editor.prepare(), true)
    assert.ok(editor.dispatch({ type: 'li.setLabel', itemId: 'item:1', label: 'Changed' }))
    assert.equal(editor.code, code.replace('First', 'Changed'))
    assert.equal(editor.undo(), true)
    assert.equal(editor.code, code)
    assert.ok(editor.dispatch({ type: 'eventmodeling.addFrame', after: 'item:1', kind: 'cmd', name: 'DoWork' }))
    assert.equal(editor.code, code + '\n  rf 02 cmd DoWork')
    assert.equal(editor.undo(), true)
    assert.equal(editor.code, code)
  }
})

test('packed default, slim and all editors load Cynefin operations', async t => {
  const code = 'cynefin-beta\n  complex\n    "Investigate"'
  const entry = await splitBundle('dom-cynefin', "export { createEditor } from '@visimer/dom'", t)
  const lazy = await import(entry)
  const slim = await import(pathToFileURL(join(scratch, 'node_modules/@visimer/dom/dist/slim.js')).href)
  const all = await import(pathToFileURL(join(scratch, 'node_modules/@visimer/dom/dist/all.js')).href)
  for (const editor of [lazy.createEditor({ code }), slim.createEditor({ code, diagrams: [slim.cynefin] }), all.createEditor({ code })]) {
    assert.equal(await editor.prepare(), true)
    assert.ok(editor.dispatch({ type: 'li.setLabel', itemId: 'item:2', label: 'Observe' }))
    assert.equal(editor.code, code.replace('Investigate', 'Observe'))
  }
})

test('packed default, slim and all editors load Wardley operations', async t => {
  const code = 'wardley-beta\n  component API [0.5, 0.4]'
  const entry = await splitBundle('dom-wardley', "export { createEditor } from '@visimer/dom'", t)
  const lazy = await import(entry)
  const slim = await import(pathToFileURL(join(scratch, 'node_modules/@visimer/dom/dist/slim.js')).href)
  const all = await import(pathToFileURL(join(scratch, 'node_modules/@visimer/dom/dist/all.js')).href)
  for (const editor of [lazy.createEditor({ code }), slim.createEditor({ code, diagrams: [slim.wardley] }), all.createEditor({ code })]) {
    assert.equal(await editor.prepare(), true)
    assert.ok(editor.dispatch({ type: 'li.setLabel', itemId: 'item:1', label: 'Service' }))
    assert.equal(editor.code, code.replace('API', 'Service'))
  }
})

test('packed lazy, selected and all entries edit swimlanes without loading unrelated slim editors', async t => {
  const lazy = await splitBundle('swimlane-lazy', "export { createEditor } from '@visimer/dom'", t)
  const selected = await bundlers.esbuild("export { createEditor, swimlane } from '@visimer/dom/slim'")
  assert.deepEqual(included(selected), ['setEdgeAnimation'])
  const { build } = createRequire(join(root, 'package.json'))('esbuild')
  const outdir = join(scratch, 'swimlane-entry')
  await build({ stdin: { contents: "export { createEditor, swimlane } from '@visimer/dom/slim'", resolveDir: scratch }, bundle: true, format: 'esm', outdir, outExtension: { '.js': '.mjs' }, external: peers, logLevel: 'error' })
  const slimModule = await import(pathToFileURL(join(outdir, 'stdin.mjs')).href)
  const allDir = join(scratch, 'swimlane-all')
  await build({ stdin: { contents: "export { createEditor } from '@visimer/dom/all'", resolveDir: scratch }, bundle: true, format: 'esm', outdir: allDir, outExtension: { '.js': '.mjs' }, external: peers, logLevel: 'error' })
  const eager = await import(pathToFileURL(join(allDir, 'stdin.mjs')).href)
  const code = 'swimlane-beta LR\n  subgraph team [Team]\n    a[Work]\n  end'
  for (const editor of [(await import(lazy)).createEditor({ code }), slimModule.createEditor({ code, diagrams: [slimModule.swimlane] }), eager.createEditor({ code })]) {
    assert.equal(await editor.prepare(), true)
    assert.ok(editor.dispatch({ type: 'swimlane.addStep', lane: 'team' }))
    assert.match(editor.code, /step1\[New step\]/)
    assert.equal(editor.undo(), true)
    assert.equal(editor.code, code)
  }
})

test('packed Agentflow editor inserts a task through each entry point', async t => {
  const lazy = await splitBundle('agentflow-lazy', "export { createEditor } from '@visimer/dom'", t)
  const selectedCode = "export { createEditor, agentflow } from '@visimer/dom/slim'"
  const selected = await bundlers.esbuild(selectedCode)
  assert.ok(!selected.includes('seq.reverseMessage') && !selected.includes('Add JSON property'))
  const { build } = createRequire(join(root, 'package.json'))('esbuild')
  const selectedDir = join(scratch, 'agentflow-entry')
  await build({ stdin: { contents: selectedCode, resolveDir: scratch }, bundle: true, format: 'esm', outdir: selectedDir, outExtension: { '.js': '.mjs' }, external: peers, logLevel: 'error' })
  const slimModule = await import(pathToFileURL(join(selectedDir, 'stdin.mjs')).href)
  const allDir = join(scratch, 'agentflow-all')
  await build({ stdin: { contents: "export { createEditor } from '@visimer/dom/all'", resolveDir: scratch }, bundle: true, format: 'esm', outdir: allDir, outExtension: { '.js': '.mjs' }, external: peers, logLevel: 'error' })
  const eager = await import(pathToFileURL(join(allDir, 'stdin.mjs')).href)
  const code = 'agentflow-beta\n  flow a["Flow"]\n    task["Work"]@{ shape: task }\n  end'
  for (const editor of [(await import(lazy)).createEditor({ code }), slimModule.createEditor({ code, diagrams: [slimModule.agentflow] }), eager.createEditor({ code })]) {
    assert.equal(await editor.prepare(), true)
    assert.ok(editor.dispatch({ type: 'agentflow.addTask', flow: 'a' }))
    assert.match(editor.code, /step1\[New task\]@\{ shape: task \}/)
    assert.equal(editor.undo(), true)
    assert.equal(editor.code, code)
  }
})

test('React canvas and Tiptap defer the same diagram editors', async t => {
  await splitBundle('react', "export { MermaidWysiwyg } from '@visimer/react/canvas'", t)
  await splitBundle('tiptap', "export { Mermaid } from '@visimer/tiptap'", t)
})

test('the packed slim canvas accepts its published option types', () => {
  const entry = join(scratch, 'slim.ts')
  writeFileSync(entry, `import { createEditor, flowchart, MermaidCanvasView, type ViewOptions, type RendererViewOptions } from '@visimer/dom/slim'
const editor = createEditor({ diagrams: [flowchart] })
declare const container: HTMLElement
declare const mermaid: ViewOptions['mermaid']
declare const renderer: RendererViewOptions['renderer']
const options: ViewOptions = { editor, container, mermaid }
const adapter: RendererViewOptions = { editor, container, renderer }
new MermaidCanvasView(options)
new MermaidCanvasView(adapter)`)
  execFileSync(process.execPath, [
    join(root, 'node_modules/@typescript/native/bin/tsc'), '--strict', '--noEmit', '--module', 'esnext',
    '--moduleResolution', 'bundler', '--target', 'es2022', entry,
  ], { cwd: scratch, stdio: 'inherit' })
})

test('the original React components include all editors without lazy imports', async () => {
  const { build } = createRequire(join(root, 'package.json'))('esbuild')
  for (const component of ['MermaidWysiwyg', 'MermaidCanvas']) {
    const { outputFiles } = await build({
      stdin: { contents: `export { ${component} } from '@visimer/react'`, resolveDir: scratch },
      bundle: true, minify: true, format: 'esm', splitting: true, write: false,
      outdir: join(scratch, 'eager-react'), logLevel: 'error', external: peers,
    })
    assert.equal(outputFiles.length, 1, component)
    assert.deepEqual(included(outputFiles[0].text), features)
  }
})

for (const [bundler, bundle] of Object.entries(bundlers)) {
  test(`${bundler} ships only selected diagram editors in slim, and all without lazy imports in all`, async t => {
    const selected = await bundle(slim)
    const complete = await bundle(eager)
    assert.deepEqual(included(selected), ['setEdgeAnimation'])
    assert.deepEqual(included(complete), features)
    assert.ok(selected.includes('mw-inplace-editor'))
    assert.doesNotMatch(complete, /\bimport\s*\(/)
    assert.doesNotMatch(selected, /\bimport\s*\(/)
    for (const [name, code] of [['Flowchart', selected], ['All', complete]]) {
      t.diagnostic(`${name}, ${bundler}: ${(gzipSync(code).length / 1024).toFixed(1)} KiB gzipped`)
    }
  })
  for (const [name, { code, pele }] of Object.entries(entries)) {
    test(`${name}, bundled with ${bundler}, ${pele ? 'has' : 'leaves out'} the code that matches Pele drawings`, async t => {
      const output = await bundle(code)
      assert.ok(output.includes('mw-inplace-editor'), 'the canvas itself is missing from the bundle')
      t.diagnostic(`${name}, ${bundler}: ${(output.length / 1024).toFixed(1)} KB, ${(gzipSync(output).length / 1024).toFixed(1)} KB gzipped`)
      const found = peleClasses(output)
      assert.ok(matched.length > 0, `${PELE_MATCHING} matches no class of its own`)
      assert.deepEqual(matched.filter(name => found.has(name)), pele ? matched : [])
    })
  }
}
