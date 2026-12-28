import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'

const root = resolve(import.meta.dirname, '../..')
const domSource = join(root, 'packages/dom/src')
const PELE_MATCHING = 'correlate.pele.ts'
const peleClasses = text => new Set(text.match(/\bpele-[a-z0-9-]*[a-z0-9]/g))
const shared = peleClasses(readdirSync(domSource).filter(file => file !== PELE_MATCHING).map(file => readFileSync(join(domSource, file), 'utf8')).join('\n'))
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

for (const [bundler, bundle] of Object.entries(bundlers)) {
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
