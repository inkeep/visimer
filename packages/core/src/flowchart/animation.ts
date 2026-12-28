import type { FlowMetadata } from './graph'
import type { EdgeAnimation } from './ops'
import { metadataFields } from '../metadata'
import { withoutSemicolon } from '../text'

export function animationFields(raw: string) {
  return metadataFields(raw).map((field) => ({
    ...field,
    key: field.key === 'animate' || field.key === 'animation' ? field.key : undefined,
  }))
}

export function nativeAnimation(metadata: FlowMetadata[]): EdgeAnimation {
  let animate = false
  let speed: EdgeAnimation = 'none'
  for (const { attrsRaw } of metadata) {
    for (const field of animationFields(attrsRaw)) {
      if (field.key === 'animate') animate = field.value === 'true'
      if (field.key === 'animation' && (field.value === 'slow' || field.value === 'fast')) speed = field.value
    }
  }
  return speed === 'none' && animate ? 'fast' : speed
}

export function legacyAnimation(text: string) {
  const match = /^\s*linkStyle\s+(\d+)\s+(\S[\s\S]*)$/.exec(text)
  if (!match) return null
  const style = withoutSemicolon(match[2])
  const props = style.split(/(?<!\\),/)
  if (!props.some((p) => /^\s*animation-name\s*:\s*vsmr-flow\s*$/.test(p))) return null
  const duration = /animation-duration\s*:\s*([\d.]+)s/.exec(style)
  const keep = props.filter((p) => !/^\s*(?:animation-(?:name|duration|timing-function|iteration-count)|stroke-dasharray)\s*:/.test(p))
  const speed: EdgeAnimation = duration && Number(duration[1]) <= 1 ? 'fast' : 'slow'
  return {
    order: Number(match[1]),
    speed,
    cleaned: keep.length ? text.replace(style, () => keep.join(',')) : '',
  }
}
