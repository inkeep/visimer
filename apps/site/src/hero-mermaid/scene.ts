import { CHASE_SECONDS, REVERSE_SECONDS, SITS_DOWN_AT, SWAT_SECONDS, type Act } from './acts'
import { drawHer, drawHim, drawToolbar, HIS_HEAD_BELOW_CENTRE, landingTicks, pulseRing, REVERSE_BUTTON, type Foot, type HerPose, type HisPose, type Shape } from './figures'
import { add, clamp, ease, hump, keyframes, lerp, mix, mod, mul, path, ring, rotate, span, spring, sub, type Point } from './geometry'

export const STAGE = { width: 900, height: 440, ledge: 320, cliff: 744 }
const { ledge, cliff } = STAGE

export interface Frame {
  behindLedge: Shape[]
  front: Shape[]
}

const HIS_MARK = 520
const HER_MARK = 344
const SEAT: Point = [664, ledge - 67]
const HIS_HEIGHT = -119
const HER_HEIGHT = -92

const T = { legs: 0.5, grow: 1.1, look: 1.7, reach: 2.1, select: 2.42, press: 2.98, swap: 3.14, turn: 3.42, headstand: 3.9, flee: 4.48, over: 6.16, sit: SITS_DOWN_AT }
const TOOLBAR: Point = [530, ledge - 256]

type Hop = [start: number, end: number, from: number, to: number, height: number]
const HIS_HOPS: Hop[] = [
  [T.flee, T.flee + 0.36, HIS_MARK, 584, 40],
  [T.flee + 0.36, T.flee + 0.7, 584, 650, 42],
  [T.flee + 0.7, T.flee + 1.04, 650, 720, 44],
  [T.flee + 1.04, T.flee + 1.72, 720, 812, 52],
]
const HER_HOPS: Hop[] = [
  [T.flee + 0.28, T.flee + 0.64, HER_MARK, 430, 30],
  [T.flee + 0.64, T.flee + 0.98, 430, 520, 32],
  [T.flee + 0.98, T.flee + 1.3, 520, 604, 30],
  [T.flee + 1.3, T.flee + 1.6, 604, 654, 18],
]
const hopAt = (hops: Hop[], t: number) => {
  const hop = hops.find(([start, end]) => t >= start && t < end)
  if (!hop) return null
  const [start, end, from, to, height] = hop
  const u = (t - start) / (end - start)
  return { u, x: lerp(from, to, u), lift: 4 * height * u * (1 - u) }
}

function hisCentre(t: number): Point | null {
  if (t < T.turn) {
    const settle = t < T.legs ? 0 : 9 * Math.exp(-(t - T.legs) * 7) * Math.sin((t - T.legs) * 22)
    return [HIS_MARK, ledge + HIS_HEIGHT - settle - 26 * hump(t, T.turn - 0.02, T.turn + 0.3)]
  }
  const onHead = ledge - HIS_HEAD_BELOW_CENTRE
  if (t < T.headstand) {
    const u = span(t, T.turn, 0.34)
    return [HIS_MARK, lerp(ledge + HIS_HEIGHT, onHead, ease.inOut(u)) - 46 * Math.sin(u * Math.PI) + 8 * ring(t, T.turn + 0.34, 4.5, 9)]
  }
  if (t < T.flee) return [HIS_MARK, onHead]
  const hop = hopAt(HIS_HOPS, t)
  if (!hop) return null
  const fall = hop.x > cliff ? 1248 * Math.max(0, hop.u - 0.42) ** 2 : 0
  return [hop.x, onHead - hop.lift + fall]
}

function herCentre(t: number): Point {
  const hop = hopAt(HER_HOPS, t)
  if (hop) return [hop.x, ledge + HER_HEIGHT - hop.lift]
  if (t < T.flee + 0.28) return [HER_MARK, ledge + HER_HEIGHT - 9 * ring(t, T.grow, 3.4, 7)]
  if (t < T.sit) return [654, ledge + HER_HEIGHT + 5 * ring(t, T.flee + 1.6, 4, 8)]
  const u = span(t, T.sit, 0.4)
  return [lerp(654, SEAT[0], ease.inOut(u)), lerp(ledge + HER_HEIGHT, SEAT[1], ease.inOut(u)) - 30 * Math.sin(u * Math.PI)]
}

const running = (phase: number): Foot => {
  const a = phase * 2 * Math.PI
  return [Math.cos(a) * 26, 84 + Math.sin(a) * 20, 6 + Math.sin(a) * 34]
}

