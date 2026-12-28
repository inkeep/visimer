export interface CaretPoint {
  line: number
  column: number
}

export interface CaretSelection {
  anchor: CaretPoint
  focus: CaretPoint
}

function isBreak(node: Node): node is HTMLBRElement {
  return node instanceof HTMLElement && node.localName === 'br'
}

export function caretPoint(root: Node, node: Node, offset: number): CaretPoint {
  const range = document.createRange()
  range.selectNodeContents(root)
  range.setEnd(node, offset)
  const point = { line: 0, column: 0 }
  const walker = document.createTreeWalker(range.cloneContents(), NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    if (isBreak(current)) {
      point.line++
      point.column = 0
    } else if (current instanceof Text) point.column += current.length
  }
  return point
}

function lastNode(root: Node) {
  let node: Node | null = root.lastChild
  while (node?.lastChild) node = node.lastChild
  return node
}

function startsLine(br: HTMLBRElement) {
  if (typeof Range.prototype.getClientRects !== 'function') return false
  const after = document.createRange()
  after.setStartAfter(br)
  after.collapse(true)
  const before = document.createRange()
  before.setStartBefore(br)
  before.collapse(true)
  const below = after.getClientRects()[0]
  const above = before.getClientRects()[0]
  if (!below && !above) return true
  return !!below && (!above || below.top > above.top + 1)
}

export function endPoint(root: Node) {
  const last = lastNode(root)
  if (last && isBreak(last) && last.parentNode && !startsLine(last)) {
    return caretPoint(root, last.parentNode, [...last.parentNode.childNodes].indexOf(last))
  }
  return caretPoint(root, root, root.childNodes.length)
}

export function samePoint(a: CaretPoint, b: CaretPoint) {
  return a.line === b.line && a.column === b.column
}

export function boundary(root: Node, point: CaretPoint): [Node, number] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
  let line = 0
  let column = 0
  let fallback: [Node, number] = [root, 0]
  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    if (isBreak(current)) {
      if (line === point.line && current.parentNode) {
        return [current.parentNode, [...current.parentNode.childNodes].indexOf(current)]
      }
      line++
      column = 0
      if (current.parentNode) fallback = [current.parentNode, [...current.parentNode.childNodes].indexOf(current) + 1]
    } else if (current instanceof Text && line === point.line) {
      if (column + current.length >= point.column) return [current, point.column - column]
      column += current.length
      fallback = [current, current.length]
    }
  }
  return line >= point.line ? fallback : [root, root.childNodes.length]
}

export function readSelection(root: Node): CaretSelection | null {
  const selection = window.getSelection()
  const { anchorNode, focusNode } = selection ?? {}
  if (!selection || !anchorNode || !focusNode || !root.contains(anchorNode) || !root.contains(focusNode)) return null
  return {
    anchor: caretPoint(root, anchorNode, selection.anchorOffset),
    focus: caretPoint(root, focusNode, selection.focusOffset),
  }
}

export function placeSelection(root: Node, { anchor, focus }: CaretSelection) {
  const selection = window.getSelection()
  if (!selection) return
  selection.collapse(...boundary(root, anchor))
  if (!samePoint(anchor, focus)) selection.extend(...boundary(root, focus))
}
