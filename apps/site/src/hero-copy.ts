export const HERO_FIRST_LINE = 'Edit Mermaid'
export const HERO_SECOND_LINE = 'like a human.'
export const HERO_SUBHEAD = 'Double-click labels, drag arrows, swap shapes, and watch the\u00A0.mmd keep up. Open-source editor and library.'
export const HERO_LICENSE = 'MIT'

export function heroBootHtml(): string {
  return `<div id="visimer-hero-boot" class="visimer-site"><div class="site-header"></div><div class="hero-section">
    <h1 class="hero-title">${HERO_FIRST_LINE}<br>${HERO_SECOND_LINE}</h1>
    <p class="hero-sub">${HERO_SUBHEAD}</p>
  </div></div>
  <script>{
    const boot = document.getElementById('visimer-hero-boot')
    const path = location.pathname.replace(/\\/+$/, '')
    if (path === '/playground') boot.replaceChildren()
    else if (path) boot.remove()
  }</script>`
}
