import type { Diagnostic, MermaidWysiwygEditor, ParseResult } from '@visimer/core'

const revisions = new WeakMap<Diagnostic, ParseResult>()
const publishing = new WeakMap<MermaidWysiwygEditor, Diagnostic[]>()

export function publishDiagnostics(editor: MermaidWysiwygEditor, owned: Set<Diagnostic>, diagnostics: Diagnostic[]) {
  const pending = publishing.get(editor)
  const entries = (pending ?? editor.diagnostics).filter(d =>
    !owned.has(d) && (!revisions.has(d) || revisions.get(d) === editor.result))
  owned.clear()
  for (const diagnostic of diagnostics) {
    const entry = { ...diagnostic, span: diagnostic.span && { ...diagnostic.span } }
    revisions.set(entry, editor.result)
    owned.add(entry)
    entries.push(entry)
  }
  publishing.set(editor, entries)
  if (pending) return
  try {
    let next: Diagnostic[] | undefined = entries
    while (next) {
      const batch: Diagnostic[] = next
      editor.isolateListeners(() => editor.setDiagnostics(batch))
      next = publishing.get(editor)
      if (next === batch) break
    }
  } finally {
    publishing.delete(editor)
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function location(text: string, range: unknown) {
  if (!record(range)) return { span: null }
  const { start, end } = range
  if (typeof start !== 'number' || typeof end !== 'number' || !Number.isInteger(start) ||
    !Number.isInteger(end) || start < 0 || start > end || end > text.length) return { span: null }
  const lines = text.slice(0, start).split(/\r\n?|\n/)
  return { span: { start, end }, line: lines.length, column: lines[lines.length - 1].length + 1 }
}

function details(text: string, items: unknown, severity: Diagnostic['severity']): Diagnostic[] {
  if (!Array.isArray(items)) return []
  return items.flatMap((item: unknown): Diagnostic[] => {
    if (!record(item) || typeof item.message !== 'string' || typeof item.code !== 'string') return []
    return [{
      source: 'mermaid', severity: item.severity === 'warning' ? 'warning' : severity,
      code: item.code, message: item.message, ...location(text, item.range),
    }]
  })
}

export function warnings(text: string, result: unknown): Diagnostic[] {
  return record(result) ? details(text, result.warnings, 'warning') : []
}

export function failure(text: string, source: Diagnostic['source'], err: unknown): Diagnostic[] {
  const message = record(err) && typeof err.message === 'string' ? err.message.split('\n')[0] : String(err)
  const fallback: Diagnostic = { source, severity: 'error', message, span: null }
  if (source !== 'mermaid' || !record(err)) return [fallback]
  const diagnostics = details(text, err.diagnostics, 'error')
  const errorCode = typeof err.code === 'string' ? err.code : undefined
  if (diagnostics[0]?.severity === 'error') {
    diagnostics[0].message = message
    if (errorCode) for (const diagnostic of diagnostics) diagnostic.errorCode = errorCode
    return diagnostics
  }
  if (errorCode) fallback.errorCode = errorCode
  if (typeof err.offset === 'number' && typeof err.length === 'number' && (err.offset || err.length)) {
    return [{ ...fallback, ...location(text, { start: err.offset, end: err.offset + err.length }) }]
  }
  return [fallback]
}

export function validationFailure(text: string, source: Diagnostic['source'], error: { message: string } & Partial<Diagnostic>): Diagnostic {
  const diagnostic: Diagnostic = { message: error.message, source, severity: 'error', span: null }
  if (error.severity !== 'error' || error.source !== source) return diagnostic
  if (typeof error.code === 'string') diagnostic.code = error.code
  if (typeof error.errorCode === 'string') diagnostic.errorCode = error.errorCode
  return { ...diagnostic, ...location(text, error.span) }
}

export function withWarnings(rendered: Diagnostic[], parsed: Diagnostic[]): Diagnostic[] {
  const extra = parsed.filter(d => !rendered.some(w =>
    w.code === d.code && w.message === d.message && w.span?.start === d.span?.start && w.span?.end === d.span?.end))
  return [...rendered, ...extra]
}
