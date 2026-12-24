import { add, angleOf, bend, curve, len, lerp, mix, mul, ovalPath, place, polar, roundedPath, strokePath, sub, toward, type Corner, type Point } from './geometry'

export type Shape =
  | { kind: 'path'; d: string; fill?: string; stroke?: string; width?: number; opacity?: number; transform?: string }
  | { kind: 'label'; text: string; at: Point; size: number; deg: number }

const INK = 'var(--ink)'
const LIME = 'var(--accent)'
const LINE = '#0d1108'
const SKIN = 'var(--ink)'
const SHADE = '#a5d600'
const EYE = '#fffef8'

const FISH = { w: 104, h: 60 }
const LEGS = { w: 82, h: 34 }
const HEAD = { w: 86, h: 64 }
const TAIL_TOP = 44
const GAP = 28
export const HIS_HEAD_BELOW_CENTRE = FISH.h + GAP / 2 + 12

const line = (points: Point[], width = 3.2): Shape => ({ kind: 'path', d: strokePath(points), stroke: INK, width })
const mark = (points: Point[], width: number): Shape => ({ kind: 'path', d: strokePath(points), stroke: LINE, width })
const oval = (at: Point, rx: number, ry = rx): Shape => ({ kind: 'path', d: ovalPath(at, rx, ry), fill: LINE })
const hand = (at: Point): Shape => ({ kind: 'path', d: ovalPath(at, 6), fill: SKIN, stroke: INK, width: 3 })
export const pulseRing = (at: Point, u: number): Shape => ({ kind: 'path', d: ovalPath(at, 7 + 20 * u), stroke: LIME, width: 3.4 * (1 - u) })
const label = (text: string, at: Point, size: number, deg: number): Shape => ({ kind: 'label', text, at: [at[0], at[1]], size, deg })
const node = (corners: Corner[], at: Point, deg: number, fill: string, radius = 6): Shape => ({
  kind: 'path',
  d: roundedPath(corners.map(([x, y, r]): Corner => [...place([x, y], at, deg), r]), radius),
  fill,
  stroke: LINE,
  width: 2.4,
})
const box = (w: number, h: number): Corner[] => [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]]
const arrowhead = (tip: Point, deg: number, size: number, fill = INK): Shape => ({
  kind: 'path',
  d: roundedPath(([[0, 0], [-14 * size, -7.4 * size], [-11 * size, 0, 1], [-14 * size, 7.4 * size]] as Corner[]).map(([x, y, r]): Corner => [...place([x, y], tip, deg), r]), 1.6),
  fill,
  stroke: fill,
  width: 1,
})

function edge(from: Point, to: Point, reversed: number, selected: number): Shape[] {
  const deg = angleOf(sub(to, from))
  const glow = (width: number, opacity: number): Shape => ({ kind: 'path', d: strokePath([from, to]), stroke: LIME, width, opacity })
  return [
    ...(selected > 0 ? [glow(11, 0.45 * selected), glow(6.5, 0.9 * selected)] : []),
    line([from, to]),
    reversed < 0.5 ? arrowhead(to, deg, 0.95 * (1 - reversed * 2)) : arrowhead(from, deg + 180, 0.95 * (reversed * 2 - 1)),
  ]
}

export type Foot = [x: number, y: number, deg: number]

export interface HisPose {
  centre: Point
  deg: number
  feet: [near: Foot, far: Foot]
  legs: number
  eye: number
  fins: number
  look: Point
  mouth: number
  crest: number
  fin: number
  bulge: number
  blink: boolean
  selected: number
  reversed: number
  fishTilt: number
  legsTilt: number
  fishLag: Point
  legsLag: Point
  uprightLabels: boolean
}

