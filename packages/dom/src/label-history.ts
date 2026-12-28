import { endPoint, placeSelection, readSelection, samePoint, type CaretPoint, type CaretSelection } from './caret'

const PAUSE_MS = 1000

type Kind = 'insert' | 'delete' | 'compose' | 'other'

interface Entry {
  nodes: Node[]
  selection: CaretSelection
  before: CaretSelection | null
}

function selectionIn(root: HTMLElement): CaretSelection {
  const end = endPoint(root)
  return readSelection(root) ?? { anchor: end, focus: end }
}

function kindOf(event: Event): Kind {
  if (!(event instanceof InputEvent)) return 'other'
  const type = event.inputType
  if (event.isComposing || type === 'insertCompositionText') return 'compose'
  if (type === 'insertText') return 'insert'
  if (type.startsWith('delete') && type !== 'deleteByCut' && type !== 'deleteByDrag') return 'delete'
  return 'other'
}

export class LabelHistory {
  private readonly entries: Entry[]
  private index = 0
  private kind: Kind | null = null
  private at = 0
  private caretAfter: CaretPoint
  private caretBefore: CaretSelection | null = null
  private restoring = false
  private handled = false

  constructor(private readonly label: () => HTMLElement | null) {
    const root = label()
    this.entries = root ? [this.capture(root)] : []
    this.caretAfter = this.entries[0]?.selection.focus ?? { line: 0, column: 0 }
  }

  attach(root: HTMLElement) {
    const before = (event: InputEvent) => {
      if (this.restoring) return
      if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
        event.preventDefault()
        event.stopImmediatePropagation()
        if (event.inputType === 'historyUndo') this.undo()
        else this.redo()
        this.handled = true
        return
      }
      this.caretBefore = selectionIn(root)
    }
    const input = (event: Event) => {
      if (this.restoring) return
      if (event instanceof InputEvent && event.inputType.startsWith('history')) {
        if (this.handled) this.restore(this.index)
        else if (event.inputType === 'historyUndo') this.restore(Math.max(0, this.index - 1))
        else this.restore(Math.min(this.entries.length - 1, this.index + 1))
      } else this.record(root, kindOf(event))
      this.handled = false
    }
    root.addEventListener('beforeinput', before, true)
    root.addEventListener('input', input, true)
    return () => {
      root.removeEventListener('beforeinput', before, true)
      root.removeEventListener('input', input, true)
    }
  }

  key(event: KeyboardEvent) {
    const key = event.key.toLowerCase()
    const mod = event.metaKey || event.ctrlKey
    const redo = mod && ((key === 'z' && event.shiftKey) || (key === 'y' && event.ctrlKey && !event.shiftKey))
    if (!redo && !(mod && key === 'z' && !event.shiftKey)) return false
    event.preventDefault()
    if (redo) this.redo()
    else this.undo()
    return true
  }

  undo() {
    if (this.index > 0) this.restore(this.index - 1)
  }

  redo() {
    if (this.index < this.entries.length - 1) this.restore(this.index + 1)
  }

  private capture(root: HTMLElement): Entry {
    return { nodes: [...root.childNodes].map(node => node.cloneNode(true)), selection: selectionIn(root), before: null }
  }

  private record(root: HTMLElement, kind: Kind) {
    const next = this.capture(root)
    const now = performance.now()
    if (this.unchanged(next)) {
      this.caretAfter = next.selection.focus
      return
    }
    const contiguous = !!this.caretBefore && samePoint(this.caretBefore.focus, this.caretAfter) && now - this.at < PAUSE_MS
    const merge = this.index > 0 && kind !== 'other' && kind === this.kind && (kind === 'compose' || contiguous)
    if (merge) this.entries[this.index] = { ...next, before: this.entries[this.index].before }
    else {
      next.before = this.caretBefore
      this.entries.splice(this.index + 1)
      this.entries.push(next)
      this.index = this.entries.length - 1
    }
    this.kind = kind
    this.at = now
    this.caretAfter = next.selection.focus
    this.caretBefore = null
  }

  private unchanged(next: Entry) {
    const current = this.entries[this.index]
    if (!current || current.nodes.length !== next.nodes.length) return false
    return current.nodes.every((node, i) => node.isEqualNode(next.nodes[i]))
  }

  private restore(index: number) {
    const root = this.label()
    const entry = this.entries[index]
    if (!root || !entry) return
    const undo = index < this.index
    const inputType = undo ? 'historyUndo' : 'historyRedo'
    const selection = (undo ? this.entries[this.index].before : null) ?? entry.selection
    this.index = index
    this.kind = null
    this.restoring = true
    try {
      root.dispatchEvent(new InputEvent('beforeinput', { inputType }))
      root.replaceChildren(...entry.nodes.map(node => node.cloneNode(true)))
      placeSelection(root, selection)
      root.dispatchEvent(new InputEvent('input', { inputType }))
    } finally {
      this.restoring = false
    }
    this.caretAfter = selection.focus
  }
}
