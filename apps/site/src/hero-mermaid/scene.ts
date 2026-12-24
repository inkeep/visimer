import { FIX_RESUMES_AT, FIX_SECONDS, REVERSE_SECONDS, SITS_DOWN_AT, type Act } from './acts'
import { drawCursor, drawMermaid, drawReverseMermaid, drawToolbar, landingTicks, pulseRing, REVERSE_BUTTON, type MermaidPose, type ReversePose, type Shape } from './figures'
import { add, clamp, ease, hump, keyframes, lerp, mix, mod, mul, path, ring, rotate, span, spring, sub, type Point } from './geometry'

export const STAGE = { width: 900, height: 440, ledge: 320, cliff: 744 }
const { ledge } = STAGE

export interface Seat {
  at: Point
  tail: [number, number, number]
  swing: number
}
const SNUG: Seat = { at: [686, ledge - 67], tail: [72, 87, 90], swing: 0.45 }
const ROOMY: Seat = { at: [706, ledge - 67], tail: [58, 80, 78], swing: 1 }
export const seatFor = (roomPastCliff: number): Seat => {
  const u = span(roomPastCliff, 30, 44)
  return { at: mix(SNUG.at, ROOMY.at, u), tail: SNUG.tail.map((a, i) => lerp(a, ROOMY.tail[i], u)) as Seat['tail'], swing: lerp(SNUG.swing, ROOMY.swing, u) }
}

const MARK = 520
const ON_LEGS = ledge - 119
const ON_TAIL = ledge - 92
const TURNED_OVER: Point = [MARK, ON_LEGS - 26]
const LAST_HOP_TO = 652

const T = {
  legs: 0.3, dance: 0.75, cursor: 1.1, notice: 1.35, select: 1.75, hover: 2.3, press: 2.55,
  turn: 2.74, turned: 3.3, sprout: 3.46, landed: 3.68, admire: 3.86, cheer: 4.1, leave: 4.62, sit: SITS_DOWN_AT,
}
export const FIXED_AT = T.turned
const TOOLBAR: Point = [534, 58]

const reverseStanding: ReversePose = {
  centre: [MARK, ON_LEGS], deg: 0, feet: [[18, 114, 0], [-17, 114, 0]], legs: 1, eye: 1, fins: 1, look: [0.45, 0.1], mouth: 0.12, blink: false,
  bulge: 1, topTilt: 0, bottomTilt: 0, formed: 1, selected: 0, reversed: 0,
}

function reversePose(t: number): ReversePose {
  const landing = t < T.legs ? 0 : 9 * Math.exp(-(t - T.legs) * 7) * Math.sin((t - T.legs) * 22)
  const pose: ReversePose = {
    ...reverseStanding,
    centre: [MARK, ON_LEGS - landing],
    legs: clamp(spring(t, T.legs, 16, 8), 0, 1.12),
    eye: Math.max(0, spring(t, T.legs + 0.1, 17)),
    fins: Math.max(0, spring(t, T.legs + 0.16, 17)),
    topTilt: 1.4 * Math.sin(t * 5),
  }
  if (t < T.dance) return pose
  if (t < T.notice) {
    const dance = Math.sin((t - T.dance) * 10.5)
    return { ...pose, topTilt: pose.topTilt + dance * 5, bottomTilt: -dance * 3 }
  }
  const selected = span(t, T.select, 0.08) - span(t, T.turn + 0.1, 0.2)
  if (t < T.turn) return { ...pose, look: t < T.select ? [-0.8, 0.1] : [0, 0.95], bulge: 1.18, mouth: 0.4, selected, reversed: span(t, T.press + 0.04, 0.12) }
  const u = span(t, T.turn, T.turned - T.turn)
  const tucked = 1 - span(t, T.turn, 0.2)
  return {
    ...pose,
    centre: add(mix([MARK, ON_LEGS], TURNED_OVER, u), [0, -44 * Math.sin(u * Math.PI)]),
    deg: 180 * ease.inOut(u), legs: tucked, eye: tucked, fins: tucked, topTilt: 0, look: [0, 0.6],
    formed: 1 - ease.inOut(span(t, T.turn + 0.1, 0.36)), selected, reversed: 1,
  }
}

const mermaidStanding = (centre: Point): MermaidPose => ({
  centre, deg: 0, grow: 1, hands: [add(centre, [56, 2]), add(centre, [-56, 2])], elbows: [-1, 1], tail: [104, 158, 214], tailLength: 1,
  headTilt: 0, tailTilt: 0, tailLag: [0, 0], sway: 0, look: [0, 0], mood: 'happy', eyes: 'open', selected: 0, reversed: 0,
})

const SEATED = { tailLength: 1.45, tailTilt: -48, tailLag: [14, 0] as Point, nearHand: [46, 38] as Point, farHand: [-86, -4] as Point, trident: { deg: -92, shaft: 62 } }

