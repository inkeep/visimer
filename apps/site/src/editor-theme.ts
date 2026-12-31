import { useEffect, useMemo, useRef, useState } from 'react'
import type { MermaidWysiwygEditor } from '@visimer/core'
import type { MermaidCanvasView } from '@visimer/dom'
import { diagramStart, preprocess } from '@mermaid-js/core/preprocess'
import { isThemeName, loadedTheme, resolveThemeName } from '@mermaid-js/core/theme'

const dark = {
  base00: '#20271A',
  base01: '#293222',
  base02: '#3C4A25',
  base03: '#8C997F',
  base04: '#A6B399',
  base05: '#D6DDCD',
  base06: '#F4F8EA',
  base07: '#FAFCF6',
  base08: '#F3A59F',
  base09: '#F2B988',
  base0A: '#E9D16F',
  base0B: '#C7FF00',
  base0C: '#A2D8CA',
  base0D: '#AACCF2',
  base0E: '#D9BDF1',
  base0F: '#D2B59D',
}

const light = {
  base00: '#FFFFFF',
  base01: '#FCFAF5',
  base02: '#DFE8CA',
  base03: '#616B56',
  base04: '#515C45',
  base05: '#283120',
  base06: '#1C2116',
  base07: '#080A06',
  base08: '#932D32',
  base09: '#894410',
  base0A: '#735510',
  base0B: '#344908',
  base0C: '#225E56',
  base0D: '#305884',
  base0E: '#694584',
  base0F: '#794D38',
} satisfies Record<keyof typeof dark, string>

const palettes = { dark, light }
type Skin = keyof typeof palettes

export function editorThemeCss() {
  return Object.entries(palettes).map(([skin, palette]) => {
    const variables = Object.entries(palette).map(([slot, value]) => `--${slot.toLowerCase()}:${value};`).join('')
    const scope = `.visimer-editor[data-skin="${skin}"]`
    const colors = {
      ...diagramColors(palette),
      flowchartEdgeLabelColor: palette.base05,
      classEdgeLabelColor: palette.base05,
      stateEdgeLabelColor: palette.base05,
    }
    const live = Object.entries(colors).map(([name, value]) => `--mermaid-${name}:${value};`).join('')
    return `${scope}{${variables}}${scope} .site-demo-canvas[data-live-palette]{${live}}`
  }).join('\n')
}

function diagramColors(p: typeof dark) {
  return {
    background: p.base00,
    textColor: p.base05,
    primaryColor: p.base01,
    primaryTextColor: p.base05,
    primaryBorderColor: p.base03,
    mainBkg: p.base01,
    nodeBorder: p.base03,
    nodeTextColor: p.base05,
    secondaryColor: p.base02,
    secondaryTextColor: p.base06,
    secondaryBorderColor: p.base04,
    tertiaryColor: p.base01,
    tertiaryTextColor: p.base05,
    tertiaryBorderColor: p.base03,
    lineColor: p.base04,
    defaultLinkColor: p.base04,
    edgeLabelBackground: p.base00,
    clusterBkg: p.base01,
    clusterBorder: p.base03,
    titleColor: p.base06,
    actorBkg: p.base01,
    actorTextColor: p.base05,
    actorBorder: p.base03,
    actorLineColor: p.base04,
    signalColor: p.base04,
    signalTextColor: p.base05,
    labelBoxBkgColor: p.base01,
    labelBoxBorderColor: p.base03,
    labelTextColor: p.base05,
    loopTextColor: p.base05,
    activationBkgColor: p.base02,
    activationBorderColor: p.base04,
    noteBkgColor: p.base02,
    noteBorderColor: p.base0A,
    noteTextColor: p.base06,
    taskTextColor: p.base05,
    taskTextOutsideColor: p.base05,
    taskTextLightColor: p.base05,
    taskBkgColor: p.base02,
    taskBorderColor: p.base04,
    gridColor: p.base03,
    treeViewLabelColor: p.base05,
    treeViewDirLabelColor: p.base06,
    treeViewLineColor: p.base04,
    treeViewIconColor: p.base04,
    treeViewDescriptionColor: p.base03,
    venn1: p.base0A,
    venn2: p.base0C,
    venn3: p.base09,
    venn4: p.base0D,
    venn5: p.base0E,
    venn6: p.base0F,
    venn7: p.base08,
    venn8: p.base0B,
    vennSetTextColor: p.base05,
    vennTitleTextColor: p.base06,
    railroadTerminalFill: p.base01,
    railroadTerminalStroke: p.base04,
    railroadTerminalTextColor: p.base06,
    emTextColor: '#171717',
    emSwimlaneLabelColor: '#171717',
    emRelationStroke: '#7C8378',
    emArrowhead: '#7C8378',
    cynefinComplexBg: p === dark ? '#263D2D' : '#E8F5E9',
    cynefinComplicatedBg: p === dark ? '#293C4C' : '#E3F2FD',
    cynefinChaoticBg: p === dark ? '#49322F' : '#FBE9E7',
    cynefinClearBg: p === dark ? '#443C29' : '#FFF8E1',
    cynefinConfusionBg: p === dark ? '#40344B' : '#F3E5F5',
    cynefinTextColor: p.base06,
    cynefinLabelColor: p.base06,
    cynefinBoundaryColor: p.base04,
    cynefinCliffColor: p.base08,
    cynefinItemFontSize: '16px',
    cynefinDomainFontSize: '18px',
  }
}

