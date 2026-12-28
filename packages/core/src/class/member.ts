import { labelDisplayText, memberField } from '../flowchart/label'
import { genericDisplay, genericSource } from '../generic'
import type { ClMember } from './graph'

type Classifier = '*' | '$'

interface Signature {
  visibility: string
  name: string
  parameters: string | null
  returns: string
  classifier: Classifier | null
  afterCall: boolean
}

function classifier(char: string): Classifier | null {
  return char === '*' || char === '$' ? char : null
}

function signature(text: string): Signature {
  const visibility = !/^#\w+;/.test(text) && /^[+#~-][ \t]*(?!$)/.exec(text)?.[0] || ''
  const body = text.slice(visibility.length)
  const call = /^([^()]*[^\s()])\(([^()]*)\)([*$]?)(\s+(?:\S.*)?|:.*|)$/.exec(body)
  const marker = classifier(call?.[3] ?? '')
  const tail = call ? call[4].trim().replace(/^:\s*/, '') : body
  const suffix = !marker && !tail.endsWith('**') ? classifier(tail.slice(-1)) : null
  const value = suffix ? tail.slice(0, -1).trimEnd() : tail
  return {
    visibility,
    name: call ? call[1] : value,
    parameters: call ? call[2].trim() : null,
    returns: call ? value : '',
    classifier: marker ?? suffix,
    afterCall: marker !== null,
  }
}

function display(parts: Signature, encoded: boolean) {
  const show = (field: string) => {
    const text = genericDisplay(field, encoded)
    return encoded ? labelDisplayText(text) : text
  }
  const head = parts.visibility + show(parts.name)
  if (parts.parameters === null) return head
  return head + '(' + show(parts.parameters) + ')' + (parts.returns ? ' : ' + show(parts.returns) : '')
}

export function classMemberDisplayText(text: string) {
  return display(signature(text), false)
}

export function readMember(source: string): Pick<ClMember, 'kind' | 'classifier' | 'displayText'> {
  const parts = signature(source)
  return {
    kind: source.trim().indexOf(')') > 0 ? 'method' : 'attribute',
    classifier: parts.classifier,
    displayText: display(parts, true),
  }
}

export function matchesMember(member: ClMember | undefined, input: string) {
  if (!member) return false
  const parts = signature(input)
  return (parts.parameters === null ? 'attribute' : 'method') === member.kind &&
    (!parts.classifier || parts.classifier === member.classifier) && display(parts, false) === member.displayText
}

export function memberSource(input: string, original = '') {
  if (!input || input !== input.trim() || /[\r\n]/.test(input)) return null
  const next = signature(input)
  const previous = signature(original)
  const sameKind = (previous.parameters === null) === (next.parameters === null)
  const mark = next.classifier ?? (sameKind ? previous.classifier : null) ?? ''
  const afterCall = next.classifier ? next.afterCall : previous.afterCall
  const name = next.visibility + memberField(genericSource(next.name), previous.name)
  if (next.parameters === null) return name + mark
  const args = memberField(genericSource(next.parameters), previous.parameters ?? '')
  const returns = next.returns ? ' ' + memberField(genericSource(next.returns), previous.returns) : ''
  return name + '(' + args + ')' + (afterCall ? mark + returns : returns + mark)
}
