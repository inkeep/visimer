export type Point = [x: number, y: number]
export type Corner = [x: number, y: number, radius?: number]

export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x))
export const lerp = (a: number, b: number, u: number) => a + (b - a) * u
export const mod = (x: number, n: number) => ((x % n) + n) % n
export const span = (t: number, from: number, seconds: number) => clamp((t - from) / seconds)

export const add = (a: Point, b: Point): Point => [a[0] + b[0], a[1] + b[1]]
export const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]]
export const mul = (a: Point, k: number): Point => [a[0] * k, a[1] * k]
export const len = (a: Point) => Math.hypot(a[0], a[1])
export const mix = (a: Point, b: Point, u: number): Point => [lerp(a[0], b[0], u), lerp(a[1], b[1], u)]
export const angleOf = (v: Point) => (Math.atan2(v[1], v[0]) * 180) / Math.PI
export const polar = (deg: number, r = 1): Point => [Math.cos((deg * Math.PI) / 180) * r, Math.sin((deg * Math.PI) / 180) * r]
const norm = (a: Point): Point => mul(a, 1 / (len(a) || 1))
export const toward = (from: Point, to: Point, distance: number) => add(from, mul(norm(sub(to, from)), distance))
export const rotate = (p: Point, deg: number): Point => {
  const [c, s] = polar(deg)
  return [p[0] * c - p[1] * s, p[0] * s + p[1] * c]
}
export const place = (p: Point, origin: Point, deg: number) => add(origin, rotate(p, deg))

export const ease = {
  inOut: (u: number) => (u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2),
  inOutCubic: (u: number) => (u < 0.5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2),
  overshoot: (u: number) => 1 + 2.7 * (u - 1) ** 3 + 1.7 * (u - 1) ** 2,
}

type Key<V> = [time: number, value: V, easing?: (u: number) => number]
const keyed = <V>(blend: (a: V, b: V, u: number) => V) =>
  (...keys: Key<V>[]) =>
  (t: number): V => {
    const next = keys.findIndex(([time]) => t < time)
    if (next === 0) return keys[0][1]
    if (next === -1) return keys[keys.length - 1][1]
    const [t0, from] = keys[next - 1]
    const [t1, to, easing = ease.inOut] = keys[next]
    return blend(from, to, easing((t - t0) / (t1 - t0)))
  }
export const keyframes = keyed(lerp)
export const path = keyed(mix)

export const hump = (t: number, from: number, to: number) => (t <= from || t >= to ? 0 : Math.sin(((t - from) / (to - from)) * Math.PI))
export const ring = (t: number, from: number, frequency: number, decay: number) =>
  t < from ? 0 : Math.sin((t - from) * frequency * 2 * Math.PI) * Math.exp(-(t - from) * decay)
export const spring = (t: number, from: number, frequency = 15, decay = 9) =>
  t <= from ? 0 : 1 - Math.exp(-(t - from) * decay) * Math.cos((t - from) * frequency)

export function curve(points: Point[], samples = 6): Point[] {
  const out: Point[] = []
  const at = (i: number) => points[clamp(i, 0, points.length - 1)]
  for (let i = 0; i < points.length - 1; i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)]
    for (let k = 0; k < samples; k++) {
      const u = k / samples
      const axis = (n: 0 | 1) =>
        0.5 * (2 * b[n] + (c[n] - a[n]) * u + (2 * a[n] - 5 * b[n] + 4 * c[n] - d[n]) * u ** 2 + (3 * b[n] - a[n] - 3 * c[n] + d[n]) * u ** 3)
      out.push([axis(0), axis(1)])
    }
  }
  return [...out, points[points.length - 1]]
}

export function bend(from: Point, to: Point, upper: number, lower: number, side: number): [joint: Point, end: Point] {
  const reach = clamp(len(sub(to, from)), Math.abs(upper - lower) + 0.01, upper + lower - 0.01)
  const dir = norm(sub(to, from))
  const along = (upper ** 2 - lower ** 2 + reach ** 2) / (2 * reach)
  const out = Math.sqrt(Math.max(0, upper ** 2 - along ** 2)) * side
  return [add(add(from, mul(dir, along)), [-dir[1] * out, dir[0] * out]), add(from, mul(dir, reach))]
}

const n = (value: number) => String(Math.round(value * 10) / 10)
const xy = (p: Point | Corner) => `${n(p[0])} ${n(p[1])}`

export function strokePath(points: Point[]) {
  const last = points.length - 1
  if (last === 1) return `M${xy(points[0])}L${xy(points[1])}`
  let d = `M${xy(points[0])}`
  for (let i = 1; i < last; i++) d += `Q${xy(points[i])} ${xy(i === last - 1 ? points[last] : mix(points[i], points[i + 1], 0.5))}`
  return d
}

export function roundedPath(corners: Corner[], radius: number) {
  const count = corners.length
  const d = corners.map((corner, i) => {
    const at: Point = [corner[0], corner[1]]
    const inset = (other: Corner) => {
      const q: Point = [other[0], other[1]]
      return toward(at, q, Math.min(corner[2] ?? radius, len(sub(q, at)) / 2))
    }
    return `${i ? 'L' : 'M'}${xy(inset(corners[(i + count - 1) % count]))}Q${xy(at)} ${xy(inset(corners[(i + 1) % count]))}`
  })
  return `${d.join('')}Z`
}

export const ovalPath = (c: Point, rx: number, ry = rx) => `M${n(c[0] - rx)} ${n(c[1])}a${n(rx)} ${n(ry)} 0 1 0 ${n(2 * rx)} 0a${n(rx)} ${n(ry)} 0 1 0 ${n(-2 * rx)} 0Z`
