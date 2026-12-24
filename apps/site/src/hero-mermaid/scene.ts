import { CHASE_RESUMES_AT, CHASE_SECONDS, SITS_DOWN_AT, TRANSFORM_SECONDS, type Act } from './acts'
import { drawCursor, drawHer, drawHim, drawToolbar, INK, landingTicks, pulseRing, type HerPose, type HisPose, type Shape, type Typing } from './figures'
import { add, clamp, ease, hump, keyframes, lerp, mix, mod, mul, path, polar, ring, rotate, span, spring, strokePath, sub, type Point } from './geometry'

export const STAGE = { width: 900, height: 440, ledge: 320, cliff: 744 }
const { ledge, cliff } = STAGE

export interface Frame {
  behindLedge: Shape[]
  front: Shape[]
}

const HIS_MARK = 520
const HER_MARK = 344

export interface Seat {
  at: Point
  tail: [number, number, number]
  swing: number
  wave: Point
}
const SNUG: Seat = { at: [686, ledge - 67], tail: [72, 87, 90], swing: 0.45, wave: [66, -84] }
const ROOMY: Seat = { at: [706, ledge - 67], tail: [58, 80, 78], swing: 1, wave: [84, -68] }
export const seatFor = (roomPastCliff: number): Seat => {
  const u = span(roomPastCliff, 30, 44)
  return { at: mix(SNUG.at, ROOMY.at, u), tail: SNUG.tail.map((a, i) => lerp(a, ROOMY.tail[i], u)) as Seat['tail'], swing: lerp(SNUG.swing, ROOMY.swing, u), wave: mix(SNUG.wave, ROOMY.wave, u) }
}

const HIS_HEIGHT = -119
const HER_HEIGHT = -92

const T = {
  legs: 0.5, grow: 1.1, look: 1.7,
  point: 2, open: 2.44, erase: 2.72, type: 3.02, wrong: 3.3, flopped: 3.62,
  open2: 4.66, erase2: 4.92, type2: 5.16, fixed: 5.5,
  mirror: 6.15, wave: 6.75, doubt: 7.35, camera: 7.85, cheer: 8.4, highFive: 8.66,
  leave: 9, dive: 9.58, splash: 10.04, follow: 9.9, sit: SITS_DOWN_AT,
}
const LEGS_LABEL: Point = [HIS_MARK + 44, 236]
const LYING: Point = [512, ledge - 53]
const LYING_LABEL: Point = [494, 288]
const TWIN_X = 528

type Hop = [start: number, end: number, from: number, to: number, height: number]
const HER_HOPS: Hop[] = [
  [T.follow, T.follow + 0.26, HER_MARK, 446, 30],
  [T.follow + 0.26, T.follow + 0.52, 446, 548, 32],
  [T.follow + 0.52, T.follow + 0.76, 548, 640, 24],
]
const TWIN_HOPS: Hop[] = [
  [T.leave, T.leave + 0.27, TWIN_X, 622, 30],
  [T.leave + 0.27, T.leave + 0.52, 622, 704, 26],
]
const hopAt = (hops: Hop[], t: number) => {
  const hop = hops.find(([start, end]) => t >= start && t < end)
  if (!hop) return null
  const [start, end, from, to, height] = hop
  const u = (t - start) / (end - start)
  return { x: lerp(from, to, u), lift: 4 * height * u * (1 - u) }
}

function reverseCentre(t: number): Point {
  if (t < T.wrong) {
    const settle = t < T.legs ? 0 : 9 * Math.exp(-(t - T.legs) * 7) * Math.sin((t - T.legs) * 22)
    return [HIS_MARK, ledge + HIS_HEIGHT - settle]
  }
  const u = span(t, T.wrong, T.flopped - T.wrong)
  const flop = 34 * hump(t, T.flopped + 0.12, T.flopped + 0.4) + 24 * hump(t, T.flopped + 0.5, T.flopped + 0.74)
  return add(mix([HIS_MARK, ledge + HIS_HEIGHT], LYING, u * u), [0, -flop])
}

