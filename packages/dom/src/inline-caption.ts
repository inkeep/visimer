import { svgLines } from './label-content'

const inline = /\$\$[\s\S]+?\$\$|fa[bdklrs]?:fa-[\w-]+/

export function hasInlineCaption(text: string) {
  return inline.test(text)
}

function normalize(text: string) {
  return text.replace(/\s+/g, ' ').trim()
}

export function matchesInlineCaption(drawn: Element | Element[], expected: string) {
  const pieces = Array.isArray(drawn) ? drawn : [drawn]
  const owner = pieces[0]
  const tokens = expected.match(new RegExp(inline, 'g'))
  if (!tokens || !owner) return false
  const html = owner.matches('foreignObject') ? owner : owner.querySelector('foreignObject')
  if (html) {
    const copy = html.cloneNode(true)
    if (!(copy instanceof Element)) return false
    const formulas = tokens.filter(token => token.startsWith('$$'))
    let index = 0
    for (const glyph of copy.querySelectorAll('.katex')) {
      const formula = formulas[index++]
      const tex = glyph.querySelector('annotation[encoding="application/x-tex"]')
      if (!formula || (tex ? tex.textContent !== formula.slice(2, -2) : !glyph.querySelector('math'))) return false
      glyph.replaceWith(formula)
    }
    if (index !== formulas.length) return false
    for (const lineBreak of copy.querySelectorAll('br')) lineBreak.replaceWith('\n')
    for (const glyph of copy.querySelectorAll('i[class*="fa-"]')) {
      const pack = [...glyph.classList].find(name => /^fa[bdklrs]?$/.test(name))
      const icon = [...glyph.classList].find(name => name.startsWith('fa-'))
      if (!pack || !icon) return false
      glyph.replaceWith(pack + ':' + icon)
    }
    return normalize(copy.textContent ?? '') === normalize(expected)
  }
  let rest = normalize(expected)
  const glyphs = 'g[role="math"], g[transform^="scale("]'
  for (const part of pieces.flatMap(piece => piece.matches('text') ? [piece] : [...piece.querySelectorAll('text, ' + glyphs)])) {
    if (part.parentElement?.closest(glyphs)) continue
    if (part.matches('text')) {
      for (const line of svgLines(part).map(normalize)) {
        if (!rest.startsWith(line)) return false
        rest = rest.slice(line.length).trimStart()
      }
      continue
    }
    const token = new RegExp('^(?:' + inline.source + ')').exec(rest)?.[0]
    if (!token) return false
    if (part.matches('[role="math"]')) {
      if (!token.startsWith('$$') || part.getAttribute('aria-label') !== token.slice(2, -2)) return false
    } else if (token.startsWith('$$') || !part.querySelector('path, rect, circle, ellipse, polygon, polyline, line')) return false
    rest = rest.slice(token.length).trimStart()
  }
  return rest === ''
}
