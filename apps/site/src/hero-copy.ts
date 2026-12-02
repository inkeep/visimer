export const HERO_FIRST_LINE = 'Edit Mermaid.'
export const HERO_SECOND_LINE = 'Right on the diagram.'
export const HERO_SUBHEAD = 'An open-source Mermaid editor. Let your agent draft the diagram, then tweak it in place.'
export const HERO_LICENSE = 'MIT'

export function heroBootHtml(): string {
  return `<div id="visimer-hero-boot" class="visimer-home"><div class="site-header"></div><div class="hero-section">
    <h1 class="hero-title">${HERO_FIRST_LINE}<br>${HERO_SECOND_LINE}</h1>
    <p class="hero-sub">${HERO_SUBHEAD}</p>
  </div></div>
  <script>if(location.pathname.replace(/\\/+$/,'')!=='')document.getElementById('visimer-hero-boot').remove()</script>`
}