export function themeConfig(skin: Skin) {
  return {
    theme: 'base',
    themeVariables: {
      darkMode: skin === 'dark',
      fontFamily: '"Inter", sans-serif',
      ...diagramColors(palettes[skin]),
    },
  }
}

const configs = { dark: themeConfig('dark'), light: themeConfig('light') }
const authoredConfigs = {
  dark: { theme: 'dark', themeVariables: { fontFamily: '"Inter", sans-serif' } },
  light: { theme: 'default', themeVariables: { fontFamily: '"Inter", sans-serif' } },
}

export function nativeCynefinBackground(code: string, darkMode: boolean) {
  let pre: ReturnType<typeof preprocess>
  try {
    pre = preprocess(code)
  } catch {
    return undefined
  }
  if (!/^cynefin(?:-beta)?\b/i.test(code.slice(diagramStart(code, pre)))) return undefined
  let globalTheme: string | undefined
  let scopedTheme: string | undefined
  const sectionKeys = new Set(['theme', 'width', 'height', 'padding', 'boundaryAmplitude', 'showDomainDescriptions', 'seed', 'useMaxWidth', 'useWidth'])
  const read = (value: unknown, directive: boolean) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false
    const config = value as Record<string, unknown>
    if (Object.keys(config).some(key => key !== 'theme' && key !== 'cynefin' && !(directive && key === 'config'))) return false
    const sections = [config.cynefin, ...(directive ? [config.config] : [])].filter(value => value != null)
    if (sections.some(value => !value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !sectionKeys.has(key)))) return false
    let section = config.cynefin
    if (directive && config.config !== undefined) {
      section = config.cynefin && config.config && typeof config.cynefin === 'object' && typeof config.config === 'object'
        ? { ...config.cynefin, ...config.config }
        : config.config
    }
    const scoped = section && typeof section === 'object' ? (section as Record<string, unknown>).theme : undefined
    for (const chosen of [config.theme, scoped]) {
      if (chosen != null && (typeof chosen !== 'string' || (chosen !== 'auto' && !isThemeName(chosen)))) return false
    }
    if (typeof config.theme === 'string') globalTheme = config.theme
    if (typeof scoped === 'string') scopedTheme = scoped
    return true
  }
  if (pre.frontMatter?.config && !read(pre.frontMatter.config, false)) return undefined
  for (const directive of pre.directives) {
    if (directive.kind !== 'init' || !read(directive.args, true)) return undefined
  }
  const theme = scopedTheme ?? globalTheme
  if (!theme) return undefined
  const choice = resolveThemeName(theme)
  const name = darkMode && choice.dark ? choice.dark : choice.name
  return loadedTheme(name)?.base.background
}