function herCentre(t: number, seat: Seat): Point {
  const hop = hopAt(HER_HOPS, t)
  if (hop) return [hop.x, ledge + HER_HEIGHT - hop.lift]
  if (t < HER_HOPS[0][0]) return [HER_MARK, ledge + HER_HEIGHT - 9 * ring(t, T.grow, 3.4, 7)]
  if (t < T.sit) return [640, ledge + HER_HEIGHT + 5 * ring(t, T.follow + 0.76, 4, 8)]
  const u = span(t, T.sit, 0.4)
  return [lerp(640, seat.at[0], ease.inOut(u)), lerp(ledge + HER_HEIGHT, seat.at[1], ease.inOut(u)) - 30 * Math.sin(u * Math.PI)]
}

const typed = (text: string, from: number, t: number) => text.slice(0, clamp(Math.floor((t - from) / 0.06) + 1, 0, text.length))
const erased = (text: string, from: number, t: number) => text.slice(0, clamp(text.length - 1 - Math.floor((t - from) / 0.055), 0, text.length))
const settledLabel = (text: string): Typing => ({ text, editing: false })

function reverseLabels(t: number): [top: Typing, bottom: Typing] {
  const edit = (from: string, to: string, open: number, erase: number, type: number, done: number): Typing =>
    t < open + 0.14 ? settledLabel(from) : t >= done ? settledLabel(to) : { text: t < erase ? from : t < type ? erased(from, erase, t) : typed(to, type, t), editing: true }
  return [edit('fish', 'human', T.open2, T.erase2, T.type2, T.fixed), edit('human', 'fish', T.open, T.erase, T.type, T.wrong)]
}

const himStanding: HisPose = {
  centre: [HIS_MARK, ledge + HIS_HEIGHT], deg: 0, bottom: 'human', topLabel: settledLabel('fish'), bottomLabel: settledLabel('human'), bottomSize: 1,
  feet: [[18, 114, 0], [-17, 114, 0]], tail: [90, 90, 90], legs: 1, eye: 1, fins: 1, look: [0.45, 0.1], mouth: 0.12, blink: false, crest: 0, fin: 40,
  bulge: 1, topTilt: 0, bottomTilt: 0, formed: 1,
}

const pop = (t: number, at: number) => (t < at ? 1 : 0.55 + 0.45 * spring(t, at, 17, 9))

function reversePose(t: number): HisPose {
  const [topLabel, bottomLabel] = reverseLabels(t)
  const pose: HisPose = {
    ...himStanding,
    centre: reverseCentre(t), topLabel, bottomLabel,
    legs: clamp(spring(t, T.legs, 16, 8), 0, 1.12),
    eye: Math.max(0, spring(t, T.legs + 0.12, 17)),
    fins: Math.max(0, spring(t, T.legs + 0.2, 17)),
    topTilt: 1.4 * Math.sin(t * 5),
  }
  if (t < 0.95) return pose
  if (t < T.look) {
    const dance = Math.sin(t * 9)
    return { ...pose, topTilt: pose.topTilt + dance * 4, fin: 40 + dance * 16, bottomTilt: -dance * 2.4 }
  }
  if (t < T.point + 0.2) return { ...pose, look: [lerp(0.45, -0.85, span(t, T.look + 0.16, 0.1)), 0.05] }
  if (t < T.wrong) return { ...pose, look: [0, 0.95], bulge: 1.2, mouth: 0.4, crest: 0.4 }
  const wag = 22 * Math.sin(t * 17)
  const deg = -90 * span(t, T.wrong + 0.04, T.flopped - T.wrong - 0.04)
  return {
    ...pose, deg, topTilt: 0, bottom: 'fish', bottomSize: pop(t, T.wrong), tail: [deg + 90, deg + 90 - wag * 0.4, deg + 90 - wag], crest: 0.6, fin: 60 + Math.sin(t * 40) * 32,
    look: t < T.flopped ? [-0.4, 0.8] : t < T.open2 ? [0.85, 0] : [-0.9, -0.2], mouth: 0.5 + 0.5 * Math.sin(t * 13), bulge: 1.25, blink: hump(t, T.flopped + 0.02, T.flopped + 0.12) > 0,
  }
}

