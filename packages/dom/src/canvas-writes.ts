import type { CanvasDiagram } from './diagram'
import { type MermaidWysiwygEditor, type ChangeEvent, type OpResult, type ParseResult, type TextEdit } from '@visimer/core'
import { alreadyApplied, applyEdit, previewEdit, rebaseEdit, type CanvasEdit, type CanvasPreview } from './canvas-edit'
import type { RendererAdapter } from './renderer'
import { correlateDiagram, correlateEvents, drewLabel, entityFor, matchesDrawing } from './drawn-label'
import { keepsOtherTexts, keepsOthersAfterDelete, swapsOneLabel, taggedTexts, type TaggedTexts } from './drawn-others'
import { renderedMermaidMajor } from './mermaid-version'
import { matching } from './matching'

async function drawn<T>(renderer: RendererAdapter, code: string, read: (svg: SVGSVGElement) => T) {
  const diagram = await renderer.render(code)
  await arrivals()
  const host = document.createElement('div')
  host.style.cssText = 'position:fixed;left:-99999px;visibility:hidden;pointer-events:none'
  host.innerHTML = diagram.svg
  const svg = host.querySelector('svg')
  if (!svg) return null
  document.body.append(host)
  try {
    if (renderer.id === 'mermaid' && (renderedMermaidMajor(svg) ?? 0) >= 13) diagram.bindFunctions?.(host)
    return read(svg)
  } finally {
    host.remove()
  }
}

function failedDrawing(svg: SVGSVGElement) {
  return svg.getAttribute('aria-roledescription') === 'error' || !!svg.querySelector('.error-icon, .error-text')
}

async function accepts(renderer: RendererAdapter, diagram: CanvasDiagram | undefined,
  candidate: Exclude<CanvasPreview, null>, live: () => boolean,
  baseline: { texts: TaggedTexts; editing: boolean; opening: ParseResult } | null, remember: (code: string, texts: TaggedTexts) => void,
  removal: { before: TaggedTexts; deleted: readonly string[]; opening: ParseResult } | null) {
  const code = typeof candidate === 'string' ? candidate : candidate.parsed.code
  if (renderer.validate && await renderer.validate(code)) return false
  if (!live()) return 'skipped'
  if (typeof candidate === 'string' || 'ids' in candidate) {
    return await drawn(renderer, code, svg => {
      if (failedDrawing(svg)) return false
      if (typeof candidate === 'string' || !removal) return true
      const { parsed } = candidate
      correlateDiagram(svg, parsed, renderer, diagram)
      if (parsed.sequence) correlateEvents(svg, parsed.sequence, renderer, diagram)
      return keepsOthersAfterDelete(removal.before, taggedTexts(svg, renderer[matching]?.ignoresText).texts, removal.deleted, parsed, removal.opening)
    }) ?? false
  }
  const verdict = await drawn(renderer, code, svg => {
    const matched = matchesDrawing(svg, candidate, renderer, diagram)
    if (!baseline) return matched
    const { texts } = taggedTexts(svg, renderer[matching]?.ignoresText)
    const edited = { before: entityFor({ op: candidate.op, parsed: baseline.opening }), after: entityFor(candidate) }
    const before: TaggedTexts = baseline.editing ? [...baseline.texts, [candidate.original, edited.before]] : baseline.texts
    const swapped = () => candidate.op.type !== 'li.setLine' && swapsOneLabel(before, texts, edited, candidate.original, candidate.display, candidate.parsed)
    if (!matched) return swapped()
    remember(code, texts)
    return keepsOtherTexts(before, texts, edited, candidate.original, candidate.display, candidate.parsed) || swapped() ? matched : false
  })
  return verdict ?? false
}

const inWord = (code: string, at: number) => /[\p{L}\p{N}_]/u.test(code[at] ?? '')

function holdsWord(code: string, words: string) {
  for (let at = code.indexOf(words); at >= 0; at = code.indexOf(words, at + 1)) {
    if (!(inWord(code, at - 1) && inWord(words, 0)) && !(inWord(code, at + words.length) && inWord(words, words.length - 1))) return true
  }
  return false
}

