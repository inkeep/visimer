import { FIX_RESUMES_AT, FIX_SECONDS, REVERSE_SECONDS, SITS_DOWN_AT, type Act } from './acts'
import { drawCursor, drawMermaid, drawReverseMermaid, drawToolbar, drawTrident, landingTicks, pulseRing, REVERSE_BUTTON, splash, TRIDENT_SHAFT, type Foot, type MermaidPose, type ReversePose, type Shape } from './figures'
import { add, clamp, ease, hump, keyframes, lerp, mix, mod, mul, path, polar, ring, rotate, span, spring, sub, type Point } from './geometry'

export const STAGE = { width: 900, height: 440, ledge: 320, cliff: 744 }
const { ledge } = STAGE

export interface Seat {
  at: Point
  tail: [number, number, number]
  swing: number
  lying: Point
}
const TIGHT: Seat = { at: [678, ledge - 67], tail: [74, 90, 92], swing: 0.35, lying: [681, ledge - 52] }
const SNUG: Seat = { at: [686, ledge - 67], tail: [72, 87, 90], swing: 0.45, lying: [692, ledge - 52] }
const ROOMY: Seat = { at: [706, ledge - 67], tail: [58, 80, 78], swing: 1, lying: [692, ledge - 52] }
const between = (a: Seat, b: Seat, u: number): Seat => ({
  at: mix(a.at, b.at, u), tail: a.tail.map((angle, i) => lerp(angle, b.tail[i], u)) as Seat['tail'], swing: lerp(a.swing, b.swing, u), lying: mix(a.lying, b.lying, u),
})
export const seatFor = (roomPastCliff: number): Seat =>
  roomPastCliff < 30 ? between(TIGHT, SNUG, span(roomPastCliff, 20, 10)) : between(SNUG, ROOMY, span(roomPastCliff, 30, 44))

const TRIDENT_OFFSET = 96
const MARK_OFFSET = 64
const START_OFFSET = 154
const ON_LEGS = ledge - 119
const SOLES = ledge - 5
const LYING = 276
const LIFT = 26
const MOUTH: Point = [46, -40]

const stagePoints = (seat: Seat) => {
  const tridentX = seat.at[0] - TRIDENT_OFFSET
  return {
    tridentX,
    mark: tridentX - MARK_OFFSET,
    start: tridentX - START_OFFSET,
    grip: [tridentX, ledge - TRIDENT_SHAFT] as Point,
    bite: [tridentX, ledge - 46] as Point,
  }
}

const T = {
  legs: 0.3, totter: FIX_RESUMES_AT, crouch: 1.75, bite: 2, tug: 2.24, regrip: 2.44, slip: 2.95, down: 3.45,
  cursor: 3.7, select: 4.5, hover: 4.88, press: 5.08, turn: 5.26, turned: 5.78, sprout: 5.84, landed: SITS_DOWN_AT,
  admire: 6.3, reach: 6.95, pluck: 7.1, plant: 7.85, wink: 8,
}
export const FIXED_AT = T.turned
const TOOLBAR: Point = [636, 138]
const TOOLBAR_BESIDE_HER: Point = [560, 122]
const FLOPS: [start: number, end: number, height: number][] = [[T.down, T.down + 0.42, 40], [T.down + 0.42, T.down + 0.76, 27], [T.down + 0.76, T.down + 1.02, 13]]

const reverseStanding: ReversePose = {
  centre: [0, ON_LEGS], deg: 0, feet: [[18, 114, 0], [-17, 114, 0]], legs: 1, eye: 1, fins: 1, look: [0.45, 0.1], mouth: 0.12, blink: false,
  bulge: 1, topTilt: 0, bottomTilt: 0, formed: 1, selected: 0, reversed: 0,
}

const planted = ([x, y]: Point, toe: number, centre: Point, deg: number): Foot => [...rotate(sub([x, y], centre), -deg), toe - deg]

