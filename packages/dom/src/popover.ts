/** Floating entity-action popover, anchored above a canvas element (mermaid.ai-style). */

import { ICONS } from './icons'

export const handledClicks = new WeakSet<Event>()

export interface PopoverAction {
  targetId?: string
  scopeSensitiveInsertion?: boolean
  guard?: string
  /** small text glyph shown on the button (fallback when no icon) */
  glyph?: string
  /** inline svg icon markup (see icons.ts); takes precedence over glyph */
  icon?: string
  title: string
  ariaLabel?: string
  onClick?: () => void
  /** opens a secondary panel instead of firing directly */
  panel?: PopoverPanel
  active?: boolean
  danger?: boolean
  disabledReason?: string
}

export interface PopoverPanelItem {
  targetId?: string
  guard?: string
  /** text glyph for the cell */
  glyph?: string
  /** inline svg markup for the cell (takes precedence over glyph) */
  svg?: string
  /** color swatch cell (takes precedence over glyph and svg) */
  swatch?: string
  title: string
  /** shown under the cell as a text label (e.g. "Slow" / "Fast" / "Default") */
  label?: string
  selected?: boolean
  onClick: () => void
}

export interface PopoverPanelSection {
  title?: string
  items: PopoverPanelItem[]
  /** grid columns for this section (default 3; swatch rows look best at 8) */
  columns?: number
}

export interface PopoverPanel {
  title: string
  items?: PopoverPanelItem[]
  sections?: PopoverPanelSection[]
  belowSelection?: boolean
  belowToolbar?: boolean
}

interface Obstacle {
  interior?: boolean
  selected?: boolean
  left: number
  top: number
  width: number
  height: number
}

export class Popover {
  private host: HTMLElement
  private el: HTMLDivElement | null = null
  private panelEl: HTMLDivElement | null = null
  private panelAction: string | null = null
  private panelGuard?: string
  private actionGuards = new Map<string, string>()
  private panelResize?: ResizeObserver
  private owner?: string
  private selection?: { left: number; top: number; width: number; height?: number }
  private obstacles: readonly Obstacle[] = []
  private panelBelowSelection = false
  private scopeSensitive = false
  private panelBelowToolbar = false

  constructor(host: HTMLElement, private readonly choose?: (owner: string, title: string, panel: string | null, targetId?: string, guard?: string, scopeSensitiveInsertion?: boolean) => void) {
    this.host = host
  }

  get activeOwner() {
    return this.isOpen ? this.owner : undefined
  }

  get hasScopeSensitiveInsertion() {
    return this.isOpen && this.scopeSensitive
  }

  get isOpen(): boolean {
    return this.el !== null && !this.el.inert
  }

  closePanel() {
    if (!this.panelEl) return false
    this.setPanel()
    return true
  }

