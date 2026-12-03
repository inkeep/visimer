import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, posix, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { heroBootHtml } from './src/hero-copy'
import { editorThemeCss } from './src/editor-theme'

const BOOT_MARKER = '<!--hero-boot-->'

/**
 * Inlines the first-paint hero into index.html so the served document already
 * contains a headline. Generating it from the same module the app renders from
 * is the point: a hand-maintained copy in index.html drifts from the hero it is
 * standing in for, and the drift only shows up in the first second of a cold
 * load, which is exactly where nobody looks.
 */
function heroBoot(): Plugin {
  return {
    name: 'visimer-hero-boot',
    transformIndexHtml(html) {
      if (!html.includes(BOOT_MARKER)) {
        throw new Error(`index.html is missing the ${BOOT_MARKER} placeholder`)
      }
      // Replacer function, not a string: a string replacement would give `$&`,
      // `$'` and friends their special meaning, so the day a hero string gains a
      // `$` the served document would be silently corrupted — and only in the
      // pre-React copy, which is the one nobody looks at in normal dev.
      return {
        html: html.replace(BOOT_MARKER, () => heroBootHtml()),
        tags: [{ tag: 'style', children: editorThemeCss(), injectTo: 'head' }],
      }
    },
  }
}

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url))

const GITHUB_BLOB = 'https://github.com/inkeep/visimer/blob/main/'
const GITHUB_RAW = 'https://raw.githubusercontent.com/inkeep/visimer/main/'

function absolutizeLinks(markdown: string, readmePath: string): string {
  const dir = posix.dirname(readmePath)
  return markdown.replace(/\]\((\.{1,2}\/[^)\s]+|#[^)\s]+)\)/g, (_, target: string, offset: number) => {
    if (target.startsWith('#')) return `](${GITHUB_BLOB}${readmePath}${target})`
    const labelStart = markdown.lastIndexOf('[', offset)
    const isImage = markdown[offset - 1] !== ')' && markdown[labelStart - 1] === '!'
    const path = posix.normalize(posix.join(dir, target))
    return `](${isImage ? GITHUB_RAW : GITHUB_BLOB}${path})`
  })
}

function llmsFullText(): string {
  const packagesDir = join(REPO_ROOT, 'packages')
  const packageReadmes = readdirSync(packagesDir)
    .sort()
    .map((name) => join(packagesDir, name, 'README.md'))
    .filter((path) => existsSync(path))
  return [join(REPO_ROOT, 'README.md'), ...packageReadmes]
    .map((path) => {
      const readmePath = relative(REPO_ROOT, path).split(sep).join(posix.sep)
      const body = absolutizeLinks(readFileSync(path, 'utf8').trim(), readmePath)
      return `<!-- ${readmePath} -->\n\n${body}\n`
    })
    .join('\n---\n\n')
}

function llmsFull(): Plugin {
  return {
    name: 'visimer-llms-full',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'llms-full.txt', source: llmsFullText() })
    },
  }
}

export default defineConfig({
  plugins: [react(), heroBoot(), llmsFull()],
  optimizeDeps: {
    exclude: ['@visimer/core', '@visimer/dom', '@visimer/react', '@visimer/codemirror'],
    include: ['mermaid', 'react', 'react-dom', '@codemirror/state', '@codemirror/view', '@codemirror/commands', '@codemirror/language', '@lezer/highlight'],
  },
  server: {
    port: 5174,
    strictPort: true,
  },
})