function totteringPose(t: number, seat: Seat): ReversePose {
  const { start, mark } = stagePoints(seat)
  const steps = span(t, T.totter, T.crouch - T.totter) * 4
  const stride = (first: number, stance: number) => {
    const lift = hump(steps, first, first + 1) ** 2 + hump(steps, first + 2, first + 3) ** 2
    const gone = ease.inOut(clamp(steps - first)) + ease.inOut(clamp(steps - first - 2))
    return { at: [start + stance + ((mark - start) / 2) * gone, SOLES - 30 * lift] as Point, toe: -38 * lift }
  }
  const near = stride(0, 18)
  const far = stride(1, -17)
  const unsteady = span(t, T.legs + 0.1, 0.3) * (1 - span(t, T.crouch - 0.15, 0.15))
  const deg = unsteady * lerp(6, 15, span(t, T.totter, 0.3)) * Math.sin(t * 9)
  const centre: Point = [(near.at[0] + far.at[0]) / 2 + unsteady * 8 * Math.sin(t * 9 + 0.6), ON_LEGS + 7 * unsteady]
  return {
    ...reverseStanding, centre, deg,
    feet: [planted(near.at, near.toe, centre, deg), planted(far.at, far.toe, centre, deg)],
    topTilt: -deg * 0.7, bottomTilt: deg * 0.4,
    look: [0.7, 0.35], bulge: 1 + 0.15 * unsteady, mouth: 0.12 + 0.3 * unsteady * (0.5 + 0.5 * Math.sin(t * 14)),
  }
}

function heavingPose(t: number, seat: Seat): ReversePose {
  const { mark, bite } = stagePoints(seat)
  const straining = hump(t, T.bite, T.regrip) + span(t, T.regrip, 0.2)
  const deg = keyframes([T.crouch, 0], [T.bite, 54], [T.tug, 73], [T.regrip, 56], [T.slip, 82])(t) + 1.6 * Math.sin(t * 75) * straining
  const centre = mix([mark, ON_LEGS], sub(bite, rotate(MOUTH, deg)), ease.inOut(span(t, T.crouch, T.bite - T.crouch)))
  return {
    ...reverseStanding, centre, deg,
    feet: [planted([mark + 18, SOLES], 0, centre, deg), planted([mark - 17, SOLES], 0, centre, deg)],
    look: [0.6, 0.5], bulge: 1 + 0.35 * straining, mouth: 0.9 * hump(t, T.crouch, T.bite) + 0.12, fins: 1 + 0.3 * straining * Math.sin(t * 40),
  }
}

function floppingPose(t: number, seat: Seat): ReversePose {
  const fall = span(t, T.slip, T.down - T.slip)
  const slipping = heavingPose(T.slip, seat)
  const flop = FLOPS.findIndex(([from, end]) => t >= from && t < end)
  const [from, end, height] = FLOPS[Math.max(0, flop)]
  const u = flop < 0 ? 0 : (t - from) / (end - from)
  const calm = span(t, T.select - 0.25, 0.25)
  const slap = Math.sin(u * 2 * Math.PI) * (height / 40)
  const kick = Math.sin(t * 19) * (1 - calm)
  const kicking: Foot[] = [[-62 + 16 * kick, 66, -206 + 20 * kick], [-66 - 16 * kick, 51, -206 - 20 * kick]]
  return {
    ...reverseStanding,
    centre: add(mix(slipping.centre, seat.lying, fall), [0, -92 * Math.sin(fall * Math.PI) - 4 * height * u * (1 - u)]),
    deg: lerp(slipping.deg, LYING, fall) + 8 * slap,
    feet: slipping.feet.map((foot, i) => foot.map((value, k) => lerp(value, kicking[i][k], fall)) as Foot) as ReversePose['feet'],
    topTilt: 20 * slap, bottomTilt: -20 * slap,
    look: t < T.cursor + 0.2 ? [0.2, -0.6] : [0.35, -0.75],
    bulge: 1.3, mouth: 0.25 + 0.65 * (0.5 + 0.5 * Math.sin(t * 13)) * fall,
  }
}