function writtenWords(code: string, edits: readonly TextEdit[]) {
  let shift = 0
  return [...edits].sort((a, b) => a.start - b.start).map(({ start, end, text }) => {
    let from = start + shift
    let to = from + text.length
    shift += text.length - (end - start)
    while (inWord(code, from - 1)) from--
    while (inWord(code, to)) to++
    return code.slice(from, to)
  })
}

interface CanvasOwner {
  renderer: RendererAdapter
  drawing: (code: string) => SVGSVGElement | null
  shown?: () => { code: string; svg: SVGSVGElement } | null
  writable: () => boolean
  discardDraft: () => void
  lost: (name: string) => void
  undrawable: (name: string) => void
  warn: () => void
}

export interface WriteOptions {
  current?: () => boolean
  cancel?: () => void
  interrupted?: () => void
  preview?: () => CanvasPreview
  apply?: () => OpResult | null
  refused?: () => void
  applied?: (result: OpResult) => void
  reverted?: () => void
  takingBack?: () => void
  typed?: boolean
  overdue?: boolean
}

export type FlushMode = 'leave' | 'destroy'

const TURNS_TO_ARRIVE = 4

export function arrivals() {
  return new Promise<void>(resolve => {
    const { port1, port2 } = new MessageChannel()
    let turns = 0
    port1.onmessage = () => {
      if (++turns < TURNS_TO_ARRIVE) return port2.postMessage(null)
      port1.close()
      resolve()
    }
    port2.postMessage(null)
  })
}

const OUTSIDE_CHANGES_AWAITED = 2
const DRAWING_STEPS_AWAITED = 6

export interface PickedSelection {
  ids: readonly string[] | null
}

function otherDiagram({ origin, sourceReplaced, idRemap }: ChangeEvent) {
  return origin === 'external' && sourceReplaced && ![...idRemap.values()].some(Boolean)
}

const groups = new WeakMap<MermaidWysiwygEditor, CanvasWrites>()

export class CanvasWrites {
  private readonly diagrams = new Map<string, CanvasDiagram>()
  private readonly renderers = new Map<object, CanvasOwner>()
  private readonly rebases = new Set<(before: ParseResult, change: ChangeEvent) => void>()
  private version = 0
  private epoch = 0
  private pick?: PickedSelection
  private tail: Promise<void> | null = null
  private gestures: Promise<void> | null = null
  private readonly flushes = new Map<object, Set<(mode: FlushMode) => void>>()
  private readonly wakes = new Set<() => void>()
  private outsideChanges = 0
  private readonly checked = new Map<string, boolean>()
  private refusals = 0
  private applying: object | null = null

  static for(editor: MermaidWysiwygEditor) {
    let group = groups.get(editor)
    if (!group) {
      group = new CanvasWrites(editor)
      groups.set(editor, group)
    }
    return group
  }

  private constructor(private readonly editor: MermaidWysiwygEditor) {
    let previous = editor.result
    editor.on('change', change => {
      if (change.result !== editor.result) return
      if (otherDiagram(change)) {
        this.epoch++
        this.pick = undefined
      }
      const before = previous
      previous = change.result
      for (const rebase of this.rebases) rebase(before, change)
    })
    editor.on('external', () => { this.outsideChanges++ })
  }

  mount(owner: object, canvas: CanvasOwner) {
    this.renderers.set(owner, canvas)
    this.version++
    this.checked.clear()
  }

  unmount(owner: object) {
    if (this.renderers.delete(owner)) this.version++
    this.flushes.delete(owner)
    this.checked.clear()
    for (const wake of [...this.wakes]) wake()
  }

  causedBy(owner: object) {
    return this.applying === owner
  }

  causing<T>(owner: object, run: () => T): T {
    const prior = this.applying
    this.applying = owner
    try {
      return run()
    } finally {
      this.applying = prior
    }
  }

  get refusalMark() {
    return this.refusals
  }

  refused() {
    this.refusals++
  }

  async settled(mark = this.refusals) {
    for (let pending = this.pending; pending; pending = this.pending) await pending.catch(() => {})
    return this.refusals === mark
  }

  flush(owner: object, mode: FlushMode) {
    for (const now of [...this.flushes.get(owner) ?? []]) now(mode)
  }

