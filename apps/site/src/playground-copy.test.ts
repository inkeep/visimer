import { describe, expect, it } from 'vitest'
import { copyPlayground } from './playground-copy'

const flowchart = 'flowchart LR\n A[Draft] --> B[Review]'

describe('playground clipboard', () => {
  it('copies the drawing or its exact source, not SVG', async () => {
    const writes: string[] = []
    const clipboard = { async writeText(text: string) { writes.push(text) } }
    const request = new AbortController()
    await copyPlayground(flowchart, 'unicode', request.signal, clipboard)
    await copyPlayground(flowchart, 'ascii', request.signal, clipboard)
    await copyPlayground(flowchart, 'source', request.signal, clipboard)
    expect(writes).toEqual([
      '┌───────┐      ┌────────┐\n│ Draft ├─────►│ Review │\n└───────┘      └────────┘',
      '+-------+      +--------+\n| Draft +----->| Review |\n+-------+      +--------+',
      flowchart,
    ])
  })

  it('does not overwrite the clipboard after a change or failed render', async () => {
    let contents = 'previous'
    const clipboard = { async writeText(text: string) { contents = text } }
    const request = new AbortController()
    const pending = copyPlayground(flowchart, 'unicode', request.signal, clipboard)
    request.abort()
    await pending
    const { signal } = new AbortController()
    expect(await copyPlayground('flowchart LR\n A[', 'unicode', signal, clipboard)).toBe('render-error')
    expect(await copyPlayground('flowchart LR', 'unicode', signal, clipboard)).toBe('render-error')
    expect(contents).toBe('previous')
  })

  it('preserves Café in normal text and refuses a lossy ASCII copy', async () => {
    const code = 'flowchart LR\n  A[Draft] --> B[Café]'
    const writes: string[] = []
    const clipboard = { async writeText(text: string) { writes.push(text) } }
    const { signal } = new AbortController()
    expect(await copyPlayground(code, 'unicode', signal, clipboard)).toBe('copied')
    expect(await copyPlayground(code, 'ascii', signal, clipboard)).toBe('non-ascii')
    expect(writes).toEqual([expect.stringContaining('Café')])
  })

  it('reports a missing clipboard instead of success', async () => {
    expect(await copyPlayground(flowchart, 'unicode', new AbortController().signal, undefined)).toBe('clipboard-error')
  })

  it('refuses control characters decoded from a shared label in either drawing', async () => {
    const writes: string[] = []
    const clipboard = { async writeText(text: string) { writes.push(text) } }
    const code = 'flowchart LR\n A["a#27;b"]'
    const { signal } = new AbortController()
    await copyPlayground(code, 'unicode', signal, clipboard)
    await copyPlayground(code, 'ascii', signal, clipboard)
    expect(writes).toEqual([])
  })

  it('does not copy an unconfirmed canvas edit', async () => {
    const writes: string[] = []
    const clipboard = { async writeText(text: string) { writes.push(text) } }
    const { signal } = new AbortController()
    await copyPlayground(flowchart, 'unicode', signal, clipboard, Promise.resolve(false))
    expect(writes).toEqual([])
  })
})