const himStanding: HisPose = {
  centre: [HIS_MARK, ledge + HIS_HEIGHT], deg: 0, feet: [[18, 114, 0], [-17, 114, 0]], legs: 1, eye: 1, fins: 1, look: [0.45, 0.1], mouth: 0.12, crest: 0, fin: 40,
  bulge: 1, blink: false, selected: 0, reversed: 0, fishTilt: 0, legsTilt: 0, fishLag: [0, 0], legsLag: [0, 0], uprightLabels: false,
}

function hisPose(t: number, centre: Point): HisPose {
  const before = hisCentre(t - 0.06) ?? centre
  const lag = mul(sub(before, centre), 0.6)
  const upsideDown = t > T.turn + 0.2
  const pose: HisPose = {
    ...himStanding,
    centre,
    deg: 180 * ease.overshoot(span(t, T.turn, 0.42)),
    legs: clamp(spring(t, T.legs, 16, 8), 0, 1.12),
    eye: Math.max(0, spring(t, T.legs + 0.12, 17)),
    fins: Math.max(0, spring(t, T.legs + 0.2, 17)),
    fishLag: upsideDown ? [0, 0] : lag,
    legsLag: upsideDown ? lag : [0, 0],
    fishTilt: 1.4 * Math.sin(t * 5),
  }
  if (t < T.look) {
    if (t < 0.95) return pose
    const dance = Math.sin(t * 9)
    return { ...pose, fishTilt: pose.fishTilt + dance * 4, fin: 40 + dance * 16, legsTilt: -dance * 2.4 }
  }
  if (t < T.select) return { ...pose, look: [lerp(0.45, -0.85, span(t, T.look + 0.16, 0.1)), 0.05] }
  if (t < T.turn) return { ...pose, look: [t < T.swap ? -0.2 : 0, 0.9], bulge: 1.16, mouth: 0.3, selected: span(t, T.select, 0.08), reversed: span(t, T.swap, 0.12) }

  const settle = span(t, T.turn + 0.25, 0.25)
  const kicking = t > T.flee - 0.16
  const dangle = Math.sin(t * 6) * 5
  return {
    ...pose,
    reversed: 1,
    selected: 1 - span(t, T.turn, 0.2),
    bulge: 1.24,
    mouth: t < T.headstand ? 0.3 : 0.9,
    crest: 0.5,
    uprightLabels: true,
    look: t < T.flee - 0.3 ? [0, -0.1] : [-0.7, -0.2],
    blink: t > T.headstand + 0.2 && t < T.headstand + 0.3,
    feet: kicking
      ? [running(t * 3.4), running(t * 3.4 + 0.5)]
      : [[lerp(18, 26, settle) + dangle, lerp(114, 96, settle), lerp(0, 38, settle)], [lerp(-17, -20, settle) + dangle * 0.8, lerp(114, 88, settle), lerp(0, 50, settle)]],
    legsTilt: kicking ? Math.sin(t * 21) * 5 : dangle * 0.8,
    fin: kicking ? 60 + Math.sin(t * 40) * 32 : 72,
  }
}

const herStanding = (centre: Point): HerPose => ({
  centre, deg: 0, grow: 1, hands: [add(centre, [56, 2]), add(centre, [-56, 2])], elbows: [-1, 1], tail: [104, 158, 214],
  headTilt: 0, tailTilt: 0, headLag: [0, 0], tailLag: [0, 0], sway: 0, look: [0, 0], brow: 0, smile: 0.4, mouth: 0, eyes: 'open', selected: 0, reversed: 0,
})

const SEATED = { tail: [172, 180, 206] as const, tailTilt: 48, tailLag: [-14, 0] as Point, nearHand: [78, -4] as Point, farHand: [-52, 30] as Point, tridentDeg: -88, shaft: 62 }

function seatedPose(seated: number, gaze: Point): HerPose {
  const flick = 16 * Math.sin(seated * 2.1) + 26 * hump(mod(seated, 5.3), 2.6, 3.1)
  const breath = Math.sin(seated * 1.9)
  const centre = add(SEAT, [0, breath * 0.8])
  const blinking = mod(seated + 1.4, 3.9) < 0.13
  return {
    ...herStanding(centre),
    hands: [add(SEAT, SEATED.nearHand), add(SEAT, SEATED.farHand)],
    tail: [SEATED.tail[0], SEATED.tail[1] + flick * 0.3, SEATED.tail[2] + flick],
    tailTilt: SEATED.tailTilt,
    tailLag: SEATED.tailLag,
    headTilt: Math.sin(seated * 1.1) * 1.8 + gaze[0] * 0.5,
    sway: Math.sin(seated * 1.9 + 0.8) * 1.6,
    look: gaze,
    smile: 1,
    eyes: seated > 0.75 && seated < 1.05 ? 'wink' : blinking ? 'shut' : 'open',
    trident: { deg: SEATED.tridentDeg, shaft: SEATED.shaft },
  }
}