function seatedPose(seated: number, gaze: Point, { at, tail, swing: reach }: Seat): MermaidPose {
  const swing = reach * (11 * Math.sin(seated * 2.1) - 26 * hump(mod(seated, 5.3), 2.6, 3.2))
  const centre = add(at, [0, Math.sin(seated * 1.9) * 0.8])
  const blinking = mod(seated + 1.4, 3.9) < 0.13
  return {
    ...mermaidStanding(centre),
    hands: [add(at, SEATED.nearHand), add(at, SEATED.farHand)],
    tail: [tail[0], tail[1] + swing * 0.45, tail[2] + swing],
    tailLength: SEATED.tailLength,
    tailTilt: SEATED.tailTilt,
    tailLag: SEATED.tailLag,
    headTilt: Math.sin(seated * 1.1) * 1.8 + gaze[0] * 0.5,
    sway: Math.sin(seated * 1.9 + 0.8) * 1.6,
    look: gaze,
    eyes: seated > 0.75 && seated < 1.05 ? 'wink' : blinking ? 'shut' : 'open',
    trident: SEATED.trident,
  }
}

const HOPS: [start: number, end: number, from: number, to: number][] = [
  [T.leave, T.leave + 0.29, MARK, 590],
  [T.leave + 0.29, T.sit, 590, LAST_HOP_TO],
]

function fixedPose(t: number, gaze: Point, seat: Seat): MermaidPose {
  if (t < T.leave) {
    const down = ease.inOut(span(t, T.sprout, T.landed - T.sprout))
    const cheering = hump(t, T.cheer, T.cheer + 0.36)
    const centre = add(mix(TURNED_OVER, [MARK, ON_TAIL], down), [0, 6 * ring(t, T.landed, 4, 8) - 30 * cheering])
    const pose: MermaidPose = { ...mermaidStanding(centre), grow: clamp(spring(t, T.sprout, 14, 8), 0, 1.1), sway: 6 * ring(t, T.landed, 3, 5) }
    if (t < T.admire) return { ...pose, mood: 'surprised' }
    const up = ease.inOut(span(t, T.cheer - 0.12, 0.16))
    const wiggle = 6 * Math.sin((t - T.cheer) * 24) * up
    return {
      ...pose, mood: 'delighted', look: t < T.cheer - 0.05 ? [-3, 3] : [0, 0], elbows: [1, -1],
      hands: [add(centre, [lerp(56, 74, up), lerp(2, -78, up) + wiggle]), add(centre, [lerp(-56, -74, up), lerp(2, -78, up) - wiggle])],
    }
  }
  const hop = HOPS.find(([start, end]) => t >= start && t < end)
  if (hop) {
    const [start, end, from, to] = hop
    const u = (t - start) / (end - start)
    const air = 4 * u * (1 - u)
    const centre: Point = [lerp(from, to, u), ON_TAIL - 32 * air]
    return { ...mermaidStanding(centre), mood: 'delighted', look: [5, 0], sway: -5, elbows: [1, -1], hands: [add(centre, [60, -34]), add(centre, [-56, -26])], tail: [104 + air * 16, 158 - air * 26, 214 - air * 48] }
  }
  const seated = seatedPose(t - T.sit, mul(gaze, span(t, FIX_SECONDS - 0.6, 0.6)), seat)
  const u = span(t, T.sit, 0.4)
  if (t > T.sit + 0.8) return seated
  const centre = add(mix([LAST_HOP_TO, ON_TAIL], seated.centre, ease.inOut(u)), [0, -30 * Math.sin(u * Math.PI)])
  const settling = (hand: Point, from: Point) => add(centre, mix(from, sub(hand, seat.at), u))
  return {
    ...seated, centre, mood: u < 1 ? 'delighted' : 'happy', tailLength: lerp(1, SEATED.tailLength, u), tailTilt: SEATED.tailTilt * u, tailLag: mul(SEATED.tailLag, u),
    tail: [lerp(104, seated.tail[0], u), lerp(158, seated.tail[1], u), lerp(214, seated.tail[2], u)],
    hands: [settling(seated.hands[0], [60, -34]), settling(seated.hands[1], [-56, -26])],
    trident: { ...SEATED.trident, size: clamp(spring(t, T.sit + 0.22, 14), 0, 1.1) },
  }
}

function cursorAt(t: number): Shape[] {
  if (t < T.cursor || t > T.turned) return []
  const button = add(TOOLBAR, REVERSE_BUTTON)
  const at = path([T.cursor, [398, 126]], [T.select, [MARK + 3, ON_LEGS], ease.inOutCubic], [T.select + 0.2, [MARK + 3, ON_LEGS]], [T.hover, button, ease.inOutCubic], [T.turn, button], [T.turned, add(button, [-46, -14])])(t)
  const press = hump(t, T.select - 0.05, T.select + 0.09) + hump(t, T.press - 0.05, T.press + 0.09)
  return drawCursor(at, span(t, T.cursor, 0.18) * (1 - 0.18 * press) * (1 - span(t, T.turn + 0.2, 0.3)))
}