const herStanding = (centre: Point): HerPose => ({
  centre, deg: 0, grow: 1, hands: [add(centre, [56, 2]), add(centre, [-56, 2])], elbows: [-1, 1], tail: [104, 158, 214], tailLength: 1,
  headTilt: 0, tailTilt: 0, headLag: [0, 0], tailLag: [0, 0], sway: 0, look: [0, 0], mood: 'happy', eyes: 'open', selected: 0, reversed: 0,
})

const SEATED = { tailLength: 1.45, tailTilt: -48, tailLag: [14, 0] as Point, nearHand: [46, 38] as Point, farHand: [-86, -4] as Point, trident: { deg: -92, shaft: 62 } }

function seatedPose(seated: number, gaze: Point, { at, tail, swing: reach }: Seat): HerPose {
  const swing = reach * (11 * Math.sin(seated * 2.1) - 26 * hump(mod(seated, 5.3), 2.6, 3.2))
  const breath = Math.sin(seated * 1.9)
  const centre = add(at, [0, breath * 0.8])
  const blinking = mod(seated + 1.4, 3.9) < 0.13
  return {
    ...herStanding(centre),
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
    tridentHand: 'far',
  }
}

type Acting = Pick<HerPose, 'look' | 'mood' | 'eyes' | 'headTilt' | 'elbows'> & { inner: Point; outer: Point; hop: number }

function mirrorGag(t: number): Acting {
  const base: Acting = { inner: [52, 8], outer: [-52, 8], elbows: [-1, 1], look: [5, 0], mood: 'happy', eyes: 'open', headTilt: 0, hop: 0 }
  if (t < T.mirror) return { ...base, mood: 'delighted' }
  if (t < T.wave) {
    const lean = span(t, T.mirror, 0.16)
    return { ...base, headTilt: 9 * lean, look: [6, 1], mood: 'curious' }
  }
  if (t < T.doubt) return { ...base, outer: [-84 + 10 * Math.sin((t - T.wave) * 24), -72], elbows: [-1, -1], look: [5, 0], mood: 'delighted', headTilt: -3 }
  if (t < T.camera) return { ...base, headTilt: -11 * span(t, T.doubt, 0.1), look: [6, 0], mood: 'curious' }
  if (t < T.cheer) return { ...base, look: [0, 0], mood: 'surprised', eyes: hump(t, T.camera + 0.24, T.camera + 0.36) > 0 ? 'shut' : 'open' }
  const reach = ease.inOut(span(t, T.cheer, T.highFive - T.cheer)) * (1 - span(t, T.highFive + 0.1, 0.16))
  return { ...base, inner: mix([52, 8], [(TWIN_X - HER_MARK) / 2 - 7, -58], reach), elbows: [1, 1], look: [5, -1.5 * reach], mood: 'delighted', hop: 30 * hump(t, T.cheer, T.cheer + 0.52) }
}

const sweep = (centre: Point): HerPose['tail'] => {
  const air = clamp((ledge + HER_HEIGHT - centre[1]) / 32)
  return [104 + air * 16, 158 - air * 26, 214 - air * 48]
}