  private remember(code: string, passed: boolean) {
    this.checked.delete(code)
    this.checked.set(code, passed)
    if (this.checked.size > 32) this.checked.delete(this.checked.keys().next().value!)
  }

  get selected() {
    return this.pick ? this.pick.ids : this.editor.selection
  }

  planPick(selection: PickedSelection) {
    this.pick = selection
  }

  finishPick(selection: PickedSelection) {
    if (this.pick === selection) this.pick = undefined
  }

  get pending() {
    return this.gestures ?? this.tail
  }

  gesture(drawing: () => Promise<void> | null, action: (current: boolean) => void, move = false) {
    const previous = this.pending ?? (drawing() && Promise.resolve())
    if (!previous) return action(true)
    const epoch = this.epoch
    const outsideChanges = this.outsideChanges
    const pending = previous.catch(() => {}).then(async () => {
      if (move && this.epoch === epoch) {
        for (const view of this.renderers.values()) view.discardDraft()
      }
      for (let steps = 0; this.epoch === epoch; steps++) {
        for (let write = this.tail; write; write = this.tail) await write.catch(() => {})
        const render = steps < DRAWING_STEPS_AWAITED || this.outsideChanges === outsideChanges ? drawing() : null
        if (!render) break
        await render
      }
      action(this.epoch === epoch)
      await this.tail
    })
    this.gestures = pending
    const clear = () => {
      if (this.gestures === pending) this.gestures = null
    }
    void pending.then(clear, error => {
      clear()
      queueMicrotask(() => { throw error })
    })
    return pending
  }

  private enqueue(action: () => Promise<void>) {
    const pending = this.tail ? this.tail.catch(() => {}).then(action) : action()
    this.tail = pending
    const clear = () => {
      if (this.tail === pending) this.tail = null
    }
    void pending.then(clear, clear)
    return pending
  }

  private replay(owner: object, intent: { edit: CanvasEdit }, name: string) {
    const original = new WeakRef(owner)
    let valid = true
    const replay = () => {
      const source = original.deref()
      const target = source && this.renderers.get(source)?.writable()
        ? source : [...this.renderers.keys()].find(key => this.renderers.get(key)?.writable())
      if (!target) return false
      if (!valid) {
        this.renderers.get(target)?.lost(name)
        return false
      }
      this.write(target, intent.edit, name)
      return true
    }
    return {
      replay,
      rebase(before: ParseResult, change: ChangeEvent) {
        const next = valid && rebaseEdit(intent.edit, before, change)
        if (next) intent.edit = next
        else valid = false
      },
    }
  }