function reversePose(t: number, seat: Seat): ReversePose {
  if (t < T.crouch) {
    return {
      ...totteringPose(t, seat),
      legs: clamp(spring(t, T.legs, 16, 8), 0, 1.12),
      eye: Math.max(0, spring(t, T.legs + 0.1, 17)),
      fins: Math.max(0, spring(t, T.legs + 0.16, 17)),
    }
  }
  if (t < T.slip) return heavingPose(t, seat)
  const pose = { ...floppingPose(t, seat), selected: span(t, T.select, 0.08) - span(t, T.turn + 0.1, 0.2), reversed: span(t, T.press + 0.04, 0.12) }
  if (t < T.turn) return pose
  const u = span(t, T.turn, T.turned - T.turn)
  const tucked = 1 - span(t, T.turn, 0.2)
  return {
    ...pose,
    centre: add(mix(seat.lying, add(seat.at, [0, -LIFT]), u), [0, -34 * Math.sin(u * Math.PI)]),
    deg: lerp(LYING, 180, ease.inOut(u)), legs: tucked, eye: tucked, fins: tucked, look: [0, 0.6],
    formed: 1 - ease.inOut(span(t, T.turn + 0.1, 0.36)),
  }
}

const mermaidStanding = (centre: Point): MermaidPose => ({
  centre, deg: 0, grow: 1, hands: [add(centre, [56, 2]), add(centre, [-56, 2])], elbows: [-1, 1], tail: [104, 158, 214], tailLength: 1,
  headTilt: 0, tailTilt: 0, tailLag: [0, 0], sway: 0, look: [0, 0], mood: 'happy', eyes: 'open', selected: 0, reversed: 0,
})

const SEATED = { tailLength: 1.45, tailTilt: -48, tailLag: [14, 0] as Point, nearHand: [46, 38] as Point }

function seatedPose(seated: number, gaze: Point, seat: Seat): MermaidPose {
  const { at, tail, swing: reach } = seat
  const { grip } = stagePoints(seat)
  const swing = reach * (11 * Math.sin(seated * 2.1) - 26 * hump(mod(seated, 5.3), 2.6, 3.2))
  const centre = add(at, [0, Math.sin(seated * 1.9) * 0.8])
  const blinking = mod(seated + 1.4, 3.9) < 0.13
  return {
    ...mermaidStanding(centre),
    hands: [add(at, SEATED.nearHand), grip],
    tail: [tail[0], tail[1] + swing * 0.45, tail[2] + swing],
    tailLength: SEATED.tailLength,
    tailTilt: SEATED.tailTilt,
    tailLag: SEATED.tailLag,
    headTilt: Math.sin(seated * 1.1) * 1.8 + gaze[0] * 0.5,
    sway: Math.sin(seated * 1.9 + 0.8) * 1.6,
    look: gaze,
    eyes: blinking ? 'shut' : 'open',
  }
}

const RAISED: Point = [-88, -58]