function twinPose(t: number): HerPose | null {
  const rise = span(t, T.fixed, 0.3)
  const stand: Point = [TWIN_X, ledge + HER_HEIGHT]
  if (t < T.leave) {
    const { inner, outer, hop, look, headTilt, elbows, ...face } = mirrorGag(t)
    const centre = add(mix(LYING, stand, rise), [0, -46 * Math.sin(rise * Math.PI) - hop])
    const arrived = t > T.fixed + 0.3
    const delighted = t < T.mirror
    return {
      ...herStanding(centre), ...face,
      deg: -90 * (1 - rise),
      grow: clamp(spring(t, T.fixed, 14, 8), 0, 1.1),
      hands: [add(centre, [-outer[0], outer[1]]), add(centre, [-inner[0], inner[1]])],
      elbows: [-elbows[1] as number, -elbows[0] as number],
      headTilt: -headTilt,
      look: delighted ? [arrived ? -2 : 0, arrived ? 4 : 0] : [-look[0], look[1]],
      mood: t < T.fixed + 0.42 ? 'surprised' : face.mood,
      sway: 5 * ring(t, T.fixed + 0.3, 3, 5),
    }
  }
  const hop = hopAt(TWIN_HOPS, t)
  const eager: Partial<HerPose> = { mood: 'delighted', look: [5, 1] }
  if (t < T.dive) {
    const centre: Point = hop ? [hop.x, stand[1] - hop.lift] : [704, stand[1]]
    return { ...herStanding(centre), ...eager, tail: sweep(centre), hands: [add(centre, [58, -40]), add(centre, [-50, -30])], elbows: [1, -1] }
  }
  const u = (t - T.dive) / 0.46
  const centre: Point = [704 + 92 * u, stand[1] - 150 * u + 330 * u ** 2]
  if (centre[1] > 780) return null
  const deg = 172 * clamp(u * 1.05)
  const along = (hand: Point) => add(centre, rotate(hand, deg))
  return { ...herStanding(centre), ...eager, deg, look: [0, -1], hands: [along([16, -128]), along([-16, -128])], elbows: [1, -1], tail: [deg + 96, deg + 100, deg + 96] }
}

function herPose(t: number, gaze: Point, seat: Seat): HerPose {
  const centre = herCentre(t, seat)
  const past = sub(herCentre(t - 0.055, seat), centre)
  const pose: HerPose = {
    ...herStanding(centre),
    grow: clamp(spring(t, T.grow, 14, 8), 0, 1.1),
    headLag: mul(past, 0.5),
    sway: clamp((herCentre(t - 0.1, seat)[0] - centre[0]) * 0.16, -9, 9),
  }
  if (t < T.look) return t < T.look - 0.25 ? pose : { ...pose, look: [5, 1], headTilt: 3, mood: 'surprised' }
  const idle: [Point, Point] = [add(centre, [56, 2]), add(centre, [-56, 2])]
  if (t < T.wrong) {
    const pointing = ease.inOut(span(t, T.point, 0.24))
    return { ...pose, look: [6, 1], headTilt: 4, mood: t < T.point ? 'surprised' : t < T.open ? 'delighted' : 'happy', hands: [add(centre, mix([56, 2], [72, -58], pointing)), idle[1]], elbows: [1, 1] }
  }
  if (t < T.open2 - 0.36) {
    return { ...pose, look: [5, 2], mood: 'surprised', headTilt: -5, hands: [add(centre, [58, -52]), add(centre, [-58, -52])], elbows: [1, -1] }
  }
  if (t < T.fixed) return { ...pose, look: [6, 2], headTilt: 5, hands: [add(centre, [70, -44]), idle[1]], elbows: [1, 1] }
  if (t < T.leave) {
    const { inner, outer, hop, ...face } = mirrorGag(t)
    const at = add(centre, [0, -hop])
    return { ...pose, ...face, centre: at, hands: [add(at, inner), add(at, outer)] }
  }
  if (t < T.follow) return { ...pose, look: [6, 0], mood: 'delighted', headTilt: 3, hands: [add(centre, [82 + 10 * Math.sin((t - T.leave) * 22), -72]), idle[1]], elbows: [1, 1] }
  if (t < T.sit) {
    const size = clamp(spring(t, T.follow + 0.1, 14), 0, 1.1)
    return { ...pose, look: [5, 2], hands: [add(centre, [74, -6]), add(centre, [-52, 0])], trident: { deg: -90, shaft: 82, size }, tail: sweep(centre) }
  }
  const u = span(t, T.sit, 0.4)
  const seated = seatedPose(t - T.sit, mul(gaze, span(t, CHASE_SECONDS - 0.6, 0.6)), seat)
  if (u === 1) return seated
  const [a, b, c] = seated.tail
  const swap: Point = [4, 18]
  const passed = u > 0.5
  const near: Point = passed ? mix(swap, SEATED.nearHand, 2 * u - 1) : mix([74, -5], swap, 2 * u)
  const far: Point = passed ? mix(swap, SEATED.farHand, 2 * u - 1) : mix([-52, 0], swap, 2 * u)
  return {
    ...seated, centre, headLag: pose.headLag, tailLength: lerp(1, SEATED.tailLength, u), tailTilt: SEATED.tailTilt * u, tailLag: mul(SEATED.tailLag, u),
    tail: [lerp(104, a, u), lerp(158, b, u), lerp(214, c, u)],
    hands: [add(centre, near), add(centre, far)],
    trident: { deg: lerp(-90, SEATED.trident.deg, u), shaft: lerp(82, SEATED.trident.shaft, u) },
    tridentHand: passed ? 'far' : 'near',
  }
}