export function drawHim(p: HisPose): Shape[] {
  const out: Shape[] = []
  const body = (x: number, y: number) => place([x, y], p.centre, p.deg)
  const fishAt = add(body(0, -GAP / 2 - FISH.h / 2), p.fishLag)
  const legsAt = add(body(0, GAP / 2 + LEGS.h / 2), p.legsLag)
  const fishDeg = p.deg + p.fishTilt
  const legsDeg = p.deg + p.legsTilt
  const fish = (x: number, y: number) => place([x, y], fishAt, fishDeg)
  const legs = (x: number, y: number) => place([x, y], legsAt, legsDeg)

  if (p.legs > 0.03) {
    const [near, far] = p.feet
    for (const [[x, y, deg], hip] of [[far, -15], [near, 17]] as [Foot, number][]) {
      const top = legs(hip, LEGS.h / 2 - 2)
      const bone = 35 * Math.max(0.3, p.legs)
      const [knee, ankle] = bend(top, mix(top, body(x, y), p.legs), bone, bone, -1)
      const toe = polar(deg + p.deg, 17 * Math.min(1, p.legs))
      out.push(line([top, knee, toward(ankle, knee, 5), ankle, add(ankle, mul(toe, 0.75))], 3.4))
      out.push(arrowhead(add(ankle, mul(toe, 1.25)), deg + p.deg, 1.05))
    }
  }

  if (p.fins > 0.05) {
    for (const [x, tall] of [[-26, 0], [-8, 5], [10, 0]]) {
      out.push(node([[x - 8, -FISH.h / 2 + 2], [x - 13 - p.crest * 3, -FISH.h / 2 - (13 + tall) * p.fins * (1 + p.crest * 0.5)], [x + 9, -FISH.h / 2 + 2]], fishAt, fishDeg, SHADE, 2.4))
    }
  }

  const [w, h, m] = [FISH.w / 2, FISH.h / 2, p.mouth]
  const profile: Corner[] = [[-w, -h], [w - 6, -h], [w + 5, -h * 0.42 - 5 * m], [w + 5, 1 - 13 * m, 5], [w - 12 - 14 * m, 4 + 3 * m, 2], [w + 3 - 3 * m, 8 + 15 * m, 5], [w - 3 - 6 * m, h], [-w, h]]
  out.push(node(profile, fishAt, fishDeg, LIME, 9))
  out.push(label('fish', fish(-15, 4), 18, p.uprightLabels ? 0 : p.fishTilt))
  if (p.eye > 0.04) {
    const at = fish(21, -15)
    const r = 12.5 * p.eye * p.bulge
    out.push({ kind: 'path', d: ovalPath(at, r), fill: EYE, stroke: LINE, width: 2.4 })
    if (p.blink) out.push(mark([add(at, polar(fishDeg, -r)), add(at, polar(fishDeg, r))], 2.8))
    else out.push(oval(add(at, mul(p.look, r * 0.5)), (4.4 * Math.min(1, p.eye)) / Math.sqrt(p.bulge)))
  }
  if (p.fins > 0.05) out.push(node([[0, -5], [23 * p.fins, -10 * p.fins], [27 * p.fins, 2], [20 * p.fins, 9 * p.fins], [0, 5]], fish(16, h - 9), fishDeg + p.fin, SHADE, 4))

  out.push(...edge(fish(0, h), legs(0, -LEGS.h / 2), p.reversed, p.selected))
  out.push(node(box(LEGS.w, LEGS.h), legsAt, legsDeg, SKIN, 5))
  out.push(label('human', legs(0, 0), 16, p.uprightLabels ? 0 : p.legsTilt))
  return out
}

export interface Trident {
  deg: number
  shaft: number
  size?: number
}

function drawTrident(at: Point, { deg, shaft, size = 1 }: Trident): Shape[] {
  if (size < 0.05) return []
  const on = (x: number, y: number) => place([x * size, y * size], at, deg)
  const out = [line([on(-shaft, 0), on(58, 0)], 3.8)]
  for (const side of [1, -1]) {
    out.push(line(curve([on(20, 0), on(28, side * 5), on(33, side * 15), on(40, side * 18), on(50, side * 18)]), 3.8))
    out.push(arrowhead(on(60, side * 18), deg, size * 1.05, LIME))
  }
  return [...out, arrowhead(on(72, 0), deg, size * 1.15, LIME)]
}

