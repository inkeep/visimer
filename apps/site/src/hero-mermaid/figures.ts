import { add, angleOf, bend, clamp, curve, len, lerp, mix, mul, ovalPath, place, polar, roundedPath, strokePath, sub, toward, type Corner, type Point } from './geometry'

export type Shape =
  | { kind: 'path'; d: string; fill?: string; stroke?: string; width?: number; opacity?: number; transform?: string }
  | { kind: 'label'; text: string; at: Point; size: number; deg: number }

export const INK = 'var(--ink)'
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

export interface Typing {
  text: string
  editing: boolean
}

const LETTER_WIDTHS: Record<string, number> = { f: 0.36, i: 0.27, m: 0.9 }
const widthOf = (text: string, size: number) => [...text].reduce((sum, letter) => sum + (LETTER_WIDTHS[letter] ?? 0.58), 0) * size

function editableLabel({ text, editing }: Typing, at: Point, size: number, deg: number): Shape[] {
  if (!editing) return [label(text, at, size, deg)]
  const end = at[0] + widthOf(text, size) / 2 + 2
  return [
    { ...node(box(66, 26), at, 0, EYE, 5), stroke: '#6f8f00' } as Shape,
    ...(text ? [label(text, at, size, 0)] : []),
    mark([[end, at[1] - 8], [end, at[1] + 8]], 2),
  ]
}

export type Mood = 'happy' | 'delighted' | 'surprised' | 'curious'

interface Face {
  look: Point
  mood: Mood
  eyes: 'open' | 'shut' | 'wink'
}

const MOODS: Record<Mood, { eye: Point; raisedBrows: boolean; mouth: 'smile' | 'grin' | 'gasp' }> = {
  happy: { eye: [3, 4.4], raisedBrows: false, mouth: 'smile' },
  delighted: { eye: [3.2, 4.8], raisedBrows: false, mouth: 'grin' },
  surprised: { eye: [3.7, 5.4], raisedBrows: true, mouth: 'gasp' },
  curious: { eye: [3.7, 5.4], raisedBrows: false, mouth: 'smile' },
}

function drawFace(on: (x: number, y: number) => Point, { look: [lx, ly], mood, eyes }: Face): Shape[] {
  const { eye, raisedBrows, mouth } = MOODS[mood]
  const out: Shape[] = []
  for (const x of [-11, 13]) {
    const closed = eyes === 'shut' || (eyes === 'wink' && x > 0)
    out.push(closed ? mark([on(x - 5 + lx, -3), on(x + lx, -6), on(x + 5 + lx, -3)], 2.6) : oval(on(x + lx, ly - 4), eye[0], eye[1]))
    if (raisedBrows) out.push(mark(curve([on(x - 5 + lx * 0.6, -13), on(x + lx * 0.6, -15.6), on(x + 5 + lx * 0.6, -13)]), 2.4))
  }
  const c = lx + 1
  if (mouth === 'gasp') out.push(oval(on(c, 7.4), 3.4, 4))
  if (mouth === 'smile') out.push(mark(curve([on(c - 6.5, 4.6), on(c, 9), on(c + 6.5, 4.6)]), 2.6))
  if (mouth === 'grin') out.push({ kind: 'path', d: roundedPath([[c - 7.5, 3.6], [c + 7.5, 3.6], [c + 5, 10.2, 5], [c - 5, 10.2, 5]].map(([x, y, r]): Corner => [...on(x, y), r]), 1.6), fill: LINE })
  return out
}

function drawArm(shoulder: Point, to: Point, elbow: number, grow = 1) {
  const bone = Math.max(25, len(sub(to, shoulder)) / 2 + 0.5)
  const [joint, end] = bend(shoulder, mix(shoulder, to, grow), bone, bone, elbow)
  return { sleeve: line(curve([shoulder, joint, end]), 3.4), end }
}

function drawTail(start: Point, [a1, a2, a3]: [number, number, number], g: number, long: number): Shape[] {
  const joint = add(start, polar(a1, 22 * g * long))
  const fluke = add(joint, polar(a2, 22 * g * long))
  return [
    ...[1, -1].map((side) => node([[0, 0, 2], [16 * g, side * 4 * g, 3], [34 * g, side * 27 * g, 3], [13 * g, side * 19 * g, 6]], fluke, a3, LIME, 4)),
    node([[-13 * g * long, -8 * g], [12 * g * long, -5.6 * g], [12 * g * long, 5.6 * g], [-13 * g * long, 8 * g]], add(joint, polar(a2, 11 * g * long)), a2, LIME, 4),
    node([[-14 * g * long, -13 * g], [13 * g * long, -9 * g], [13 * g * long, 9 * g], [-14 * g * long, 13 * g]], add(start, polar(a1, 11 * g * long)), a1, LIME, 5),
  ]
}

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
  look: Point
  mouth: number
  blink: boolean
  bottom: 'fish' | 'human'
  topLabel: Typing
  bottomLabel: Typing
  bottomSize: number
  feet: [near: Foot, far: Foot]
  tail: [number, number, number]
  legs: number
  eye: number
  fins: number
  crest: number
  fin: number
  bulge: number
  topTilt: number
  bottomTilt: number
  formed: number
}

