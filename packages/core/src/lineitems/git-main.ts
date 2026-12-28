import { metadataFields, yamlScalar } from '../metadata'
import type { LineInfo, TextEdit } from '../types'
import type { LiOpContext } from './index'

type Setting = {
  name?: string
  write: (token: string) => TextEdit
}

const branchKey = 'mainBranchName'

function scalar(raw: string, start: number): Setting {
  const name = raw.startsWith('"')
    ? raw.slice(1, -1).replace(/\\(["\\]|u0027)/g, (_, ch) => ch === 'u0027' ? "'" : ch)
    : raw.startsWith("'") ? raw.slice(1, -1).replaceAll("''", "'") : raw
  return { name, write: text => ({ start, end: start + raw.length, text }) }
}

function add(start: number, print: (token: string) => string): Setting {
  return { write: token => ({ start, end: start, text: print(token) }) }
}

function inline(raw: string, start: number, keys: string[]): Setting | null {
  if (!raw.startsWith('{') || !raw.endsWith('}')) return null
  const [key, ...rest] = keys
  const fields = metadataFields('@' + raw, true).filter(field => field.key === key)
  if (fields.length > 1) return null
  const field = fields[0]
  if (!field) {
    return add(start + 1, token => {
      const value = rest.length ? '{"mainBranchName": ' + token + '}' : token
      return '"' + key + '": ' + value + (raw.slice(1, -1).trim() ? ', ' : '')
    })
  }
  const at = start + 1 + field.start - field.quote.length
  if (rest.length) return inline(field.part.slice(field.start - field.offset).trimEnd(), at, rest)
  return scalar(field.quote + field.value + field.quote, at)
}

function block(parent: LineInfo, children: LineInfo[], keys: string[], newline: string): Setting | null {
  const [key, ...rest] = keys
  const indent = children[0]?.indent ?? (key === 'config' ? '' : parent.indent + '  ')
  const entries = children.filter(line => line.indent === indent &&
    line.text.trimStart().match(/^["']?(\w+)["']?\s*:/)?.[1] === key)
  if (entries.length > 1) return null
  const line = entries[0]
  if (!line) {
    const at = parent.end - (parent.text.endsWith('\r') ? 1 : 0)
    return add(at, token => newline + keys.map((part, depth) => indent + '  '.repeat(depth) + part + ':').join(newline) + ' ' + token)
  }
  const prefix = /^\s*["']?\w+["']?\s*:\s*/.exec(line.text)
  if (!prefix) return null
  const at = line.start + prefix[0].length
  const raw = line.text.slice(prefix[0].length).trimEnd()
  if (!rest.length) {
    const token = yamlScalar(raw)
    return token ? scalar(token, at) : null
  }
  if (raw && !raw.startsWith('#')) return inline(raw.replace(/}\s+#.*$/, '}'), at, rest)
  const nested = children.slice(children.indexOf(line) + 1)
  const end = nested.findIndex(child => child.indent.length <= line.indent.length)
  return block(line, end === -1 ? nested : nested.slice(0, end), rest, newline)
}

export function mainBranch(ctx: LiOpContext): Setting | null {
  const { lines, code } = ctx
  const newline = code.includes('\r\n') ? '\r\n' : '\n'
  const front = lines.filter(line => line.kind === 'frontmatter')
  const settings: Setting[] = []
  if (front.length) {
    const fields = front.slice(1, -1).filter(l => l.text.trim() && !l.text.trimStart().startsWith('#'))
    const setting = block(front[0], fields, ['config', 'gitGraph', branchKey], newline)
    if (!setting) return null
    settings.push(setting)
  }
  for (const line of lines) {
    if (line.kind !== 'directive') continue
    const open = /^\s*%%\{\s*init(?:ialize)?\s*:\s*/.exec(line.text)
    if (!open) continue
    const at = line.start + open[0].length
    const start = at + (code.slice(at).match(/^\s*/)?.[0].length ?? 0)
    const end = code.indexOf('}%%', start)
    if (end < 0) return null
    const setting = inline(code.slice(start, end).trimEnd(), start, ['gitGraph', branchKey])
    if (!setting) return null
    settings.push({ name: setting.name, write: token => setting.write(token.replaceAll("'", '\\u0027')) })
  }
  const explicit = settings.filter(setting => setting.name !== undefined)
  if (explicit.length > 1) return null
  if (explicit.length) return explicit[0]
  if (lines.some(l => (l.kind === 'frontmatter' || l.kind === 'directive') && /mainBranchName["']?\s*:/.test(l.text))) return null
  return settings[0] ?? add(0, token =>
    ['---', 'config:', '  gitGraph:', '    mainBranchName: ' + token, '---', ''].join(newline))
}