  write(owner: object, initial: CanvasEdit, name: string, options: WriteOptions = {}) {
    const intent = { edit: initial }
    let detached = false
    let done = false
    let reverting = false
    let outsideChanges = 0
    let wake: (() => void) | undefined
    const contextualLabel = ['journey', 'treemap'].includes(this.editor.result.typeInfo?.id ?? '') && 'op' in initial &&
      (initial.op.type === 'li.setLabel' || initial.op.type === 'li.setJourneyLabel')
    const current = () => !done && !!this.renderers.get(owner)?.writable() &&
      ((detached && !contextualLabel) || !options.current || options.current())
    const finish = () => {
      if (done) return
      done = true
      registration.release()
      this.rebases.delete(rebase)
      this.flushes.get(owner)?.delete(now)
      if (wake) this.wakes.delete(wake)
      wake?.()
    }
    const abandon = () => {
      const canvas = this.renderers.get(owner)
      if (!done && !canvas?.writable()) {
        this.refusals++
        if (!options.typed) canvas?.lost(name)
      }
      finish()
    }
    const rebase = (before: ParseResult, change: ChangeEvent) => {
      if (!current()) return abandon()
      if (this.causedBy(owner) && ['journey', 'treemap'].includes(before.typeInfo?.id ?? '') && 'op' in intent.edit &&
        (intent.edit.op.type === 'li.setLabel' || intent.edit.op.type === 'li.setJourneyLabel') && alreadyApplied(this.editor, intent.edit)) return finish()
      const next = rebaseEdit(intent.edit, before, change)
      if (!next) {
        finish()
        this.refusals++
        if (!otherDiagram(change)) this.renderers.get(owner)?.lost(name)
        return
      }
      intent.edit = next
      detached = true
      wake?.()
      if (change.origin === 'external' && ++outsideChanges >= OUTSIDE_CHANGES_AWAITED) void arrivals().then(() => now('leave', true))
    }
    const registration = this.editor.stageWrite({
      current,
      followsExternal: () => !options.typed && current(),
      cancel: reason => {
        finish()
        if (reverting) return
        if (reason !== 'undo' && options.interrupted) options.interrupted()
        else this.refusals++
        if (reason === 'undo') {
          this.epoch++
          if (!detached) options.cancel?.()
        } else if (detached && ('batch' in intent.edit || ('op' in intent.edit && intent.edit.label)) &&
          !alreadyApplied(this.editor.fork(reason.external), intent.edit)) {
          this.renderers.get(owner)?.lost(name)
        }
      },
      ...this.replay(owner, intent, name),
    })
    this.rebases.add(rebase)

    const refuse = () => {
      this.refusals++
      if (detached || !options.refused) this.renderers.get(owner)?.lost(name)
      else options.refused()
    }
    const now = (mode: FlushMode, overdue = false) => {
      const { edit } = intent
      if (!current() || (!options.typed && !overdue)) return
      const opening = this.editor.result
      const candidate = !detached && options.preview ? options.preview() : previewEdit(this.editor, edit)
      if (candidate === null) return mode === 'destroy' ? finish() : undefined
      const code = typeof candidate === 'string' ? candidate : candidate.parsed.code
      if (code === opening.code) return
      const known = this.checked.get(code)
      if (known === false) {
        if (mode === 'destroy') return finish()
        finish()
        return refuse()
      }
      const unchecked = !known && mode === 'leave'
      const result = registration.publish(() => this.causing(owner, () => this.editor.isolateListeners(() => {
        finish()
        return !detached && options.apply ? options.apply() : applyEdit(this.editor, edit)
      })), { unchecked })
      if (!result || this.editor.code !== code) return
      options.applied?.(result)
      if (!unchecked) return
      const written = () => !!this.renderers.get(owner)?.writable()
      const recheck = async (): Promise<Awaited<ReturnType<CanvasWrites['validate']>>> => {
        let wakeCheck = () => {}
        const interrupted = new Promise<null>(resolve => { wakeCheck = () => resolve(null) })
        this.wakes.add(wakeCheck)
        const checks = await Promise.race([interrupted, this.validate(owner, candidate, opening, written)])
        this.wakes.delete(wakeCheck)
        return checks ?? recheck()
      }
      void this.enqueue(() => recheck().then(checks => {
        if (checks.includes('skipped')) return
        if (!checks.includes('error')) this.remember(code, !checks.includes(false))
        if (!checks.includes(false) && !checks.includes('error')) {
          registration.confirm()
          if (checks.includes('limited')) this.renderers.get(owner)?.warn()
          return
        }
        if (!this.renderers.get(owner)?.writable()) return
        reverting = true
        const taken = this.causing(owner, () => this.editor.isolateListeners(() => registration.takeBack(options.takingBack)))
        reverting = false
        if (taken) {
          this.refusals++
          if (options.reverted) options.reverted()
          else this.renderers.get(owner)?.lost(name)
        }
        else if (writtenWords(code, result.edits).every(words => holdsWord(this.editor.code, words))) this.renderers.get(owner)?.undrawable(name)
      }))
    }
    let owned = this.flushes.get(owner)
    if (!owned) this.flushes.set(owner, owned = new Set())
    owned.add(now)
    return this.enqueue(async () => {
      try {
        if (options.overdue) await arrivals()
        for (let first = true; current(); first = false) {
          if (!first) await arrivals()
          if (!current()) return
          const opening = this.editor.result
          const { edit } = intent
          const candidate = !detached && options.preview ? options.preview() : previewEdit(this.editor, edit)
          if (candidate === null) return refuse()
          const code = typeof candidate === 'string' ? candidate : candidate.parsed.code
          if (code === opening.code && ('batch' in edit || ('op' in edit && edit.label))) {
            if (!detached) refuse()
            return
          }
          let limited = false
          if (code !== opening.code) {
            const version = this.version
            if (wake) this.wakes.delete(wake)
            const interrupted = new Promise<null>(resolve => { wake = () => resolve(null) })
            this.wakes.add(wake!)
            const live = () => current() && opening === this.editor.result
            const checks = await Promise.race([interrupted, this.validate(owner, candidate, opening, live)])
            if (!current()) return
            if (!checks || checks.includes('skipped') || opening !== this.editor.result || version !== this.version) continue
            if (checks.includes('error')) return refuse()
            if (checks.includes(false)) {
              this.remember(code, false)
              return refuse()
            }
            limited = checks.includes('limited')
            await arrivals()
            if (!current()) return
            if (opening !== this.editor.result || version !== this.version) continue
            this.remember(code, true)
          }
          const result = registration.publish(() => this.causing(owner, () => this.editor.isolateListeners(() => {
            finish()
            return !detached && options.apply ? options.apply() : applyEdit(this.editor, edit)
          })))
          if (!result) return refuse()
          if (this.editor.code === code) {
            if (limited) this.renderers.get(owner)?.warn()
            options.applied?.(result)
          }
          return
        }
      } finally {
        abandon()
      }
    })
  }