export function drawHim(p: HisPose): Shape[] {
  const out: Shape[] = []
  const body = (x: number, y: number) => place([x, y], p.centre, p.deg)
  const isTail = p.bottom === 'fish'
  const topHeight = lerp(TAIL_TOP, FISH.h, p.formed)
  const bottomHeight = isTail ? TAIL_TOP : lerp(HEAD.h, LEGS.h, p.formed)
  const topAt = body(0, -GAP / 2 - topHeight / 2)
  const bottomAt = body(0, GAP / 2 + bottomHeight / 2)
  const topDeg = p.deg + p.topTilt
  const bottomDeg = p.deg + p.bottomTilt
  const top = (x: number, y: number) => place([x, y], topAt, topDeg)
  const bottom = (x: number, y: number) => place([x * p.bottomSize, y * p.bottomSize], bottomAt, bottomDeg)
  const sized = (corners: Corner[], size: number) => corners.map(([x, y, r]): Corner => [x * size, y * size, r])
  const lying = Math.abs(p.deg) > 45

  if (isTail) out.push(...drawTail(bottom(-2, TAIL_TOP / 2 + 4), p.tail, p.bottomSize, 1.2))
  else if (p.legs > 0.03) {
    const [near, far] = p.feet
    for (const [[x, y, deg], hip] of [[far, -15], [near, 17]] as [Foot, number][]) {
      const start = bottom(hip, bottomHeight / 2 - 2)
      const bone = 35 * Math.max(0.3, p.legs)
      const [knee, ankle] = bend(start, mix(start, body(x, y), p.legs), bone, bone, -1)
      const toe = polar(deg + p.deg, 17 * Math.min(1, p.legs))
      out.push(line([start, knee, toward(ankle, knee, 5), ankle, add(ankle, mul(toe, 0.75))], 3.4))
      out.push(arrowhead(add(ankle, mul(toe, 1.25)), deg + p.deg, 1.05))
    }
  }

  const [w, h, m] = [FISH.w / 2, FISH.h / 2, p.mouth]
  if (p.fins > 0.05) {
    for (const [x, tall] of [[-26, 0], [-8, 5], [10, 0]]) {
      out.push(node([[x - 8, 2 - h], [x - 13 - p.crest * 3, -h - (13 + tall) * p.fins * (1 + p.crest * 0.5)], [x + 9, 2 - h]], topAt, topDeg, SHADE, 2.4))
    }
  }
  const profile: Corner[] = [[-w, -h], [w - 6, -h], [w + 5, -h * 0.42 - 5 * m], [w + 5, 1 - 13 * m, 5], [w - 12 - 14 * m, 4 + 3 * m, 2], [w + 3 - 3 * m, 8 + 15 * m, 5], [w - 3 - 6 * m, h], [-w, h]]
  const herTail: Corner[] = [[-20, -22], [20, -22], [25.3, -10], [30, 0, 5], [31, 2, 2], [34, 9, 5], [41, 22], [-41, 22]]
  const corners = profile.map(([x, y, r = 9], i): Corner => [lerp(herTail[i][0], x, p.formed), lerp(herTail[i][1], y, p.formed), lerp(herTail[i][2] ?? 7, r, clamp(p.formed))])
  out.push(node(corners, topAt, topDeg, LIME))
  out.push(...editableLabel(p.topLabel, top(lerp(0, -15, p.formed), lerp(3, 4, p.formed)), lerp(17, 18, p.formed), lying ? 0 : topDeg))
  if (p.eye > 0.04) {
    const at = top(21, -15)
    const r = 12.5 * p.eye * p.bulge
    out.push({ kind: 'path', d: ovalPath(at, r), fill: EYE, stroke: LINE, width: 2.4 })
    if (p.blink) out.push(mark([add(at, polar(topDeg, -r)), add(at, polar(topDeg, r))], 2.8))
    else out.push(oval(add(at, mul(p.look, r * 0.5)), (4.4 * Math.min(1, p.eye)) / Math.sqrt(p.bulge)))
  }
  if (p.fins > 0.05) out.push(node([[0, -5], [23 * p.fins, -10 * p.fins], [27 * p.fins, 2], [20 * p.fins, 9 * p.fins], [0, 5]], top(16, h - 9), topDeg + p.fin, SHADE, 4))

  out.push(...edge(top(0, topHeight / 2), bottom(0, -bottomHeight / 2), 0, 0))
  if (isTail) {
    out.push(node(sized([[-41, -TAIL_TOP / 2], [41, -TAIL_TOP / 2], [20, TAIL_TOP / 2], [-20, TAIL_TOP / 2]], p.bottomSize), bottomAt, bottomDeg, LIME, 7))
    out.push(...editableLabel(p.bottomLabel, bottom(0, -3), 17, lying ? 0 : bottomDeg))
  } else {
    out.push(node(sized(box(lerp(HEAD.w, LEGS.w, p.formed), bottomHeight), p.bottomSize), bottomAt, bottomDeg, SKIN, lerp(8, 5, clamp(p.formed))))
    out.push(...editableLabel(p.bottomLabel, bottom(0, lerp(-19, 0, p.formed)), 16, bottomDeg))
  }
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

export interface HerPose extends Face {
  centre: Point
  deg: number
  grow: number
  hands: [near: Point, far: Point]
  elbows: [near: number, far: number]
  tail: [number, number, number]
  tailLength: number
  headTilt: number
  tailTilt: number
  headLag: Point
  tailLag: Point
  sway: number
  trident?: Trident
  tridentHand?: 'near' | 'far'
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
  const readable = (deg: number) => (Math.abs(deg) > 90 ? deg - 180 : deg)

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

  const arm = (to: Point, side: 1 | -1, elbow: number) => drawArm(head(side * (w - 2), 14), to, elbow, p.grow)
  if (grown) {
    const far = arm(p.hands[1], -1, p.elbows[1])
    if (p.trident && p.tridentHand === 'far') out.push(...drawTrident(far.end, p.trident))
    out.push(far.sleeve, hand(far.end))
  }

  if (grown) out.push(...drawTail(tail(-2, TAIL_TOP / 2 + 4), p.tail, p.grow, p.tailLength))
  out.push(node([[-41, -TAIL_TOP / 2], [41, -TAIL_TOP / 2], [20, TAIL_TOP / 2], [-20, TAIL_TOP / 2]], tailAt, tailDeg, LIME, 7))
  out.push(...edge(head(0, top), tail(0, -TAIL_TOP / 2), p.reversed, p.selected))
  out.push(label('fish', tail(0, -3), 17, readable(tailDeg)))

  out.push(node(box(HEAD.w, HEAD.h), headAt, headDeg, SKIN, 8))
  if (grown) {
    out.push(mark(curve([head(8, 1 - top), head(-6, 11 * p.grow - top), head(-26, 15 * p.grow - top), head(1 - w, 24 * p.grow - top)]), 3))
    out.push(mark(curve([head(8, 1 - top), head(18, 9 * p.grow - top), head(30, 12 * p.grow - top), head(w - 1, 20 * p.grow - top)]), 3))
  }
  out.push(label('human', head(0, 19), 16, readable(headDeg)))

  if (p.grow > 0.4) out.push(...drawFace(head, p))

  if (grown) {
    const near = arm(p.hands[0], 1, p.elbows[0])
    if (p.trident && p.tridentHand !== 'far') out.push(...drawTrident(near.end, p.trident))
    out.push(near.sleeve, hand(near.end))
  }
  return out
}

export function drawCursor([x, y]: Point, size: number): Shape[] {
  if (size <= 0.02) return []
  const transform = `translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${(size * 1.15).toFixed(3)})`
  return [{ kind: 'path', d: 'M0 0V22L5.8 16.6L9.6 25.4L13.6 23.6L9.9 15.1H17.6Z', fill: '#ffffff', stroke: LINE, width: 1.8, transform }]
}

const TOOLBAR_SCALE = 1.4
const TOOLBAR_ICONS = {
  arrow: 'M5 12h14M12 5l7 7-7 7',
  reverse: 'M8 3 4 7l4 4M4 7h16M16 21l4-4-4-4M20 17H4',
  edit: 'M21.17 6.81a1 1 0 0 0-3.98-3.98L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5zM15 5l4 4',
  trash: 'M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2',
}

export function drawToolbar(at: Point, size: number, press: number): Shape[] {
  if (size <= 0.02) return []
  const transform = `translate(${at[0].toFixed(1)} ${at[1].toFixed(1)}) scale(${(size * TOOLBAR_SCALE).toFixed(3)})`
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
