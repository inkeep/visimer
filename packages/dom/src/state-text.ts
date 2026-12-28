import type { StState } from '@visimer/core'

const attribute = 'data-mw-desc-line'

function splitText(text: Element, counts: number[]) {
  const lines: Element[][] = []
  for (const run of text.children) {
    if (run.hasAttribute('x')) lines.push([])
    lines.at(-1)?.push(run)
  }
  if (lines.length !== counts.reduce((sum, count) => sum + count, 0)) return []
  const parts = [text]
  let at = counts[0]
  for (const count of counts.slice(1)) {
    const part = moveLines(text, lines.slice(at, at + count).flat())
    parts.at(-1)?.after(part)
    parts.push(part)
    at += count
  }
  return parts
}

export function moveLines(text: Element, lines: Element[]) {
  const part = document.importNode(text, false)
  part.removeAttribute('id')
  part.append(...lines)
  return part
}

function splitHtml(label: Element, counts: number[]) {
  const existing = [...label.querySelectorAll(`:scope > [${attribute}]`)]
  if (existing.length === counts.length) return existing
  const lines: Node[][] = [[]]
  for (const node of label.childNodes) {
    if (node instanceof HTMLBRElement) lines.push([])
    lines.at(-1)?.push(node)
  }
  if (lines.length !== counts.reduce((sum, count) => sum + count, 0)) return []
  let at = 0
  return counts.map(count => {
    const nodes = lines.slice(at, at += count).flat()
    const first = nodes[0] instanceof HTMLBRElement ? 1 : 0
    const part = document.createElement('span')
    label.insertBefore(part, nodes[first])
    part.append(...nodes.slice(first))
    return part
  })
}

export function markDescriptions(group: Element, state: StState) {
  const details = state.descriptions.slice(1)
  if (!details.length || state.isComposite) return
  const [, ...drawn] = [...group.querySelectorAll('text, foreignObject p, .html-label')]
  const counts = details.map(detail => detail.text.split('\n').length)
  const rows = drawn.length === details.length ? drawn : drawn.length !== 1 ? []
    : drawn[0].matches('text') ? splitText(drawn[0], counts) : splitHtml(drawn[0], counts)
  rows.forEach((row, i) => row.setAttribute(attribute, String(details[i].lineIndex)))
}