  /** anchorRect is in host-relative coordinates */
  show(anchorRect: { left: number; top: number; width: number; height?: number }, actions: PopoverAction[], owner?: string,
    obstacles: readonly Obstacle[] = []) {
    if (!owner || owner !== this.owner) this.hide()
    else if (this.el && actions.some(action => action.guard !== undefined && this.actionGuards.get(action.title) !== action.guard)) {
      this.hide()
      return
    }
    this.owner = owner
    this.actionGuards = new Map(actions.flatMap(action => action.guard === undefined ? [] : [[action.title, action.guard]]))
    this.scopeSensitive = actions.some(action => action.scopeSensitiveInsertion)
    this.selection = anchorRect
    this.obstacles = obstacles
    const el = this.el ?? document.createElement('div')
    el.inert = false
    el.style.visibility = ''
    el.className = 'mw-popover'
    el.onpointerdown = (e) => e.stopPropagation()
    const existing = el.querySelectorAll<HTMLButtonElement>(':scope > button')
    for (const [index, action] of actions.entries()) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'mw-popover-btn' + (action.active ? ' active' : '') + (action.danger ? ' danger' : '')
      btn.title = action.title
      if (action.ariaLabel) btn.setAttribute('aria-label', action.ariaLabel)
      if (action.disabledReason) {
        btn.setAttribute('aria-disabled', 'true')
        btn.setAttribute('aria-description', action.disabledReason)
      }
      if (action.icon) btn.innerHTML = action.icon
      else {
        btn.classList.add('text')
        btn.textContent = action.glyph ?? ''
      }
      if (action.panel) {
        btn.classList.add('has-panel')
        btn.setAttribute('aria-expanded', String(this.panelAction === action.title))
        const caret = document.createElement('span')
        caret.className = 'mw-caret'
        caret.innerHTML = ICONS.chevronDown
        btn.appendChild(caret)
      }
      btn.onclick = e => this.activate(e, action)
      const prior = existing[index]
      if (!prior) el.insertBefore(btn, this.panelEl)
      else if (prior.isEqualNode(btn)) prior.onclick = btn.onclick
      else prior.replaceWith(btn)
    }
    for (let i = actions.length; i < existing.length; i++) existing[i].remove()
    if (!this.el) this.host.appendChild(el)
    this.el = el
    // hosts commonly clip at their bounds (overflow: hidden) — keep the
    // toolbar inside them: clamp horizontally, and flip below the anchor
    // when there is no headroom above it
    const place = (areas: readonly Obstacle[]) => {
      const layouts = ['mw-popover-compact', 'mw-popover-narrow', 'mw-popover-tight']
      el.classList.remove(...layouts)
      const row = this.placement(el, anchorRect, areas)
      if (actions.length <= 2 || row.distance <= row.height) return row
      let best = row
      let layout = ''
      for (const name of layouts) {
        if (name === 'mw-popover-compact' && actions.length <= 4) continue
        el.classList.add(name)
        const candidate = this.placement(el, anchorRect, areas)
        el.classList.remove(name)
        if (candidate.distance < best.distance) {
          best = candidate
          layout = name
        }
        if (best.distance <= row.height) break
      }
      if (layout) el.classList.add(layout)
      return best
    }
    let placement = place(obstacles)
    if (placement.obstructed && obstacles.some(area => area.interior)) {
      placement = place(obstacles.filter(area => !area.interior || area.selected))
    }
    if (placement.obstructed && obstacles.some(area => area.selected)) {
      const own = place(obstacles.filter(area => area.selected))
      if (own.obstructed) return this.hide()
      placement = { ...own, obstructed: true }
    }
    const { x, y, height, obstructed } = placement
    el.toggleAttribute('data-mw-obstructed', obstructed)
    el.style.left = `${x}px`
    el.classList.toggle('mw-popover-below', y >= anchorRect.top)
    el.style.top = `${y >= anchorRect.top ? y : y + height}px`
    if (this.panelAction) {
      this.setPanel(actions.find(action => action.title === this.panelAction && !action.disabledReason))
    }
  }

  placeMenu(menu: HTMLElement, anchor: Obstacle) {
    const canvas = this.host.parentElement
    if (!canvas) return
    const bounds = canvas.getBoundingClientRect()
    const bar = this.el?.getBoundingClientRect()
    const avoid = bar ? [{
      left: bar.left - bounds.left - canvas.clientLeft + canvas.scrollLeft - 1,
      top: bar.top - bounds.top - canvas.clientTop + canvas.scrollTop - 1,
      width: bar.width + 2, height: bar.height + 2,
    }] : []
    const { x, y, obstructed } = this.placement(menu, anchor, avoid)
    if (obstructed) this.hide()
    menu.style.left = `${x}px`
    menu.style.top = `${y}px`
  }

  private placement(el: HTMLElement, anchorRect: { left: number; top: number; width: number; height?: number },
    obstacles: readonly Obstacle[]) {
    const bounds = this.host.parentElement
    let centerX = anchorRect.left + anchorRect.width / 2
    const half = el.offsetWidth / 2
    if (bounds) {
      const inset = Math.min(half + 4, bounds.clientWidth / 2)
      centerX = Math.min(Math.max(centerX, inset + bounds.scrollLeft), bounds.scrollLeft + bounds.clientWidth - inset)
    }
    const height = el.offsetHeight
    const above = anchorRect.top - height - 8
    const below = anchorRect.top + (anchorRect.height ?? 0) + 8
    const left = bounds?.scrollLeft ?? 0
    const top = bounds?.scrollTop ?? 0
    const right = left + (bounds?.clientWidth ?? 0)
    const bottom = top + (bounds?.clientHeight ?? 0)
    const free = (x: number, y: number) => x - half >= left && x + half <= right &&
      y >= top && y + height <= bottom && !obstacles.some(rect =>
        rect.left < x + half && rect.left + rect.width > x - half &&
        rect.top < y + height && rect.top + rect.height > y)
    const middle = anchorRect.top + ((anchorRect.height ?? 0) - height) / 2
    const gap = (x: number, y: number) => Math.hypot(
      Math.max(0, Math.abs(x - anchorRect.left - anchorRect.width / 2) - half),
      Math.max(0, Math.abs(y - middle) - height / 2),
    )
    const choices = [
      [centerX, above], [centerX, below],
      [anchorRect.left - half - 8, middle], [anchorRect.left + anchorRect.width + half + 8, middle],
    ]
    let position = choices.find(([x, y]) => free(x, y))
    if (!position) {
      const blocked = [...obstacles, {
        left: anchorRect.left - 8, top: anchorRect.top - 8,
        width: anchorRect.width + 16, height: (anchorRect.height ?? 0) + 16,
      }].sort((a, b) => a.left - b.left)
      const rows = new Set([top, bottom - height, middle, above, below])
      for (const rect of blocked) {
        rows.add(rect.top - height - 1)
        rows.add(rect.top + rect.height + 1)
      }
      let nearest = Infinity
      for (const y of [...rows].sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))) {
        if (y < top || y + height > bottom) continue
        if (Math.abs(y - middle) - height / 2 > nearest) break
        let start = left
        const consider = (end: number) => {
          if (end - start < 2 * half) return
          const x = Math.max(start + half, Math.min(centerX, end - half))
          const distance = gap(x, y)
          if (distance < nearest) {
            nearest = distance
            position = [x, y]
          }
        }
        for (const rect of blocked) {
          if (rect.top + rect.height <= y || rect.top >= y + height || rect.left + rect.width < start) continue
          consider(Math.min(right, rect.left - 1))
          start = Math.max(start, rect.left + rect.width + 1)
          if (start >= right) break
        }
        consider(right)
      }
    }
    const fallbackY = Math.max(top, Math.min(bottom - height, above < top + 4 ? below : above))
    const [x, y] = position ?? [centerX, fallbackY]
    return { x, y, height, obstructed: !position, distance: position ? gap(x, y) : Infinity }
  }

  private activate(event: MouseEvent, action: PopoverAction) {
    if (handledClicks.has(event)) return
    event.stopPropagation()
    if (!this.el || this.el.inert || !(event.currentTarget instanceof HTMLButtonElement) ||
      !this.el.contains(event.currentTarget) || event.currentTarget.disabled) return
    if (action.disabledReason) {
      if (this.owner) this.choose?.(this.owner, action.title, null)
    } else if (action.panel) {
      this.setPanel(this.panelAction === action.title ? undefined : action)
    } else {
      const owner = this.owner
      const panel = event.currentTarget.closest('.mw-popover-panel') ? this.panelAction : null
      this.hide()
      if (owner && this.choose) {
        if (action.scopeSensitiveInsertion) this.choose(owner, action.title, panel, action.targetId, action.guard, true)
        else if (action.guard !== undefined) this.choose(owner, action.title, panel, action.targetId, action.guard)
        else if (action.targetId !== undefined) this.choose(owner, action.title, panel, action.targetId)
        else this.choose(owner, action.title, panel)
      }
      else action.onClick?.()
    }
  }

  private setPanel(action?: PopoverAction) {
    this.el?.querySelectorAll<HTMLButtonElement>(':scope > button.has-panel').forEach(button => {
      button.setAttribute('aria-expanded', String(button.title === action?.title))
    })
    if (!action?.panel) {
      this.panelResize?.disconnect()
      this.panelResize = undefined
      this.panelEl?.remove()
      this.panelEl = null
      this.panelAction = null
      this.panelGuard = undefined
      return
    }
    const panelItems = action.panel.sections?.flatMap(section => section.items) ?? action.panel.items ?? []
    const guard = panelItems.some(item => item.guard !== undefined) ? JSON.stringify(panelItems.map(item => item.guard ?? null)) : undefined
    if (this.panelEl && this.panelAction === action.title && this.panelGuard !== guard) {
      this.setPanel()
      return
    }
    this.panelAction = action.title
    this.panelGuard = guard
    const panel = action.panel
    this.panelBelowSelection = !!panel.belowSelection
    this.panelBelowToolbar = !!panel.belowToolbar
    const p = document.createElement('div')
    p.className = 'mw-popover-panel'
    const title = document.createElement('div')
    title.className = 'mw-popover-panel-title'
    title.textContent = panel.title
    p.appendChild(title)

    const sections: PopoverPanelSection[] = panel.sections ?? [{ items: panel.items ?? [] }]
    for (const section of sections) {
      if (section.title) {
        const t = document.createElement('div')
        t.className = 'mw-popover-section-title'
        t.textContent = section.title
        p.appendChild(t)
      }
      const grid = document.createElement('div')
      grid.className = 'mw-popover-grid'
      grid.style.gridTemplateColumns = `repeat(${section.columns ?? 3}, 1fr)`
      for (const item of section.items) {
        const b = document.createElement('button')
        b.type = 'button'
        const kindClass = item.swatch ? ' swatch' : item.svg ? ' svg' : ''
        b.className = 'mw-popover-cell' + (item.selected ? ' selected' : '') + kindClass + (item.label ? ' labeled' : '')
        b.title = item.title
        if (item.swatch) {
          const dot = document.createElement('span')
          dot.className = 'mw-swatch-dot'
          if (item.swatch === 'none') dot.classList.add('none')
          else dot.style.background = item.swatch
          b.appendChild(dot)
        } else if (item.svg) {
          const g = document.createElement('span')
          g.className = 'mw-cell-svg'
          g.innerHTML = item.svg
          b.appendChild(g)
        } else {
          const g = document.createElement('span')
          g.className = 'mw-cell-glyph'
          g.textContent = item.glyph ?? ''
          b.appendChild(g)
        }
        if (item.label) {
          const lbl = document.createElement('span')
          lbl.className = 'mw-cell-label'
          lbl.textContent = item.label
          b.appendChild(lbl)
        }
        b.onclick = e => this.activate(e, item)
        grid.appendChild(b)
      }
      p.appendChild(grid)
    }

    if (this.panelEl?.isEqualNode(p)) {
      const cells = p.querySelectorAll('button')
      this.panelEl.querySelectorAll('button').forEach((button, i) => { button.onclick = cells[i].onclick })
    } else {
      this.panelEl?.remove()
      this.el!.appendChild(p)
      this.panelEl = p
    }
    this.placePanel()
    const canvas = this.host.parentElement
    if (!this.panelResize && canvas && typeof ResizeObserver !== 'undefined') {
      this.panelResize = new ResizeObserver(() => this.placePanel())
      this.panelResize.observe(canvas)
    }
  }

  private placePanel() {
    const canvas = this.host.parentElement
    const bar = this.el
    const panel = this.panelEl
    if (!canvas || !bar || !panel) return
    const host = canvas.getBoundingClientRect()
    const left = host.left + canvas.clientLeft + 2
    const top = host.top + canvas.clientTop + 2
    const right = left + canvas.clientWidth - 4
    const bottom = top + canvas.clientHeight - 4
    bar.style.setProperty('--mw-panel-width', `${right - left}px`)
    bar.style.setProperty('--mw-panel-height', `${bottom - top}px`)
    const anchor = bar.getBoundingClientRect()
    const { width, height } = panel.getBoundingClientRect()
    const above = anchor.top - top
    const below = bottom - anchor.bottom
    let x = anchor.left + (anchor.width - width) / 2
    let y = above >= height + 6 || above >= below ? anchor.top - height - 6 : anchor.bottom + 6
    if (Math.max(above, below) < height + 6) {
      if (anchor.right + 6 + width <= right) x = anchor.right + 6
      else if (anchor.left - 6 - width >= left) x = anchor.left - 6 - width
    }
    if (this.panelBelowSelection && this.selection) {
      const scale = canvas.offsetWidth ? host.width / canvas.offsetWidth : 1
      const selectedLeft = host.left + (canvas.clientLeft + this.selection.left - canvas.scrollLeft) * scale
      const selectedTop = host.top + (canvas.clientTop + this.selection.top - canvas.scrollTop) * scale
      const selectedRight = selectedLeft + this.selection.width * scale
      const selectedBottom = selectedTop + (this.selection.height ?? 0) * scale
      const centered = Math.max(left, Math.min(x, right - width))
      const candidates = [
        [centered, selectedBottom + 8],
        [selectedRight + 8, selectedTop],
        [selectedLeft - width - 8, selectedTop],
        [centered, selectedTop - height - 8],
      ]
      const free = ([cx, cy]: number[]) => cx >= left && cy >= top && cx + width <= right && cy + height <= bottom &&
        !this.obstacles.some(rect => {
          const rectLeft = host.left + (canvas.clientLeft + rect.left - canvas.scrollLeft) * scale
          const rectTop = host.top + (canvas.clientTop + rect.top - canvas.scrollTop) * scale
          return rectLeft < cx + width && rectLeft + rect.width * scale > cx && rectTop < cy + height && rectTop + rect.height * scale > cy
        })
      const choice = candidates.find(free)
      if (choice) [x, y] = choice
    }
    if (this.panelBelowToolbar && below >= height + 6) {
      const scale = canvas.offsetWidth ? host.width / canvas.offsetWidth : 1
      const candidateX = Math.max(left, Math.min(x, right - width))
      const candidateY = anchor.bottom + 6
      const obstacles = this.selection ? [...this.obstacles, this.selection] : this.obstacles
      const blocked = obstacles.some(rect => {
        const rectLeft = host.left + (canvas.clientLeft + rect.left - canvas.scrollLeft) * scale
        const rectTop = host.top + (canvas.clientTop + rect.top - canvas.scrollTop) * scale
        return rectLeft < candidateX + width && rectLeft + rect.width * scale > candidateX && rectTop < candidateY + height && rectTop + (rect.height ?? 0) * scale > candidateY
      })
      if (!blocked) y = candidateY
    }
    const dx = Math.max(left, Math.min(x, right - width)) - anchor.left - bar.clientLeft
    const dy = Math.max(top, Math.min(y, bottom - height)) - anchor.top - bar.clientTop
    bar.style.setProperty('--mw-panel-x', `${dx}px`)
    bar.style.setProperty('--mw-panel-y', `${dy}px`)
  }

  hide(preservePanel = false) {
    if (preservePanel && this.el) {
      this.el.inert = true
      this.el.style.visibility = 'hidden'
      return
    }
    this.setPanel()
    this.el?.remove()
    this.el = null
    this.owner = undefined
    this.actionGuards.clear()
  }
}