export interface HerPose {
  centre: Point
  deg: number
  grow: number
  hands: [near: Point, far: Point]
  elbows: [near: number, far: number]
  tail: [number, number, number]
  headTilt: number
  tailTilt: number
  headLag: Point
  tailLag: Point
  sway: number
  look: Point
  brow: number
  smile: number
  mouth: number
  eyes: 'open' | 'shut' | 'wink'
  trident?: Trident
  selected: number
  reversed: number
}

export function drawHer(p: HerPose): Shape[] {
  const out: Shape[] = []
  const body = (x: number, y: number) => place([x, y], p.centre, p.deg)
  const headAt = add(body(0, -GAP / 2 - HEAD.h / 2), p.headLag)
  const tailAt = add(body(0, GAP / 2 + TAIL_TOP / 2), p.tailLag)
  const headDeg = p.deg + p.headTilt
  const tailDeg = p.deg + p.tailTilt
  const head = (x: number, y: number) => place([x, y], headAt, headDeg)
  const tail = (x: number, y: number) => place([x, y], tailAt, tailDeg)
  const [w, top] = [HEAD.w / 2, HEAD.h / 2]
  const grown = p.grow > 0.05

  if (grown) {
    for (const [side, count] of [[-1, 4], [1, 3]]) {
      for (let i = 0; i < count; i++) {
        const left = side < 0
        const out1 = left ? 5 + i * 5.4 : 4 + i * 5
        const long = (left ? 24 + i * 7 + (i % 2) * 5 : 14 + i * 7) * p.grow
        const root = left ? 6 - i * 7 : 8 + i * 7
        out.push(line(curve([
          head(root, 1 - top),
          head(root + side * 14, -top - (9 + i * 1.6) * p.grow),
          head(side * (w + out1 * 0.5), -top - 2 + i),
          head(side * (w + out1) + p.sway * 0.5, -4),
          head(side * (w + out1 - 3) + p.sway * 1.1, long * 0.55),
          head(side * (w + out1 + 3) + p.sway * 1.7, long),
          head(side * (w + out1 + 11) + p.sway * 2, long + 5),
        ]), 3.4))
      }
    }
  }

  const arm = (to: Point, side: 1 | -1, elbow: number) => {
    const shoulder = head(side * (w - 2), 14)
    const bone = Math.max(25, len(sub(to, shoulder)) / 2 + 0.5)
    const [joint, end] = bend(shoulder, mix(shoulder, to, p.grow), bone, bone, elbow)
    return { sleeve: line(curve([shoulder, joint, end]), 3.4), end }
  }
  if (grown) {
    const far = arm(p.hands[1], -1, p.elbows[1])
    out.push(far.sleeve, hand(far.end))
  }

  if (grown) {
    const [a1, a2, a3] = p.tail
    const g = p.grow
    const start = tail(-2, TAIL_TOP / 2 + 4)
    const joint = add(start, polar(a1, 22 * g))
    const fluke = add(joint, polar(a2, 22 * g))
    for (const side of [1, -1]) out.push(node([[0, 0, 2], [16 * g, side * 4 * g, 3], [34 * g, side * 27 * g, 3], [13 * g, side * 19 * g, 6]], fluke, a3, LIME, 4))
    out.push(node([[-13 * g, -8 * g], [12 * g, -5.6 * g], [12 * g, 5.6 * g], [-13 * g, 8 * g]], add(joint, polar(a2, 11 * g)), a2, LIME, 4))
    out.push(node([[-14 * g, -13 * g], [13 * g, -9 * g], [13 * g, 9 * g], [-14 * g, 13 * g]], add(start, polar(a1, 11 * g)), a1, LIME, 5))
  }
  out.push(node([[-41, -TAIL_TOP / 2], [41, -TAIL_TOP / 2], [20, TAIL_TOP / 2], [-20, TAIL_TOP / 2]], tailAt, tailDeg, LIME, 7))
  out.push(label('fish', tail(0, -3), 17, tailDeg))
  out.push(...edge(head(0, top), tail(0, -TAIL_TOP / 2), p.reversed, p.selected))

  out.push(node(box(HEAD.w, HEAD.h), headAt, headDeg, SKIN, 8))
  if (grown) {
    out.push(mark(curve([head(8, 1 - top), head(-6, 11 * p.grow - top), head(-26, 15 * p.grow - top), head(1 - w, 24 * p.grow - top)]), 3))
    out.push(mark(curve([head(8, 1 - top), head(18, 9 * p.grow - top), head(30, 12 * p.grow - top), head(w - 1, 20 * p.grow - top)]), 3))
  }
  out.push(label('human', head(0, 19), 16, headDeg))

  if (p.grow > 0.4) {
    const [lx, ly] = p.look
    for (const x of [-11, 13]) {
      const closed = p.eyes === 'shut' || (p.eyes === 'wink' && x > 0)
      out.push(closed ? mark([head(x - 5 + lx, -4), head(x + lx, -6), head(x + 5 + lx, -4)], 2.6) : oval(head(x + lx, ly - 5), 3, 4.4))
      const slant = Math.sign(x) * p.brow * 2.4
      if (p.brow) out.push(mark([head(x - 6 + lx * 0.6, slant - 15), head(x + 6 + lx * 0.6, -slant - 15)], 3))
    }
    if (p.mouth > 0.1) out.push(oval(head(1 + lx, 6.4), 4.2, 2 + 2.6 * p.mouth))
    else out.push(mark(curve([head(lx - 5, 5), head(lx + 1, 5 + 3.4 * p.smile), head(lx + 7, 5)]), 2.6))
  }

  if (grown) {
    const near = arm(p.hands[0], 1, p.elbows[0])
    if (p.trident) out.push(...drawTrident(near.end, p.trident))
    out.push(near.sleeve, hand(near.end))
  }
  return out
}

