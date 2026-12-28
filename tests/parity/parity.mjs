import { build } from 'esbuild'
import { chromium } from '@playwright/test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const here = import.meta.dirname
const root = path.resolve(here, '../..')
const { values } = parseArgs({
  options: {
    corpus: { type: 'string', multiple: true },
    mermaid: { type: 'string' },
    known: { type: 'string' },
    'write-known': { type: 'boolean' },
    report: { type: 'string' },
  },
})
const mermaidDir = path.resolve(values.mermaid ?? process.env.MERMAID_PATH ?? path.join(root, 'node_modules/mermaid13'))
const corpora = values.corpus ?? [path.join(here, 'cases.json')]
const knownFile = values.known ?? path.join(here, 'known.json')
const diagrams = corpora.flatMap((file) => JSON.parse(readFileSync(file, 'utf8')))
const manifest = JSON.parse(readFileSync(path.join(mermaidDir, 'package.json'), 'utf8'))
const entry = path.join(mermaidDir, manifest.exports?.['.']?.import ?? manifest.exports?.['.']?.default ?? manifest.module ?? manifest.main)

const work = mkdtempSync(path.join(tmpdir(), 'visimer-parity-'))
try {
  const loader = { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' }
  await build({
    entryPoints: [path.join(here, 'core-facts.js')],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: path.join(work, 'core.mjs'),
    alias: { '@visimer/core': path.join(root, 'packages/core/src/index.ts') },
    logLevel: 'error',
  })
  await build({
    entryPoints: [path.join(here, 'mermaid-facts.js')],
    bundle: true,
    splitting: true,
    format: 'esm',
    outdir: path.join(work, 'page'),
    alias: { mermaid: entry },
    loader,
    logLevel: 'error',
  })
  const { coreFacts } = await import(pathToFileURL(path.join(work, 'core.mjs')).href)
  const { version } = manifest

  const browser = await chromium.launch()
  const page = await browser.newPage()
  await page.route('http://parity.test/**', (route) => {
    const name = new URL(route.request().url()).pathname
    if (name === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><script type="module" src="/mermaid-facts.js"></script>' })
    return route.fulfill({ path: path.join(work, 'page', name), contentType: 'text/javascript' })
  })
  await page.goto('http://parity.test/')
  await page.waitForFunction(() => typeof window.mermaidFacts === 'function')
  if (!(await page.evaluate(() => window.mermaidPrepares))) throw Error(`Mermaid ${version} has no prepare(); the parity check needs Mermaid 13 or later`)

  const mismatches = []
  const counts = {}
  for (const { id, code } of diagrams) {
    const theirs = await page.evaluate((source) => window.mermaidFacts(source), code)
    if (!theirs.facts) {
      mismatches.push({ id, kind: theirs.kind, category: 'not compared', ours: [], theirs: [theirs.error ?? `no facts read for ${theirs.kind}`] })
      continue
    }
    let ours
    try {
      ours = coreFacts(code)
    } catch (error) {
      mismatches.push({ id, kind: theirs.kind, category: 'parse', ours: [String(error.message)], theirs: [] })
      continue
    }
    counts[theirs.kind] = counts[theirs.kind] ?? { diagrams: 0, mismatched: 0 }
    counts[theirs.kind].diagrams++
    let mismatched = false
    for (const category of new Set([...Object.keys(theirs.facts), ...Object.keys(ours ?? {})])) {
      const list = theirs.facts[category] ?? []
      const mine = ours?.[category] ?? []
      const left = new Map()
      for (const fact of list) left.set(fact, (left.get(fact) ?? 0) + 1)
      for (const fact of mine) left.set(fact, (left.get(fact) ?? 0) - 1)
      const theirsOnly = [...left].filter(([, n]) => n > 0).map(([fact]) => fact)
      const oursOnly = [...left].filter(([, n]) => n < 0).map(([fact]) => fact)
      if (!theirsOnly.length && !oursOnly.length) continue
      mismatched = true
      mismatches.push({ id, kind: theirs.kind, category, ours: oursOnly, theirs: theirsOnly })
    }
    if (mismatched) counts[theirs.kind].mismatched++
  }
  await browser.close()

  const key = (m) => `${m.id} | ${m.category} | ours ${JSON.stringify(m.ours)} | Mermaid ${JSON.stringify(m.theirs)}`
  const lines = mismatches.map(key)
  if (values.report) writeFileSync(values.report, lines.join('\n') + '\n')
  if (values['write-known']) {
    writeFileSync(knownFile, JSON.stringify({ mermaid: version, mismatches: lines }, null, 2) + '\n')
    console.log(`Recorded ${lines.length} mismatches for Mermaid ${version} in ${path.relative(process.cwd(), knownFile)}`)
  }
  const known = new Set(values['write-known'] || !existsSync(knownFile) ? (values['write-known'] ? lines : []) : JSON.parse(readFileSync(knownFile, 'utf8')).mismatches)
  const fresh = lines.filter((line) => !known.has(line))
  const gone = [...known].filter((line) => !lines.includes(line))
  const compared = Object.values(counts).reduce((sum, c) => sum + c.diagrams, 0)
  console.log(`Mermaid ${version}: compared ${compared} of ${diagrams.length} diagrams`)
  for (const [kind, c] of Object.entries(counts).sort()) console.log(`  ${kind}: ${c.mismatched} of ${c.diagrams} differ`)
  for (const line of fresh) console.log('NEW  ' + line)
  for (const line of gone) console.log('GONE ' + line)
  process.exitCode = fresh.length ? 1 : 0
} finally {
  rmSync(work, { recursive: true, force: true })
}
