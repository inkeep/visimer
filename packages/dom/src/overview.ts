export class DiagramOverview {
  readonly button = document.createElement('button')
  private marker = document.createElement('i')
  private source?: SVGSVGElement

  constructor(jump: (x: number, y: number) => void) {
    this.button.type = 'button'
    this.button.className = 'mw-overview'
    this.button.hidden = true
    this.button.setAttribute('aria-label', 'Diagram overview')
    this.button.title = 'Click to center the view here'
    this.button.onclick = e => {
      e.stopPropagation()
      const rect = this.button.getBoundingClientRect()
      if (!e.detail) jump(.5, .5)
      else jump((e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height)
    }
  }

  invalidate() {
    this.source = undefined
  }

  update(svg: SVGSVGElement, x: number, y: number, width: number, height: number, viewport: HTMLElement) {
    const w = viewport.clientWidth
    const h = viewport.clientHeight
    this.button.hidden = !width || !height
    if (this.button.hidden) return
    const scale = Math.min(128 / width, 76 / height)
    this.button.style.width = width * scale + 'px'
    this.button.style.height = height * scale + 'px'
    if (this.source !== svg) {
      const box = svg.getBoundingClientRect()
      const tiles = [...svg.querySelectorAll('[data-mw-entity]')].map(node => {
        const rect = node.getBoundingClientRect()
        const tile = document.createElement('span')
        tile.style.left = (rect.left - box.left) / box.width * 100 + '%'
        tile.style.top = (rect.top - box.top) / box.height * 100 + '%'
        tile.style.width = rect.width / box.width * 100 + '%'
        tile.style.height = rect.height / box.height * 100 + '%'
        return tile
      })
      this.source = svg
      this.button.replaceChildren(...tiles, this.marker)
    }
    this.marker.style.left = -x / width * 100 + '%'
    this.marker.style.top = -y / height * 100 + '%'
    this.marker.style.width = w / width * 100 + '%'
    this.marker.style.height = h / height * 100 + '%'
  }
}