function herPose(t: number, gaze: Point): HerPose {
  const centre = herCentre(t)
  const past = sub(herCentre(t - 0.055), centre)
  const pose: HerPose = {
    ...herStanding(centre),
    grow: clamp(spring(t, T.grow, 14, 8), 0, 1.1),
    headLag: mul(past, 0.5),
    sway: clamp((herCentre(t - 0.1)[0] - centre[0]) * 0.16, -9, 9),
  }
  if (t < T.look) return t < T.look - 0.25 ? pose : { ...pose, look: [5, 1], headTilt: 3 }
  if (t < T.turn + 0.1) {
    const reversing = t >= T.reach
    const picking = t < T.select + 0.2
    const button = add(TOOLBAR, REVERSE_BUTTON)
    const arrow: Point = [HIS_MARK, ledge + HIS_HEIGHT]
    const reach = path([T.reach, add(centre, [56, 2])], [T.select, arrow, ease.inOutCubic], [T.select + 0.16, arrow], [T.press - 0.08, button, ease.inOutCubic], [T.turn - 0.1, button], [T.turn + 0.1, add(centre, [58, -14])])
    return {
      ...pose,
      hands: [reversing ? reach(t) : pose.hands[0], add(centre, [-34, -4])],
      elbows: [reversing && picking ? 1 : -1, 1],
      headTilt: reversing ? 5 : 3,
      look: reversing ? [6, picking ? 1 : -3] : [5, 1],
      brow: reversing ? 0.7 : 1,
      smile: reversing ? 0 : -0.5,
    }
  }
  if (t < T.flee + 0.1) {
    const watching = t > T.headstand
    return { ...pose, hands: [add(centre, [72, -14]), pose.hands[1]], look: [5, 1], brow: watching ? -0.6 : 0, smile: watching ? 0.2 : -0.2, trident: { deg: -90, shaft: 90, size: clamp(spring(t, T.headstand + 0.12, 14), 0, 1.1) } }
  }
  if (t < T.over) {
    const shake = Math.sin(t * 15) * 8
    const air = (ledge + HER_HEIGHT - centre[1]) / 30
    return {
      ...pose, look: [6, 0], brow: 1, mouth: 0.8, headTilt: 8, tailTilt: -5, elbows: [1, -1],
      hands: [add(centre, [64, shake - 40]), add(centre, [-44, -72 - shake])], trident: { deg: shake - 72, shaft: 44 },
      tail: [104 + air * 16, 158 - air * 26, 214 - air * 48],
    }
  }
  if (t < T.sit) {
    const stamp = 12 * Math.abs(Math.sin((t - T.over) * 17))
    return { ...pose, look: [3, 4], smile: 0.5, hands: [add(centre, [74, -6 - stamp]), add(centre, [-52, 0])], trident: { deg: -90, shaft: 82 } }
  }
  const u = span(t, T.sit, 0.4)
  const seat = seatedPose(t - T.sit, mul(gaze, span(t, CHASE_SECONDS - 0.6, 0.6)))
  if (u === 1) return seat
  const [a, b, c] = seat.tail
  return {
    ...seat, centre, headLag: pose.headLag, tailTilt: SEATED.tailTilt * u, tailLag: mul(SEATED.tailLag, u),
    tail: [lerp(104, a, u), lerp(158, b, u), lerp(214, c, u)],
    hands: [add(centre, [lerp(74, 78, u), -5]), add(centre, [-52, lerp(0, SEATED.farHand[1], u)])],
    trident: { deg: lerp(-90, SEATED.tridentDeg, u), shaft: lerp(82, SEATED.shaft, u) },
  }
}

