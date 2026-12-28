import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'

const local = process.env.MERMAID_PATH
const alias = []
if (local) {
  const manifest = resolve(local, 'package.json')
  const require = createRequire(manifest)
  const { name, version } = require(manifest)
  if (name !== 'mermaid' || version !== '13.0.0') {
    throw new Error('Set MERMAID_PATH to the package directory for mermaid@13.0.0')
  }
  alias.push({ find: /^mermaid13$/, replacement: require.resolve('mermaid') })
}

export default defineConfig({ resolve: { alias } })