export function hasAuthoredConfig(editor: MermaidWysiwygEditor) {
  const code = editor.code
  const detected = editor.result.typeInfo?.id
  if (detected && !['cynefin', 'eventmodeling'].includes(detected)) return false
  let pre: ReturnType<typeof preprocess>
  try {
    pre = preprocess(code)
  } catch {
    return true
  }
  const id = detected ?? /^(cynefin|eventmodeling)(?:-beta)?\b/i.exec(code.slice(diagramStart(code, pre)))?.[1].toLowerCase()
  if (!id || !['cynefin', 'eventmodeling'].includes(id)) return false
  const hasTheme = (value: unknown, directive = false): boolean => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false
    const object = value as Record<string, unknown>
    const effective = (settings: Record<string, unknown>) =>
      (typeof settings.theme === 'string' && !!settings.theme.trim()) ||
      typeof settings.darkMode === 'boolean' ||
      (!!settings.themeVariables && typeof settings.themeVariables === 'object' && Object.values(settings.themeVariables).some(value =>
        value != null && (typeof value !== 'object' || Object.values(value).some(nested => nested != null))))
    return effective(object) ||
      [id, ...(directive ? ['config'] : [])].some(key => {
        const nested = object[key]
        return !!nested && typeof nested === 'object' && !Array.isArray(nested) &&
          effective(nested as Record<string, unknown>)
      })
  }
  if (hasTheme(pre.frontMatter?.config)) return true
  return pre.directives.some(directive => directive.kind !== 'init' || !directive.args || hasTheme(directive.args, true))
}

function supportsLivePalette(editor: MermaidWysiwygEditor) {
  const { flowchart, sequence, classGraph, state, lines } = editor.result
  if (!flowchart && !sequence && !classGraph && !state) return false
  if (flowchart?.nodes.some(node => node.embedded) || state?.states.some(node => node.embedded)) return false
  return !lines.some(({ kind, text, index }) => {
    if (kind === 'frontmatter' || text.includes('%%{')) return true
    if (kind === 'comment' || flowchart?.statements.get(index)?.kind === 'chain') return false
    if (sequence && /(?:^|;)\s*(?:rect|box)\b/i.test(text)) return true
    const statements = flowchart ? text.replace(/"[^"]*"/g, '') : text
    return /(?:^|;)\s*(?:style|classDef|linkStyle)\b/i.test(statements)
  })
}

export function useEditorTheme(editor: MermaidWysiwygEditor, ready: (canvas: MermaidCanvasView) => void) {
  const [skin, setSkin] = useState<Skin>('dark')
  const authored = useMemo(() => hasAuthoredConfig(editor), [editor, editor.code, editor.result.typeInfo?.id])
  const button = useRef<HTMLButtonElement>(null)
  const view = useRef<MermaidCanvasView>()
  useEffect(() => {
    const toggle = button.current
    if (!toggle) return
    let press: Pick<MermaidWysiwygEditor, 'selection' | 'result'> | undefined
    const cancel = () => { press = undefined }
    const remember = (event: PointerEvent) => {
      cancel()
      if (event.composedPath().includes(toggle) && editor.selection.length && view.current?.container.hasAttribute('data-live-palette')) {
        press = { selection: editor.selection, result: editor.result }
      }
    }
    const restore = async () => {
      const saved = press
      const canvas = view.current
      if (!saved || !canvas) return
      const settled = await canvas.whenWritesSettle()
      if (saved !== press) return
      cancel()
      if (settled && editor.result === saved.result && !editor.selection.length && canvas.container.hasAttribute('data-live-palette')) {
        editor.setSelection(saved.selection)
      }
    }
    window.addEventListener('pointerdown', remember, true)
    window.addEventListener('keydown', cancel, true)
    toggle.addEventListener('pointerdown', restore)
    return () => {
      cancel()
      window.removeEventListener('pointerdown', remember, true)
      window.removeEventListener('keydown', cancel, true)
      toggle.removeEventListener('pointerdown', restore)
    }
  }, [editor])

  return {
    skin,
    toggle: { ref: button, onClick: () => setSkin(skin === 'dark' ? 'light' : 'dark') },
    mermaidConfig: (authored ? authoredConfigs : configs)[supportsLivePalette(editor) ? 'dark' : skin],
    onReady(canvas: MermaidCanvasView) {
      view.current = canvas
      const syncPalette = () => canvas.container.toggleAttribute('data-live-palette', supportsLivePalette(editor))
      syncPalette()
      canvas.on('render', ({ ok }) => {
        if (ok) syncPalette()
      })
      ready(canvas)
    },
  }
}