function toolbarOver(at: Point, t: number, opens: number, press: number, closes: number): Shape[] {
  const size = t < closes ? clamp(spring(t, opens, 15, 11), 0, 1.08) : 1 - span(t, closes, 0.12)
  return drawToolbar(at, size, keyframes([press - 0.3, 0], [press, 1])(t))
}

const rippleAt = (at: Point, u: number) => (u > 0 && u < 1 ? [pulseRing(at, u)] : [])

function fix(t: number, gaze: Point, seat: Seat): Shape[] {
  const landings: [time: number, x: number][] = [[T.legs + 0.1, MARK], [T.landed, MARK], [T.cheer + 0.36, MARK], ...HOPS.map(([, end, , x]): [number, number] => [end, x])]
  return [
    ...(t < T.turned ? drawReverseMermaid(reversePose(t)) : drawMermaid(fixedPose(t, gaze, seat))),
    ...toolbarOver(TOOLBAR, t, T.select + 0.08, T.press, T.turn),
    ...rippleAt([MARK, ON_LEGS], (t - T.select) / 0.35),
    ...landings.flatMap(([time, x]) => landingTicks([x, ledge], 38, (t - time) / 0.24)),
    ...cursorAt(t),
  ]
}

const R = { press: 0.46, turn: 0.64, turned: 1.2, sprout: 1.26 }
export const REVERSED_AT = R.turned

function reversingPose(act: Act, gaze: Point, seat: Seat): MermaidPose {
  const t = act.time
  const seated = seatedPose(act.seated, mul(gaze, 1 - span(t, 0, 0.12)), seat)
  const u = span(t, R.turn, R.turned - R.turn)
  const deg = 180 * ease.inOut(u)
  const centre = add(mix(seated.centre, TURNED_OVER, u), [0, -70 * Math.sin(u * Math.PI)])
  const offset = (hand: Point) => add(centre, rotate(sub(hand, seat.at), deg))
  return {
    ...seated, centre, deg,
    grow: 1 - span(t, R.turn + 0.08, 0.24),
    tailTilt: seated.tailTilt * (1 - u),
    tailLag: rotate(mul(seated.tailLag, 1 - u), deg),
    headTilt: seated.headTilt * (1 - u),
    tail: seated.tail.map((a) => a + deg) as MermaidPose['tail'],
    hands: [offset(seated.hands[0]), offset(seated.hands[1])],
    trident: { ...SEATED.trident, size: 1 - span(t, R.turn, 0.22) },
    look: mix(gaze, [-3, t < R.turn ? -3 : 0], span(t, 0, 0.12)),
    mood: 'surprised',
    eyes: 'open',
    selected: span(t, 0, 0.08) - span(t, R.turn, 0.2),
    reversed: span(t, R.press + 0.04, 0.12),
  }
}

function reversedPose(t: number): ReversePose {
  const amazed = t < REVERSE_SECONDS - 0.2
  return {
    ...reverseStanding,
    centre: [MARK, lerp(TURNED_OVER[1], ON_LEGS, ease.inOut(span(t, R.sprout, 0.18))) + 7 * ring(t, R.sprout + 0.18, 4, 8)],
    formed: spring(t, R.sprout, 13, 9),
    legs: clamp(spring(t, R.sprout, 16, 9), 0, 1.12),
    eye: Math.max(0, spring(t, R.sprout + 0.06, 17)),
    fins: Math.max(0, spring(t, R.sprout + 0.12, 17)),
    look: amazed ? [0.1, 0.95] : [0.45, 0.1],
    bulge: amazed ? 1.2 : 1,
    mouth: amazed ? 0.5 : 0.12,
    blink: hump(t, 1.7, 1.82) > 0,
    topTilt: 1.4 * Math.sin((t - REVERSE_SECONDS + FIX_RESUMES_AT) * 5) * span(t, R.sprout + 0.3, 0.3),
  }
}

const reverse = (act: Act, gaze: Point, seat: Seat): Shape[] => [
  ...(act.time < R.turned ? drawMermaid(reversingPose(act, gaze, seat)) : drawReverseMermaid(reversedPose(act.time))),
  ...toolbarOver(add(seat.at, [-40, -158]), act.time, 0.04, R.press, R.turn),
  ...rippleAt(seat.at, act.time / 0.35),
  ...landingTicks([MARK, ledge], 40, (act.time - R.sprout - 0.18) / 0.24),
]

export function paint(act: Act, gaze: Point, seat: Seat): Shape[] {
  if (act.name === 'fix') return fix(act.time, gaze, seat)
  if (act.name === 'reverse') return reverse(act, gaze, seat)
  return drawMermaid(seatedPose(act.seated, gaze, seat))
}