export const POPOVER_CSS = `
.mw-popover.mw-popover-below { transform: translate(-50%, 0); }
.mw-popover {
  position: absolute; z-index: 20; transform: translate(-50%, -100%); width: max-content;
  display: flex; align-items: center; gap: 2px; padding: 4px;
  background: var(--mw-chrome-bg, #0a0a0a); border: 1px solid var(--mw-chrome-border, #333);
  border-radius: 8px; box-shadow: 0 0 0 1px rgba(0,0,0,0.4), 0 8px 30px rgba(0,0,0,0.45);
  font: 13px/1 -apple-system, "Geist", "Inter", "Segoe UI", ui-sans-serif, system-ui, sans-serif;
}
.mw-popover.mw-popover-compact { display: grid; grid-template-columns: repeat(4, max-content); }
.mw-popover.mw-popover-narrow { display: grid; grid-template-columns: repeat(2, max-content); }
.mw-popover.mw-popover-tight { display: grid; grid-template-columns: repeat(5, 26px); padding: 2px; gap: 1px; }
.mw-popover-tight .mw-popover-btn { min-width: 0; padding: 0; height: 24px; gap: 0; }
.mw-popover-btn {
  border: none; background: none; border-radius: 6px; cursor: pointer;
  height: 28px; min-width: 28px; padding: 0 6px;
  display: inline-flex; align-items: center; justify-content: center; gap: 3px;
  color: var(--mw-chrome-dim, #a1a1a1); line-height: 1;
  transition: background 0.12s, color 0.12s;
}
.mw-popover-btn svg { width: 15px; height: 15px; flex: none; }
.mw-popover-btn.text { font-size: 11.5px; font-weight: 500; letter-spacing: 0.01em; }
.mw-popover-btn .mw-caret { display: inline-flex; opacity: 0.55; margin-left: -1px; }
.mw-popover-btn .mw-caret svg { width: 9px; height: 9px; }
.mw-popover-btn:disabled, .mw-popover-btn[aria-disabled="true"] { cursor: not-allowed; opacity: 0.55; }
.mw-popover-btn:enabled:not([aria-disabled="true"]):hover { background: var(--mw-chrome-hover, #1f1f1f); color: var(--mw-chrome-fg, #ededed); }
.mw-popover-btn.active { background: var(--mw-accent, #0070f3); color: #fff; }
.mw-popover-btn.danger:enabled:not([aria-disabled="true"]):hover { background: rgba(255, 68, 68, 0.12); color: #ff4444; }
.mw-popover-panel {
  position: absolute; left: var(--mw-panel-x); top: var(--mw-panel-y);
  box-sizing: border-box; width: max-content; max-width: var(--mw-panel-width); max-height: var(--mw-panel-height);
  overflow: auto; overscroll-behavior: contain;
  background: var(--mw-chrome-bg, #0a0a0a); border: 1px solid var(--mw-chrome-border, #333);
  border-radius: 8px; box-shadow: 0 0 0 1px rgba(0,0,0,0.4), 0 8px 30px rgba(0,0,0,0.45);
  padding: 4px; min-width: 0;
}
.mw-popover-panel-title {
  font-size: 9.5px; font-weight: 500; text-transform: uppercase; letter-spacing: 0.07em;
  color: var(--mw-chrome-dim, #a1a1a1); padding: 2px 4px 4px; white-space: nowrap;
}
.mw-popover-section-title {
  font-size: 10px; font-weight: 500; text-transform: uppercase; letter-spacing: 0.06em;
  color: var(--mw-chrome-dim, #a1a1a1); padding: 6px 5px 4px; white-space: nowrap;
}
.mw-popover-grid { display: grid; gap: 2px; }
.mw-popover-cell {
  border: 1px solid transparent; background: none; border-radius: 6px; padding: 7px 8px;
  cursor: pointer; font-size: 12px; color: var(--mw-chrome-dim, #a1a1a1); white-space: nowrap;
  transition: background 0.12s, color 0.12s;
}
.mw-popover-cell:hover { background: var(--mw-chrome-hover, #1f1f1f); color: var(--mw-chrome-fg, #ededed); }
.mw-popover-cell.selected {
  border-color: var(--mw-accent, #0070f3); color: var(--mw-chrome-fg, #ededed);
  background: color-mix(in srgb, var(--mw-accent, #0070f3) 12%, transparent);
}
.mw-popover-cell.swatch { padding: 5px; display: flex; align-items: center; justify-content: center; }
.mw-popover-cell.svg { padding: 4px 6px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; }
.mw-popover-cell.svg .mw-cell-svg { display: inline-flex; }
.mw-popover-cell.svg svg { width: 26px; height: 12px; display: block; }
.mw-popover-cell.labeled { display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 4px 6px; }
.mw-popover-cell.labeled svg { width: 18px; height: 18px; }
.mw-popover-cell .mw-cell-label { font-size: 9.5px; color: inherit; opacity: 0.8; }
.mw-swatch-dot { width: 15px; height: 15px; border-radius: 99px; display: block; border: 1px solid rgba(255,255,255,0.18); }
.mw-swatch-dot.none {
  background: linear-gradient(to top left, transparent 45%, #ff4444 46%, #ff4444 54%, transparent 55%);
  border: 1px solid var(--mw-chrome-dim, #666);
}
.mw-lifeline-plus {
  position: absolute; z-index: 15; transform: translate(-50%, -50%);
  max-width: var(--mw-gap); max-height: var(--mw-gap); padding: 0;
  width: 18px; height: 18px; border-radius: 99px; border: none; cursor: pointer;
  background: var(--mw-accent, #0070f3); color: #fff; font-size: min(13px, var(--mw-gap) * .75); line-height: 1;
  display: flex; align-items: center; justify-content: center;
  box-shadow: 0 2px 8px rgba(0,0,0,0.5);
  transition: transform 0.12s;
}
.mw-lifeline-plus:hover { transform: translate(-50%, -50%) scale(1.15); }
.mw-plus-menu {
  position: absolute; z-index: 21; transform: translateX(-50%);
  box-sizing: border-box; max-width: 100%; max-height: 100%; overflow: auto; overscroll-behavior: contain;
  background: var(--mw-chrome-bg, #0a0a0a); border: 1px solid var(--mw-chrome-border, #333);
  border-radius: 8px; box-shadow: 0 0 0 1px rgba(0,0,0,0.4), 0 8px 30px rgba(0,0,0,0.45); padding: 4px;
  display: flex; flex-direction: column; min-width: min(160px, 100%);
  font: 13px/1.2 -apple-system, "Geist", "Inter", "Segoe UI", ui-sans-serif, system-ui, sans-serif;
}
.mw-plus-menu button {
  border: none; background: none; text-align: left; border-radius: 6px; padding: 7px 10px;
  cursor: pointer; color: var(--mw-chrome-dim, #a1a1a1); font-size: 12.5px;
  transition: background 0.12s, color 0.12s;
}
.mw-plus-menu button:hover { background: var(--mw-chrome-hover, #1f1f1f); color: var(--mw-chrome-fg, #ededed); }
@media (pointer: coarse) {
  .mw-popover { padding: 5px; gap: 3px; }
  .mw-popover-btn { height: 38px; min-width: 38px; padding: 0 9px; }
  .mw-popover-btn svg { width: 17px; height: 17px; }
  .mw-popover-cell { padding: 11px 12px; font-size: 13px; }
  .mw-lifeline-plus { width: 26px; height: 26px; font-size: min(15px, var(--mw-gap) * .75); }
  .mw-plus-menu button { padding: 10px 12px; font-size: 13px; }
}
`