function fixedPose(t: number, gaze: Point, seat: Seat): MermaidPose {
  const { grip } = stagePoints(seat)
  const seated = seatedPose(Math.max(0, t - T.landed), mul(gaze, span(t, FIX_SECONDS - 0.6, 0.6)), seat)
  const settled = ease.inOut(span(t, T.sprout, 0.3))
  const drop = span(t, T.sprout, T.landed - T.sprout) ** 2
  const centre = add(seated.centre, [0, -LIFT * (1 - drop) + 6 * ring(t, T.landed, 4, 8)])
  const admiring = ease.inOut(span(t, T.admire, 0.16))
  const wiggle = 8 * Math.sin((t - T.admire) * 26) * admiring
  const empty = (side: 1 | -1) => add(centre, [side * lerp(56, 76, admiring), lerp(2, -22, admiring) + side * wiggle])
  const raised = add(seat.at, RAISED)
  return {
    ...seated, centre,
    grow: clamp(spring(t, T.sprout, 14, 8), 0, 1.1),
    sway: seated.sway * settled + 6 * ring(t, T.landed, 3, 5),
    headTilt: seated.headTilt * settled, tailTilt: SEATED.tailTilt * settled, tailLag: mul(SEATED.tailLag, settled),
    mood: t < T.admire ? 'surprised' : t < T.wink ? 'delighted' : 'happy',
    eyes: t > T.wink && t < T.wink + 0.3 ? 'wink' : 'open',
    look: t < T.admire || t > T.plant ? seated.look : t < T.admire + 0.32 ? [5, -1] : t < T.reach ? [-5, -1] : t < T.pluck + 0.1 ? [-5, 2] : [-4, -2],
    elbows: t > T.admire && t < T.plant ? [1, -1] : seated.elbows,
    hands: [
      path([T.reach, empty(1)], [T.reach + 0.35, seated.hands[0]])(t),
      path([T.reach, empty(-1)], [T.pluck, grip], [T.pluck + 0.26, raised], [T.plant - 0.16, raised], [T.plant, grip])(t),
    ],
  }
}

function cursorAt(t: number, seat: Seat): Shape[] {
  if (t < T.cursor || t > T.turned) return []
  const button = add(TOOLBAR, REVERSE_BUTTON)
  const at = path([T.cursor, [520, 128]], [T.select, seat.lying, ease.inOutCubic], [T.select + 0.14, seat.lying], [T.hover, button, ease.inOutCubic], [T.turn, button], [T.turned, add(button, [-46, -14])])(t)
  const press = hump(t, T.select - 0.05, T.select + 0.09) + hump(t, T.press - 0.05, T.press + 0.09)
  return drawCursor(at, span(t, T.cursor, 0.18) * (1 - 0.18 * press) * (1 - span(t, T.turn + 0.2, 0.3)))
}

function toolbarOver(at: Point, t: number, opens: number, press: number, closes: number): Shape[] {
  const size = t < closes ? clamp(spring(t, opens, 15, 11), 0, 1.08) : 1 - span(t, closes, 0.12)
  return drawToolbar(at, size, keyframes([press - 0.3, 0], [press, 1])(t))
}

const rippleAt = (at: Point, u: number) => (u > 0 && u < 1 ? [pulseRing(at, u)] : [])

const standingTrident = (tridentX: number, tilt: number) => {
  const deg = -90 + tilt
  return drawTrident(add([tridentX, ledge], polar(deg, TRIDENT_SHAFT)), deg)
}

function tridentWhileFixing(t: number, hand: Point, tridentX: number): Shape[] {
  if (t < T.pluck) return standingTrident(tridentX, 1.4 * Math.sin(t * 60) * (hump(t, T.bite, T.regrip) + hump(t, T.regrip, T.slip)) + 14 * ring(t, T.slip, 6, 4))
  if (t < T.plant) return drawTrident(hand, keyframes([T.pluck, -90], [T.pluck + 0.42, -458], [T.plant - 0.16, -458], [T.plant, -450])(t))
  return standingTrident(tridentX, 5 * ring(t, T.plant, 7, 7))
}

function fix(t: number, gaze: Point, seat: Seat): Shape[] {
  const { tridentX, mark, start } = stagePoints(seat)
  const her = fixedPose(t, gaze, seat)
  const landings: [time: number, x: number, reach: number][] = [[T.legs + 0.1, start, 38], [T.down, seat.lying[0] - 34, 62], [T.landed, seat.at[0] - 14, 34], [T.plant, tridentX, 12]]
  return [
    ...tridentWhileFixing(t, her.hands[1], tridentX),
    ...(t < T.turned ? drawReverseMermaid(reversePose(t, seat)) : drawMermaid(her)),
    ...toolbarOver(TOOLBAR, t, T.select + 0.08, T.press, T.turn),
    ...rippleAt(seat.lying, (t - T.select) / 0.35),
    ...[T.tug, T.slip - 0.2].flatMap((time) => splash([mark, ledge - 130], (t - time) / 0.4)),
    ...FLOPS.flatMap(([from]) => splash([seat.lying[0] - 30, ledge - 12], (t - from) / 0.38)),
    ...landings.flatMap(([time, x, reach]) => landingTicks([x, ledge], reach, (t - time) / 0.24)),
    ...cursorAt(t, seat),
  ]
}

