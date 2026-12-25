import { describe, expect, it } from 'vitest'
import { advance, click, FIX_SECONDS, opening, REVERSE_SECONDS, settled, type Act } from './acts'
import { drawTrident, type Shape } from './figures'
import { FIXED_AT, paint as paintScene, REVERSED_AT, seatFor, STAGE } from './scene'

const paint = (act: Act, gaze: [number, number] = [0, 0]) => paintScene(act, gaze, seatFor(Infinity))
const play = (act: Act, seconds: number, step = 1 / 60) => {
  let next = act
  for (let t = 0; t < seconds; t += step) next = advance(next, step)
  return next
}
const labels = (act: Act) =>
  paint(act)
    .flatMap((shape) => (shape.kind === 'label' && shape.text !== 'Reverse direction' ? [shape] : []))
    .sort((a, b) => a.at[1] - b.at[1])
    .map((shape) => shape.text)
const pathNumbers = (shape: Shape) => (shape.kind === 'path' ? (shape.d.match(/-?[\d.]+/g) ?? []).map(Number) : [...shape.at])

describe('hero mermaid acts', () => {
  it('turns the reverse mermaid into a mermaid once and then rests', () => {
    expect(labels({ ...opening, time: 1 })).toEqual(['fish', 'human'])
    expect(labels({ ...opening, time: 6.2 })).toEqual(['human', 'fish'])
    expect(play(opening, FIX_SECONDS - 0.1).name).toBe('fix')
    expect(play(opening, FIX_SECONDS + 0.1).name).toBe('rest')
    expect(play(opening, 120).name).toBe('rest')
  })

  it('reverses her on a click, fixes her again and can be clicked again', () => {
    let act = settled
    for (let round = 0; round < 3; round++) {
      expect(labels(act)).toEqual(['human', 'fish'])
      act = click(act)
      expect(act.name).toBe('reverse')
      act = play(act, REVERSE_SECONDS + 0.1)
      expect(act.name).toBe('fix')
      expect(labels(act)).toEqual(['fish', 'human'])
      act = play(act, FIX_SECONDS)
      expect(act.name).toBe('rest')
    }
  })

  it('ignores clicks until she is resting', () => {
    for (const busy of [play(opening, 2), play(click(settled), 1)]) expect(click(busy)).toBe(busy)
  })

  it('lets only the mermaid pull the trident out of the ledge', () => {
    const buttAt = (act: Act) => pathNumbers(paint(act)[0]).slice(0, 2)
    const stuck = buttAt(opening)
    const moved = (act: Act) => Math.hypot(...buttAt(act).map((value, i) => value - stuck[i]))
    const times = Array.from({ length: Math.floor(FIX_SECONDS / 0.02) }, (_, i) => i * 0.02)
    expect(stuck[1]).toBeCloseTo(STAGE.ledge, 0)
    expect(Math.max(...times.filter((time) => time < FIXED_AT).map((time) => moved({ ...opening, time })))).toBeLessThan(1)
    expect(Math.max(...times.filter((time) => time > FIXED_AT).map((time) => moved({ ...opening, time })))).toBeGreaterThan(50)
    expect(moved(settled)).toBeLessThan(1)
  })

  it('keeps the mermaid where she is turned over, since a tail cannot walk', () => {
    const headAt = (time: number) => paint({ ...opening, time }).flatMap((shape) => (shape.kind === 'label' && shape.text === 'human' ? [shape.at] : []))[0]
    const [turnedOverAt] = headAt(FIXED_AT + 0.01)
    for (let time = FIXED_AT + 0.01; time < FIX_SECONDS; time += 0.05) expect(Math.abs(headAt(time)[0] - turnedOverAt)).toBeLessThan(5)
  })

  it('never has more than one character on stage', () => {
    for (let time = 0; time < FIX_SECONDS; time += 0.05) expect(labels({ ...opening, time })).toHaveLength(2)
    for (let time = 0; time < REVERSE_SECONDS; time += 0.05) expect(labels({ ...click(settled), time })).toHaveLength(2)
  })

  it.each([
    ['fixing', opening, FIXED_AT],
    ['reversing', click(settled), REVERSED_AT],
  ])('swaps bodies in one frame while %s, keeping both nodes, their labels and the way the arrow points', (_, act, at) => {
    const heightOf = (numbers: number[]) => {
      const ys = numbers.filter((_, i) => i % 2 === 1)
      return Math.max(...ys) - Math.min(...ys)
    }
    const nodesAt = (time: number) => {
      const shapes = paint({ ...act, time })
      const trident = drawTrident([0, 0], 0).length
      const filled = shapes.slice(trident).filter((shape) => shape.kind === 'path' && shape.fill && !shape.transform).map(pathNumbers).sort((a, b) => heightOf(a) - heightOf(b))
      return { arrow: filled[0], nodes: filled.length - 1, labels: shapes.flatMap((shape) => (shape.kind === 'label' && shape.text !== 'Reverse direction' ? [shape] : [])).sort((a, b) => a.at[1] - b.at[1]) }
    }
    const before = nodesAt(at - 0.001)
    const after = nodesAt(at + 0.001)
    expect([before.nodes, after.nodes]).toEqual([2, 2])
    after.arrow.forEach((value, i) => expect(Math.abs(value - before.arrow[i])).toBeLessThan(3))
    after.labels.forEach(({ text, at: [x, y], deg }, i) => {
      expect(text).toBe(before.labels[i].text)
      expect(Math.abs(deg)).toBeLessThan(6)
      expect(Math.abs(before.labels[i].deg)).toBeLessThan(6)
      expect(Math.hypot(x - before.labels[i].at[0], y - before.labels[i].at[1])).toBeLessThan(3)
    })
  })

  it.each([
    ['the fix to rest', opening, FIX_SECONDS, 'rest'],
    ['the reversal to the next fix', click(settled), REVERSE_SECONDS, 'fix'],
  ])('does not jump from %s', (_, act, seconds, next) => {
    const last = play(act, seconds - 0.02, 1 / 240)
    const first = play(act, seconds + 0.02, 1 / 240)
    expect([last.name, first.name]).toEqual([act.name, next])
    const before = paint(last, [-6, -2]).map(pathNumbers)
    const after = paint(first, [-6, -2]).map(pathNumbers)
    expect(after.map((numbers) => numbers.length)).toEqual(before.map((numbers) => numbers.length))
    after.forEach((numbers, i) => numbers.forEach((value, k) => expect(Math.abs(value - before[i][k])).toBeLessThan(5)))
  })

  it.each([1.6, 4.5, 6])('starts a click from wherever she is after sitting for %d seconds', (seated) => {
    const resting: Act = { ...settled, seated }
    const bodyAndArms = (act: Act) => {
      const shapes = paint(act, [-6, -2])
      const face = shapes.findIndex((shape) => shape.kind === 'label' && shape.text === 'human') + 1
      return [...shapes.slice(0, face), ...shapes.slice(-2)].map(pathNumbers)
    }
    const before = bodyAndArms(resting)
    const after = bodyAndArms(click(resting))
    expect(after.map((numbers) => numbers.length)).toEqual(before.map((numbers) => numbers.length))
    after.forEach((numbers, i) => numbers.forEach((value, k) => expect(Math.abs(value - before[i][k])).toBeLessThan(1)))
  })

  it.each([20, 25, 30, 35, 43, 55, 70])('keeps everyone and the toolbar on screen with %d units past the corner', (room) => {
    const rightOf = (d: string) => {
      const oval = d.match(/^M(-?[\d.]+) -?[\d.]+a([\d.]+)/)
      return oval ? Number(oval[1]) + 2 * Number(oval[2]) : Math.max(...[...d.matchAll(/[MLQ ](-?[\d.]+) -?[\d.]+/g)].map((match) => Number(match[1])))
    }
    const rightEdge = (shape: Shape) => {
      if (shape.kind !== 'path' || !shape.fill) return -Infinity
      const [x, scale] = shape.transform ? shape.transform.match(/^translate\((\S+) \S+\) scale\((\S+)\)$/)!.slice(1).map(Number) : [0, 1]
      return x + scale * (rightOf(shape.d) + (shape.width ?? 0) / 2)
    }
    const moments: Act[] = []
    for (let seated = 1.6; seated < 14; seated += 0.05) moments.push({ ...settled, seated })
    for (let time = 0; time < FIX_SECONDS; time += 0.02) moments.push({ ...opening, time })
    for (let time = 0; time < REVERSE_SECONDS; time += 0.02) moments.push({ ...click(settled), time })
    const furthest = Math.max(...moments.flatMap((act) => paintScene(act, [0, 0], seatFor(room)).map(rightEdge)))
    expect(furthest).toBeGreaterThan(STAGE.cliff)
    expect(furthest - STAGE.cliff).toBeLessThan(room)
  })

  it.each([20, 25, 30, 35, 43, 55, 70])('keeps the trident at the same distance from the mermaid with %d units past the corner', (room) => {
    const tridentGap = (seatRoom: number) => {
      const shapes = paintScene(settled, [0, 0], seatFor(seatRoom))
      const shaftX = pathNumbers(shapes[0])[0]
      const headX = shapes.flatMap((shape) => (shape.kind === 'label' && shape.text === 'human' ? [shape.at[0]] : []))[0]
      return headX - shaftX
    }
    expect(tridentGap(room)).toBeCloseTo(tridentGap(Infinity), 1)
  })

  it.each([20, 30, 43])('does not jump across act transitions with %d units past the corner', (room) => {
    for (const [act, seconds] of [
      [opening, FIX_SECONDS],
      [click(settled), REVERSE_SECONDS],
    ] as const) {
      const last = play(act, seconds - 0.02, 1 / 240)
      const first = play(act, seconds + 0.02, 1 / 240)
      const before = paintScene(last, [-6, -2], seatFor(room)).map(pathNumbers)
      const after = paintScene(first, [-6, -2], seatFor(room)).map(pathNumbers)
      expect(after.map((numbers) => numbers.length)).toEqual(before.map((numbers) => numbers.length))
      after.forEach((numbers, i) => numbers.forEach((value, k) => expect(Math.abs(value - before[i][k])).toBeLessThan(5)))
    }
  })
})