function cursorAt(t: number): Shape[] {
  if (t < T.point + 0.12 || t > T.fixed + 0.5) return []
  const fingertip: Point = [HER_MARK + 80, ledge + HER_HEIGHT - 62]
  const dither: Point = [454, 196]
  const at = path(
    [T.point + 0.12, fingertip], [T.open, LEGS_LABEL, ease.inOutCubic], [T.wrong + 0.06, LEGS_LABEL],
    [T.wrong + 0.34, dither], [T.open2 - 0.34, dither], [T.open2, LYING_LABEL, ease.inOutCubic], [T.fixed, LYING_LABEL], [T.fixed + 0.3, [452, 170]],
  )(t)
  const press = hump(t, T.open - 0.04, T.open + 0.06) + hump(t, T.open + 0.1, T.open + 0.2) + hump(t, T.open2 - 0.04, T.open2 + 0.06) + hump(t, T.open2 + 0.1, T.open2 + 0.2)
  const sorry = t > T.wrong + 0.34 && t < T.open2 - 0.34 ? 5 * Math.sin(t * 26) : 0
  return drawCursor(add(at, [sorry, 0]), spring(t, T.point + 0.12, 14, 10) * (1 - 0.18 * press) * (1 - span(t, T.fixed + 0.25, 0.2)))
}

function splash(at: Point, t: number): Shape[] {
  if (t <= 0 || t >= 0.6) return []
  return [-64, -34, 0, 34, 64].map((lean, i): Shape => {
    const speed = 260 + 60 * ((i * 2) % 3)
    const drop = (when: number) => add(at, [Math.sin((lean * Math.PI) / 180) * speed * 0.7 * when, -Math.cos((lean * Math.PI) / 180) * speed * when + 480 * when ** 2])
    return { kind: 'path', d: strokePath([drop(Math.max(0, t - 0.06)), drop(t)]), stroke: INK, width: 5 * (1 - t / 0.6) + 0.8 }
  })
}

function clap(at: Point, u: number): Shape[] {
  if (u <= 0 || u >= 1) return []
  return [-90, -50, -130, 90, 50, 130].map((deg): Shape => ({ kind: 'path', d: strokePath([add(at, polar(deg, 14 + 16 * u)), add(at, polar(deg, 24 + 26 * u))]), stroke: INK, width: 3.6 * (1 - u) + 0.6 }))
}

