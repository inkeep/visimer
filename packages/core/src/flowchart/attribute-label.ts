import { metadataFields } from '../metadata'

export interface AttributeLabel {
  text: string | null
  start: number
  end: number
}

function decode(value: string, quote: string) {
  if (quote === "'") return value.replaceAll("''", "'")
  if (quote !== '"') return /^[[{|>&*!%@`]/.test(value) ? null : value
  try {
    const text: unknown = JSON.parse('"' + value.replaceAll('\t', '\\t') + '"')
    return typeof text === 'string' ? text : null
  } catch {
    return null
  }
}

export function attributeLabel(raw: string): AttributeLabel | null {
  const field = metadataFields(raw).filter(({ key }) => key === 'label').at(-1)
  if (!field) return null
  const text = decode(field.value, field.quote)
  if (text === '') return null
  const quotes = field.quote.length
  return { text, start: 2 + field.start - quotes, end: 2 + field.end + quotes }
}

export function printAttributeLabel(text: string, original: string) {
  const plain = /^[a-z][\w -]*$/i.test(text) && !/^(?:true|false|null|yes|no|on|off|y|n)$/i.test(text) && text.trim() === text
  if (plain && !/^["']/.test(original)) return text
  if (original.startsWith("'") && !/["{}\n]/.test(text)) return "'" + text.replaceAll("'", "''") + "'"
  return JSON.stringify(text)
}
