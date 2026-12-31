import mermaid from './mermaid'

export type CopyKind = 'unicode' | 'ascii' | 'source' | 'link'

const nonAscii = new Error('Non-ASCII drawing')
const renderError = new Error('No text drawing')

async function draw(code: string, charset: 'unicode' | 'ascii', signal: AbortSignal, settled?: Promise<boolean>) {
  if (settled && !await settled) throw renderError
  signal.throwIfAborted()
  let text: string
  try {
    const result = await mermaid.render('visimer-text', code, { format: 'ascii', ascii: { charset } })
    text = result.text
  } catch {
    throw renderError
  }
  signal.throwIfAborted()
  if (!text.trim() || /[\x00-\x09\x0b-\x1f\x7f-\x9f]/.test(text)) throw renderError
  if (charset === 'ascii' && /[^\x00-\x7f]/.test(text)) throw nonAscii
  return text
}

export async function copyPlayground(
  value: string,
  kind: CopyKind,
  signal: AbortSignal,
  clipboard: (Pick<Clipboard, 'writeText'> & Partial<Pick<Clipboard, 'write'>>) | undefined,
  settled?: Promise<boolean>,
) {
  if (!clipboard) return 'clipboard-error'
  try {
    if (kind === 'source' || kind === 'link') {
      await clipboard.writeText(value)
    } else if (clipboard.write && typeof ClipboardItem !== 'undefined') {
      const data = draw(value, kind, signal, settled).then(text => new Blob([text], { type: 'text/plain' }))
      const write = clipboard.write.bind(clipboard)
      const submit = async () => write([new ClipboardItem({ 'text/plain': data })])
      await Promise.all([data, submit()])
    } else {
      const text = await draw(value, kind, signal, settled)
      signal.throwIfAborted()
      await clipboard.writeText(text)
    }
    return 'copied'
  } catch (error) {
    if (error === nonAscii) return 'non-ascii'
    if (error === renderError) return 'render-error'
    return 'clipboard-error'
  }
}