function chase(t: number, gaze: Point): Frame {
  const behindLedge: Shape[] = []
  const front: Shape[] = []
  const his = hisCentre(t)
  if (his) (t > T.flee + 1.35 ? behindLedge : front).push(...drawHim(hisPose(t, his)))
  if (t > T.select && t < T.turn + 0.1) {
    const size = t < T.turn - 0.05 ? clamp(spring(t, T.select + 0.1, 15, 11), 0, 1.08) : 1 - span(t, T.turn - 0.05, 0.12)
    front.push(...drawToolbar(TOOLBAR, size, keyframes([T.press - 0.12, 0], [T.press, 1])(t)))
    const ripple = span(t, T.select, 0.35)
    if (ripple < 1) front.push(pulseRing([HIS_MARK, ledge + HIS_HEIGHT], ripple))
  }
  front.push(...drawHer(herPose(t, gaze)))
  const landings: [time: number, x: number, reach: number][] = [
    [T.legs + 0.1, HIS_MARK, 40], [T.grow + 0.1, HER_MARK, 40], [T.turn + 0.34, HIS_MARK, 50],
    ...HIS_HOPS.slice(0, 3).map(([, end, , x]): [number, number, number] => [end, x, 46]),
    ...HER_HOPS.map(([, end, , x]): [number, number, number] => [end, x, 30]),
  ]
  for (const [time, x, reach] of landings) front.push(...landingTicks([x, ledge], reach, (t - time) / 0.24))
  return { behindLedge, front }
}

const PEEK = { x: 462, spotted: 1.75, forgiven: 2.5 }

function peekingFish(peek: number, ducked = 0): Shape[] {
  if (peek <= 0) return []
  const up = keyframes([0, 0], [0.45, 1, ease.overshoot], [PEEK.spotted + 0.22, 1], [PEEK.spotted + 0.4, 0])(peek) * (1 - ducked)
  if (up <= 0) return []
  const caught = peek > PEEK.spotted
  return drawHim({
    ...himStanding,
    centre: [PEEK.x, ledge + lerp(112, 46, up)],
    look: peek < 0.8 ? [-0.7, -0.1] : [0.9, caught ? -0.3 : 0.1],
    bulge: caught ? 1.3 : 1,
    crest: caught ? 0.8 : 0,
    fishTilt: 2 * Math.sin(peek * 6),
  })
}

function rest({ seated, peek }: Act, gaze: Point): Frame {
  const pose = seatedPose(seated, gaze)
  const behindLedge = peekingFish(peek)
  const attention = span(peek, PEEK.spotted - 0.25, 0.12) - span(peek, PEEK.forgiven + 0.3, 0.4)
  if (attention <= 0) return { behindLedge, front: drawHer(pose) }
  const cross = peek < PEEK.forgiven
  const her: HerPose = {
    ...pose,
    look: mix(gaze, [-6, 1.5], attention),
    headTilt: lerp(pose.headTilt, -5, attention),
    brow: cross ? 1 : 0,
    smile: cross ? -0.6 : 1,
    eyes: 'open',
    hands: [add(pose.hands[0], [0, -16 * hump(peek, PEEK.spotted - 0.1, PEEK.spotted + 0.16)]), pose.hands[1]],
  }
  return { behindLedge, front: [...drawHer(her), ...landingTicks([SEAT[0] + 78, ledge], 10, (peek - PEEK.spotted - 0.16) / 0.24)] }
}

const aside = (t: number, seconds: number) => 1 - span(t, 0, 0.12) + span(t, seconds - 0.4, 0.4)

const R = { press: 0.46, turn: 0.66, landed: 1.04, right: 2.6, upright: 3.02, forgiven: 3.75 }
const HER_TOOLBAR: Point = [SEAT[0] - 24, SEAT[1] - 146]
const HEADSTAND: Point = [SEAT[0], ledge - 88]