function chase(t: number, gaze: Point, seat: Seat): Frame {
  const reverse = t < T.fixed ? drawHim(reversePose(t)) : []
  const twin = t >= T.fixed ? twinPose(t) : null
  const diving = t > T.dive + 0.2
  const clicks: [time: number, at: Point][] = [[T.open, LEGS_LABEL], [T.open + 0.14, LEGS_LABEL], [T.open2, LYING_LABEL], [T.open2 + 0.14, LYING_LABEL]]
  const landings: [time: number, x: number, reach: number][] = [
    [T.legs + 0.1, HIS_MARK, 40], [T.grow + 0.1, HER_MARK, 40], [T.flopped, 530, 70], [T.flopped + 0.4, 530, 70], [T.fixed + 0.3, TWIN_X, 40],
    [T.cheer + 0.52, HER_MARK, 34], [T.cheer + 0.52, TWIN_X, 34],
    ...[...HER_HOPS, ...TWIN_HOPS].map(([, end, , x]): [number, number, number] => [end, x, 30]),
  ]
  const twinShapes = twin ? drawHer(twin) : []
  return {
    behindLedge: diving ? twinShapes : [],
    front: [
      ...reverse,
      ...(diving ? [] : twinShapes),
      ...drawHer(herPose(t, gaze, seat)),
      ...clicks.flatMap(([time, at]) => (t > time && t < time + 0.3 ? [pulseRing(at, (t - time) / 0.3)] : [])),
      ...clap([(HER_MARK + TWIN_X) / 2, ledge + HER_HEIGHT - 86], (t - T.highFive) / 0.28),
      ...splash([762, ledge + 60], t - T.splash),
      ...landings.flatMap(([time, x, reach]) => landingTicks([x, ledge], reach, (t - time) / 0.24)),
      ...cursorAt(t),
    ],
  }
}

const PEEK = { x: 524, spotted: 1.5, wave: 1.9, waved: 2.9 }

function peekingFish(peek: number, ducked = 0): Shape[] {
  if (peek <= 0) return []
  const up = keyframes([0, 0], [0.45, 1, ease.overshoot], [PEEK.waved - 0.3, 1], [PEEK.waved - 0.1, 0])(peek) * (1 - ducked)
  if (up <= 0) return []
  const caught = peek > PEEK.spotted
  return drawHim({
    ...himStanding,
    centre: [PEEK.x, ledge + lerp(112, 46, up)],
    look: peek < 0.8 ? [-0.7, -0.1] : [0.9, caught ? -0.3 : 0.1],
    bulge: caught ? 1.3 : 1,
    crest: caught ? 0.8 : 0,
    topTilt: 2 * Math.sin(peek * 6),
  })
}

function restingPose({ seated, peek }: Act, gaze: Point, seat: Seat): HerPose {
  const pose = seatedPose(seated, gaze, seat)
  const attention = span(peek, PEEK.spotted, 0.12) - span(peek, PEEK.waved + 0.1, 0.4)
  if (attention <= 0) return pose
  const waving = span(peek, PEEK.wave, 0.16) - span(peek, PEEK.waved, 0.2)
  const wave = add(seat.wave, [9 * Math.sin(peek * 22), 0])
  return {
    ...pose,
    look: mix(gaze, [-6, 1.5], attention),
    headTilt: lerp(pose.headTilt, -5, attention),
    mood: peek < PEEK.wave ? 'surprised' : peek < PEEK.waved + 0.1 ? 'delighted' : 'happy',
    eyes: 'open',
    hands: [mix(pose.hands[0], add(seat.at, wave), waving), pose.hands[1]],
  }
}

const rest = (act: Act, gaze: Point, seat: Seat): Frame => ({ behindLedge: peekingFish(act.peek), front: drawHer(restingPose(act, gaze, seat)) })

const M = { press: 0.46, turn: 0.64, turned: 1.2, sprout: 1.24, surface: 1.95 }
export const BECOMES_HIM_AT = M.turned
const HER_TOOLBAR: Point = [-40, -146]