const R = { press: 0.46, turn: 0.64, turned: 1.2, sprout: 1.26 }
export const REVERSED_AT = R.turned

function reversingPose(act: Act, gaze: Point, seat: Seat): MermaidPose {
  const { start } = stagePoints(seat)
  const t = act.time
  const seated = seatedPose(act.seated, mul(gaze, 1 - span(t, 0, 0.12)), seat)
  const u = span(t, R.turn, R.turned - R.turn)
  const deg = 180 * ease.inOut(u)
  const centre = add(mix(seated.centre, [start, ON_LEGS - LIFT], u), [0, -42 * Math.sin(u * Math.PI)])
  const offset = (hand: Point) => add(centre, rotate(sub(hand, seat.at), deg))
  return {
    ...seated, centre, deg,
    grow: 1 - span(t, R.turn + 0.08, 0.24),
    tailTilt: seated.tailTilt * (1 - u),
    tailLag: rotate(mul(seated.tailLag, 1 - u), deg),
    headTilt: seated.headTilt * (1 - u),
    tail: seated.tail.map((a) => a + deg) as MermaidPose['tail'],
    hands: [offset(seated.hands[0]), offset(seated.hands[1])],
    look: mix(gaze, [-3, t < R.turn ? -3 : 0], span(t, 0, 0.12)),
    mood: 'surprised',
    eyes: 'open',
    selected: span(t, 0, 0.08) - span(t, R.turn, 0.2),
    reversed: span(t, R.press + 0.04, 0.12),
  }
}

function reversedPose(t: number, seat: Seat): ReversePose {
  const amazed = t < REVERSE_SECONDS - 0.2
  const pose = totteringPose(FIX_RESUMES_AT + t - REVERSE_SECONDS, seat)
  return {
    ...pose,
    centre: [pose.centre[0], lerp(ON_LEGS - LIFT, pose.centre[1], ease.inOut(span(t, R.sprout, 0.18))) + 7 * ring(t, R.sprout + 0.18, 4, 8)],
    formed: spring(t, R.sprout, 13, 9),
    legs: clamp(spring(t, R.sprout, 16, 9), 0, 1.12),
    eye: Math.max(0, spring(t, R.sprout + 0.06, 17)),
    fins: Math.max(0, spring(t, R.sprout + 0.12, 17)),
    look: amazed ? [0.1, 0.95] : pose.look,
    bulge: amazed ? 1.2 : pose.bulge,
    mouth: amazed ? 0.5 : pose.mouth,
    blink: hump(t, 1.7, 1.82) > 0,
  }
}

function reverse(act: Act, gaze: Point, seat: Seat): Shape[] {
  const { tridentX, start } = stagePoints(seat)
  const t = act.time
  return [
    ...standingTrident(tridentX, 6 * ring(t, R.turn, 6, 5)),
    ...(t < R.turned ? drawMermaid(reversingPose(act, gaze, seat)) : drawReverseMermaid(reversedPose(t, seat))),
    ...toolbarOver(TOOLBAR_BESIDE_HER, t, 0.04, R.press, R.turn),
    ...rippleAt(seat.at, t / 0.35),
    ...landingTicks([start, ledge], 40, (t - R.sprout - 0.18) / 0.24),
  ]
}

export function paint(act: Act, gaze: Point, seat: Seat): Shape[] {
  if (act.name === 'fix') return fix(act.time, gaze, seat)
  if (act.name === 'reverse') return reverse(act, gaze, seat)
  return [...standingTrident(stagePoints(seat).tridentX, 0), ...drawMermaid(seatedPose(act.seated, gaze, seat))]
}