  private validate(owner: object, candidate: Exclude<CanvasPreview, null>, opening: ParseResult, live: () => boolean) {
    const preview = typeof candidate === 'string' ? null : candidate
    const deleted = preview && 'ids' in preview ? preview.ids.filter(id => this.editor.canDeleteEntities([id])) : null
    const label = preview && 'op' in preview ? preview : null
    const diagram = opening.typeInfo ? this.diagrams.get(opening.typeInfo.id) : undefined
    return Promise.all([...this.renderers].map(async ([view, { renderer, drawing, shown }]) => {
      try {
        const prior = view !== owner && label ? drawing(opening.code) : null
        const omitted = prior && label && !drewLabel(prior, opening, label)
        const checked = omitted ? label.parsed.code : candidate
        const labelled = !omitted && label && label.op.type !== 'li.setLine'
        const opened = labelled || deleted ? this.textsOf(view, opening, shown) ?? await this.drawOpening(view, renderer, diagram, opening) : null
        const baseline = labelled ? opened : null
        const removal = deleted && opened ? { before: opened.texts, deleted, opening } : null
        return await accepts(renderer, diagram, checked, live, baseline && { ...baseline, opening },
          (code, drawnTexts) => this.keepTexts(view, code, drawnTexts), removal)
      } catch (error) {
        console.debug(error)
        return 'error' as const
      }
    }))
  }

  private readonly drawnTexts = new WeakMap<object, Map<string, TaggedTexts>>()

  drew(view: object, code: string, svg: SVGSVGElement, diagram?: CanvasDiagram) {
    if (diagram) this.diagrams.set(diagram.engine.id, diagram)
    const { texts, editing } = taggedTexts(svg, this.renderers.get(view)?.renderer[matching]?.ignoresText)
    if (!editing) this.keepTexts(view, code, texts)
  }

  private keepTexts(view: object, code: string, texts: TaggedTexts) {
    const kept = this.drawnTexts.get(view) ?? new Map<string, TaggedTexts>()
    kept.delete(code)
    kept.set(code, texts)
    while (kept.size > 8) kept.delete(kept.keys().next().value!)
    this.drawnTexts.set(view, kept)
  }

  private async drawOpening(view: object, renderer: RendererAdapter, diagram: CanvasDiagram | undefined, opening: ParseResult) {
    const texts = await drawn(renderer, opening.code, svg => {
      correlateDiagram(svg, opening, renderer, diagram)
      if (opening.sequence) correlateEvents(svg, opening.sequence, renderer, diagram)
      return taggedTexts(svg, renderer[matching]?.ignoresText).texts
    })
    if (!texts) return null
    this.keepTexts(view, opening.code, texts)
    await arrivals()
    return { texts, editing: false }
  }

  private textsOf(view: object, opening: ParseResult, shown: CanvasOwner['shown']) {
    const kept = this.drawnTexts.get(view)?.get(opening.code)
    if (kept) return { texts: kept, editing: false }
    const current = shown?.()
    return current?.code === opening.code ? taggedTexts(current.svg, this.renderers.get(view)?.renderer[matching]?.ignoresText) : null
  }
}