function reversed(act: Act, gaze: Point): Frame {
  const t = act.time
  const back = aside(t, REVERSE_SECONDS)
  const seat = seatedPose(act.seated, mul(gaze, back))
  const down = ease.inOut(span(t, R.turn, 0.38)) - ease.inOut(span(t, R.right, 0.42))
  const deg = 180 * ease.overshoot(span(t, R.turn, 0.42)) + 180 * ease.overshoot(span(t, R.right, 0.42))
  const lap = t < R.right ? 0 : 360
  const centre: Point = add(
    [lerp(seat.centre[0], HEADSTAND[0], down), lerp(seat.centre[1], HEADSTAND[1], down)],
    [0, 5 * ring(t, R.landed, 4, 8) + 4 * ring(t, R.upright, 4, 8) - 34 * hump(t, R.turn, R.landed) - 40 * hump(t, R.right, R.upright)],
  )
  const wave = down * 9 * Math.sin(t * 9)
  const tail = seat.tail.map((a, i) => lerp(a + lap, [284, 338, 394][i], down) + wave * (i + 1) * 0.5) as HerPose['tail']
  const steady = down > 0.98
  const cross = t > R.landed && t < R.forgiven
  const stamp = 10 * hump(t, R.upright + 0.12, R.upright + 0.34)
  const pose: HerPose = {
    ...seat, centre, deg, tail,
    tailTilt: SEATED.tailTilt * (1 - down) - wave * 0.5,
    tailLag: rotate(mul(SEATED.tailLag, 1 - down), deg),
    headTilt: seat.headTilt * (1 - down),
    hands: [add(centre, add(rotate(SEATED.nearHand, deg), [0, -stamp])), add(centre, rotate([SEATED.farHand[0] - 6 * down, SEATED.farHand[1] - 104 * down], deg))],
    elbows: [-1, 1],
    trident: { deg: lerp(SEATED.tridentDeg, -94, down), shaft: lerp(SEATED.shaft, 78, down) },
    look: mix(t < R.turn ? [-2, -3] : [0, steady ? 1 : 0], gaze, back),
    brow: t < R.landed + 0.35 ? -0.8 : cross ? 1 : 0,
    smile: t > R.forgiven ? 1 : -0.7,
    mouth: t > R.press && t < R.landed + 0.45 ? 0.9 : 0,
    eyes: t > R.landed + 0.75 && t < R.landed + 0.88 ? 'shut' : 'open',
    selected: span(t, 0, 0.08) - span(t, R.turn, 0.2),
    reversed: span(t, R.press + 0.04, 0.12) - span(t, R.right, 0.12),
  }
  const size = t < R.turn ? clamp(spring(t, 0.04, 15, 11), 0, 1.08) : 1 - span(t, R.turn, 0.12)
  const ripple = span(t, 0, 0.35)
  return {
    behindLedge: peekingFish(act.peek, span(t, 0, 0.16)),
    front: [
      ...drawHer(pose),
      ...drawToolbar(HER_TOOLBAR, size, keyframes([R.press - 0.12, 0], [R.press, 1])(t)),
      ...(ripple < 1 ? [pulseRing(seat.centre, ripple)] : []),
      ...landingTicks([centre[0], ledge], 48, (t - R.landed) / 0.24),
      ...landingTicks([centre[0], ledge], 44, (t - R.upright) / 0.24),
    ],
  }
}

const S = { glare: 0.22, jab: 0.5, planted: 1.05 }

function swat(act: Act, gaze: Point): Frame {
  const t = act.time
  const back = aside(t, SWAT_SECONDS)
  const seat = seatedPose(act.seated, mul(gaze, back))
  const jab = keyframes([S.glare, 0], [S.jab, 1, (u) => u * u], [S.jab + 0.12, 1], [S.planted, 0])(t)
  const flight = Math.max(0, t - S.jab)
  const pose: HerPose = {
    ...seat,
    look: mix(t < S.jab + 0.4 ? [lerp(-2, 3, span(t, S.jab, 0.2)), -4] : [0, 0], gaze, back),
    brow: t > 0.1 && t < S.planted ? 1 : 0,
    smile: t < S.jab ? -0.6 : 1,
    mouth: t > S.glare && t < S.jab + 0.2 ? 0.7 : 0,
    eyes: t > S.planted + 0.15 && t < S.planted + 0.5 ? 'wink' : 'open',
    headTilt: seat.headTilt - 6 * jab,
    hands: [add(seat.centre, [lerp(78, 38, jab), lerp(-4, -66, jab)]), seat.hands[1]],
    trident: { deg: lerp(SEATED.tridentDeg, -104, jab), shaft: lerp(SEATED.shaft, 48, jab) },
  }
  const knocked: Point = [flight * 420, -520 * flight + 760 * flight ** 2]
  const size = clamp(spring(t, 0.04, 15, 11), 0, 1.08) * (1 - span(t, S.jab + 0.35, 0.5))
  return {
    behindLedge: peekingFish(act.peek, span(t, 0, 0.16)),
    front: [...drawToolbar(add(HER_TOOLBAR, knocked), size, 0, flight * 620), ...drawHer(pose), ...landingTicks([SEAT[0] + 78, ledge], 10, (t - S.planted) / 0.24)],
  }
}

export function paint(act: Act, gaze: Point): Frame {
  if (act.name === 'chase') return chase(act.time, gaze)
  if (act.name === 'reverse') return reversed(act, gaze)
  if (act.name === 'swat') return swat(act, gaze)
  return rest(act, gaze)
}