const TOOLBAR_SCALE = 1.4
const TOOLBAR_ICONS = {
  arrow: 'M5 12h14M12 5l7 7-7 7',
  reverse: 'M8 3 4 7l4 4M4 7h16M16 21l4-4-4-4M20 17H4',
  edit: 'M21.17 6.81a1 1 0 0 0-3.98-3.98L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5zM15 5l4 4',
  trash: 'M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2',
}
export const REVERSE_BUTTON: Point = [-24.4 * TOOLBAR_SCALE, 9 * TOOLBAR_SCALE]

export function drawToolbar(at: Point, size: number, press: number, deg = 0): Shape[] {
  if (size <= 0.02) return []
  const transform = `translate(${at[0].toFixed(1)} ${at[1].toFixed(1)}) rotate(${deg.toFixed(1)}) scale(${(size * TOOLBAR_SCALE).toFixed(3)})`
  const pressed = press > 0.6
  const out: Shape[] = [{ kind: 'path', d: roundedPath(box(160, 38), 10), fill: '#20271A', stroke: '#3C4A25', width: 1.6, transform }]
  Object.entries(TOOLBAR_ICONS).forEach(([id, d], i) => {
    const x = i * 38.6 - 58
    const active = id === 'reverse' && press > 0
    if (active) out.push({ kind: 'path', d: roundedPath([[x - 16, -15], [x + 16, -15], [x + 16, 15], [x - 16, 15]], 7), fill: pressed ? LIME : '#3C4A25', transform })
    out.push({ kind: 'path', d, stroke: active && pressed ? '#20271A' : '#D6DDCD', width: 2, transform: `${transform} translate(${x - 9.6} -9.6) scale(0.8)` })
  })
  return out
}

export const landingTicks = (at: Point, reach: number, u: number): Shape[] =>
  u <= 0 || u >= 1
    ? []
    : [-1, 1].map((side) => line([add(at, [side * (reach + 8 * u), -4]), add(at, [side * (reach + 8 + 16 * u), -11 - 6 * u])], lerp(3.6, 0.6, u)))
