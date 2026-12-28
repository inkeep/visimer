import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const [checkout, out] = process.argv.slice(2)
if (!checkout || !out) throw Error('Usage: node tests/parity/extract.mjs <mermaid checkout> <out.json>')
const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const file = path.join(dir, name)
  return statSync(file).isDirectory() ? walk(file) : [file]
})
const seen = new Set()
const diagrams = []
const add = (id, source) => {
  const code = source.replace(/\r/g, '').replace(/\s+$/, '')
  if (!code.trim() || seen.has(code)) return
  seen.add(code)
  diagrams.push({ id, code })
}
const docs = path.join(checkout, 'packages/docs/syntax')
for (const name of readdirSync(docs).filter((file) => file.endsWith('.md')).sort()) {
  let index = 0
  for (const block of readFileSync(path.join(docs, name), 'utf8').matchAll(/```(?:mermaid|mermaid-example|mmd)[^\n]*\n([\s\S]*?)```/g)) {
    add(`docs/${name.replace(/\.md$/, '')}#${++index}`, block[1])
  }
}
for (const dir of ['dev-diagrams', 'e2e']) {
  const root = path.join(checkout, dir)
  for (const file of walk(root).filter((name) => name.endsWith('.mmd')).sort()) add(path.relative(checkout, file), readFileSync(file, 'utf8'))
}
writeFileSync(out, JSON.stringify(diagrams))
console.log(`${diagrams.length} diagrams from ${checkout}`)
