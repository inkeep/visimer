import { labelDisplayText, quotedLabel } from '../flowchart/label'
import { genericDisplay } from '../generic'
import type { TextEdit } from '../types'

export type ErAttributeCell = 'type' | 'name' | 'key' | 'comment'

const row = /^(\S+)([ \t]+)(`[^`\r\n]+`|[^\s"]+)(?:([ \t]+)((?:PK|FK|UK)(?:[ \t]*,[ \t]*(?:PK|FK|UK))*))?(?:([ \t]+)"([^"\r\n]*)")?$/
const token = /^(?!(?:PK|FK|UK)$)[\p{L}_][\p{L}\p{N}_-]*(?:~[^~\s]+~)?(?:\[\]|\(\d+\))?\??$/iu
const written = /^(?!(?:PK|FK|UK)$)(?:`[^`\r\n]+`|[^\s"`]+)$/iu
const generic = /^[^\s~"{}]+~[^\s"{}]+~[^\s~"{}]*$/
const italic = /^_.*_$/

function isType(text: string) {
  return written.test(text) || generic.test(text)
}

function replaces(value: string, original: string) {
  if (italic.test(value) && !italic.test(original)) return false
  return token.test(value) || [...value.replace(/[\p{L}\p{N}_-]/gu, '')].every(char => original.includes(char))
}

function matchRow(text: string) {
  const match = row.exec(text)
  return match && isType(match[1]) && written.test(match[3]) ? match : null
}

export function keyList(text: string) {
  return text.split(',').map(key => key.trim()).join(', ')
}

export function attributeCells(text: string): Record<ErAttributeCell, string> | null {
  const match = matchRow(text)
  if (!match) return null
  const [, type, , name, , keys = '', , comment = ''] = match
  return { type: genericDisplay(type), name, key: keyList(keys), comment: labelDisplayText(comment) }
}

export function editAttributeCell(text: string, offset: number, cell: ErAttributeCell, value: string): TextEdit | null {
  const match = matchRow(text)
  if (!match || /[\r\n]/.test(value)) return null
  const [, type, gap, name, keyGap = '', keys = '', commentGap = ''] = match
  const nameAt = type.length + gap.length
  const nameEnd = nameAt + name.length
  const keysEnd = nameEnd + keyGap.length + keys.length
  const edit = (start: number, end: number, replacement: string) =>
    ({ start: offset + start, end: offset + end, text: replacement })
  switch (cell) {
    case 'type': {
      const source = value.replace(/[<>]/g, '~')
      return isType(source) && replaces(source, type) && genericDisplay(source) === value ? edit(0, type.length, source) : null
    }
    case 'name':
      return written.test(value) && replaces(value, name) ? edit(nameAt, nameEnd, value) : null
    case 'key': {
      if (!value) return edit(nameEnd, keysEnd, '')
      const parts = value.split(',').map(s => s.trim())
      if (!parts.every(k => /^(PK|FK|UK)$/.test(k)) || new Set(parts).size !== parts.length) return null
      return edit(nameEnd + keyGap.length, keysEnd, (keyGap ? '' : ' ') + parts.join(', '))
    }
    case 'comment': {
      if (!value) return edit(keysEnd, text.length, '')
      const original = match[7] ?? ''
      const encoded = quotedLabel(original, value)
      return edit(keysEnd + commentGap.length, text.length, (commentGap ? '' : ' ') + '"' + encoded + '"')
    }
  }
}
