import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { text } from 'node:stream/consumers'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'

const example = new URL('./render.mjs', import.meta.url)
const execArgv = ['--import', new URL('./no-document.mjs', import.meta.url).href]
const source = 'flowchart LR\n  A[Draft] --> B[Publish]'

function run(format, code = source) {
  return execFileSync(process.execPath, [...execArgv, fileURLToPath(example), format, code], {
    encoding: 'utf8',
    stdio: 'pipe',
    timeout: 15000,
  })
}

test('Node renders the edited source as SVG, Unicode and strict ASCII', () => {
  const svg = run('svg')
  const unicode = run('unicode')
  const ascii = run('ascii')
  for (const output of [svg, unicode, ascii]) {
    assert.match(output, /Review/)
    assert.match(output, /Publish/)
    assert.doesNotMatch(output, /Draft/)
  }
  assert.match(svg, /^<svg\b.*<\/svg>\s*$/s)
  assert.match(unicode, /[┌─│]/)
  assert.match(ascii, /-->/)
  assert.doesNotMatch(ascii, /[^\x00-\x7f]/)
})

test('strict ASCII rejects non-ASCII labels instead of changing them', () => {
  const code = 'flowchart LR\n  A --> B[Café]'
  assert.match(run('unicode', code), /Café/)
  assert.throws(() => run('ascii', code), { status: 1, stdout: '', stderr: /Use unicode/ })
})

test('a missing edit target fails instead of printing the unedited diagram', () => {
  assert.throws(() => run('svg', 'flowchart LR; X --> Y'), {
    status: 1,
    stdout: '',
    stderr: /Could not rename node A/,
  })
})

test('invalid Mermaid fails without a drawing', () => {
  assert.throws(() => run('svg', 'flowchart LR\n  A[Draft] --> B['), {
    status: 1,
    stdout: '',
    stderr: /Unclosed node label/,
  })
})

test('a worker renders the same edit and exits on its own', async (t) => {
  const worker = new Worker(example, { execArgv, argv: ['unicode', source], stdout: true })
  t.after(() => worker.terminate())
  const exit = once(worker, 'exit', { signal: AbortSignal.timeout(15000) })
  const [[status], output] = await Promise.all([exit, text(worker.stdout)])
  assert.equal(status, 0)
  assert.equal(output, run('unicode'))
})
