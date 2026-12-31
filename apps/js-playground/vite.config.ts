import { defineConfig } from 'vite'

export default defineConfig({
  optimizeDeps: {
    // workspace TS sources are transformed directly, never pre-bundled
    exclude: ['@visimer/core', '@visimer/dom', '@visimer/codemirror'],
    include: ['mermaid', '@codemirror/state', '@codemirror/view', '@codemirror/commands', '@codemirror/language', '@lezer/highlight'],
  },
  server: {
    port: 5174,
    strictPort: true,
  },
})
