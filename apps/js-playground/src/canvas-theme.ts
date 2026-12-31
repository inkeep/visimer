import { luminance } from '@mermaid-js/core/theme'
import type { ExtensionPlugin } from 'mermaid'

export const canvasTheme: ExtensionPlugin = {
  id: 'canvas-theme',
  postLayout(layout, { config, theme, state }) {
    const background = theme.rgba('background')
    const line = theme.rgba('lineColor')
    state.light = theme.name === 'base' && background && line
      ? luminance(background) > luminance(line)
      : !theme.dark
    state.auto = config.theme === 'auto' && theme.cssVariables
    return layout
  },
  afterMount(host, _, state) {
    host.classList.toggle('light-diagram', state.light === true)
    host.classList.toggle('auto-diagram', state.auto === true)
  },
}