function transformingHer(act: Act, gaze: Point, seat: Seat): Shape[] {
  const t = act.time
  const settling = span(t, 0, 0.14)
  const resting = restingPose(act, gaze, seat)
  const seated = seatedPose(act.seated, [0, 0], seat)
  const nearHand = mix(resting.hands[0], seated.hands[0], settling)
  const u = span(t, M.turn, M.turned - M.turn)
  const deg = 180 * ease.inOut(u)
  const centre = add(mix(seated.centre, [HIS_MARK, ledge + HIS_HEIGHT - AIRBORNE], u), [0, -70 * Math.sin(u * Math.PI)])
  const away = 1 - span(t, M.turn, 0.22)
  const offset = (hand: Point) => add(centre, rotate(sub(hand, seat.at), deg))
  return drawHer({
    ...seated, centre, deg,
    grow: 1 - span(t, M.turn + 0.08, 0.24),
    tailTilt: seated.tailTilt * (1 - u),
    tailLag: rotate(mul(seated.tailLag, 1 - u), deg),
    headTilt: lerp(resting.headTilt, seated.headTilt, settling) * (1 - u),
    tail: seated.tail.map((a) => a + deg) as HerPose['tail'],
    hands: [offset(nearHand), offset(seated.hands[1])],
    trident: { ...SEATED.trident, size: away },
    look: mix(resting.look, [-3, t < M.turn ? -3 : 0], settling),
    mood: 'surprised',
    eyes: 'open',
    selected: span(t, 0, 0.08) - span(t, M.turn, 0.2),
    reversed: span(t, M.press + 0.04, 0.12),
  })
}

const AIRBORNE = 26

function rebornHim(t: number): Shape[] {
  const amazed = t < M.surface + 0.1
  return drawHim({
    ...himStanding,
    centre: [HIS_MARK, ledge + HIS_HEIGHT - AIRBORNE * (1 - ease.inOut(span(t, M.sprout, 0.18))) + 7 * ring(t, M.sprout + 0.18, 4, 8)],
    formed: spring(t, M.sprout, 13, 9),
    legs: clamp(spring(t, M.sprout, 16, 9), 0, 1.12),
    eye: Math.max(0, spring(t, M.sprout + 0.06, 17)),
    fins: Math.max(0, spring(t, M.sprout + 0.12, 17)),
    look: amazed ? [0.1, 0.95] : [0.45, 0.1],
    bulge: amazed ? 1.2 : 1,
    mouth: amazed ? 0.5 : 0.12,
    blink: hump(t, 1.86, 1.98) > 0,
    topTilt: 1.4 * Math.sin((t - TRANSFORM_SECONDS + CHASE_RESUMES_AT) * 5) * span(t, M.sprout + 0.3, 0.3),
  })
}

function transform(act: Act, gaze: Point, seat: Seat): Frame {
  const t = act.time
  const behindLedge = peekingFish(act.peek, span(t, 0, 0.16))
  const surfaced = ease.overshoot(span(t, M.surface, 0.5))
  if (surfaced > 0) behindLedge.push(...drawHer({ ...herStanding([HER_MARK, lerp(ledge + 90, ledge + HER_HEIGHT, surfaced)]), grow: 0 }))
  const size = t < M.turn ? clamp(spring(t, 0.04, 15, 11), 0, 1.08) : 1 - span(t, M.turn, 0.12)
  const ripple = span(t, 0, 0.35)
  return {
    behindLedge,
    front: [
      ...(t < M.turned ? transformingHer(act, gaze, seat) : rebornHim(t)),
      ...drawToolbar(add(seat.at, HER_TOOLBAR), size, keyframes([M.press - 0.12, 0], [M.press, 1])(t)),
      ...(ripple < 1 ? [pulseRing(seat.at, ripple)] : []),
      ...landingTicks([HIS_MARK, ledge], 40, (t - M.sprout - 0.18) / 0.24),
    ],
  }
}

export function paint(act: Act, gaze: Point, seat: Seat): Frame {
  if (act.name === 'chase') return chase(act.time, gaze, seat)
  if (act.name === 'transform') return transform(act, gaze, seat)
  return rest(act, gaze, seat)
}
