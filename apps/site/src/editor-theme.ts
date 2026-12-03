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
    return `.visimer-editor[data-skin="${skin}"]{${variables}}`
  }).join('\n')
}

export function themeConfig(skin: Skin) {
  const p = palettes[skin]
  return {
    theme: 'base',
    themeVariables: {
      darkMode: skin === 'dark',
      fontFamily: '"Inter", sans-serif',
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
    },
  }
}
