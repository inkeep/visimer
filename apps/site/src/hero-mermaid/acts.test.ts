import { describe, expect, it } from 'vitest'
import { advance, CHASE_SECONDS, click, opening, PEEK_SECONDS, settled, TRANSFORM_SECONDS, type Act } from './acts'
import { BECOMES_HIM_AT, paint as paintScene, seatFor, STAGE } from './scene'

const paint = (act: Act, gaze: [number, number]) => paintScene(act, gaze, seatFor(Infinity))

const play = (act: Act, seconds: number, step = 1 / 60) => {
  let next = act
  for (let t = 0; t < seconds; t += step) next = advance(next, step)
  return next
}
const labels = (act: Act) => {
  const { behindLedge, front } = paint(act, [0, 0])
  return [...behindLedge, ...front].flatMap((shape) => (shape.kind === 'label' ? [shape.text] : [])).sort()
}

describe('hero mermaid acts', () => {
  it('plays the chase once and then rests', () => {
    expect(play(opening, CHASE_SECONDS - 0.1).name).toBe('chase')
    expect(play(opening, CHASE_SECONDS + 0.1).name).toBe('rest')
    expect(play(opening, 120).name).toBe('rest')
  })

  it('ignores clicks until she is resting', () => {
    const chasing = play(opening, 2)
    expect(click(chasing)).toBe(chasing)
    const transforming = play(click(settled), 1)
    expect(click(transforming)).toBe(transforming)
  })

  it('transforms her on a click, replays the chase and can be clicked again', () => {
    let act = settled
    for (let round = 0; round < 3; round++) {
      act = click(act)
      expect(act.name).toBe('transform')
      act = play(act, TRANSFORM_SECONDS + 0.1)
      expect(act.name).toBe('chase')
      act = play(act, CHASE_SECONDS)
      expect(act.name).toBe('rest')
    }
  })

  it('has only her on stage at rest, and both of them once the new mermaid arrives', () => {
    expect(labels(settled)).toEqual(['fish', 'human'])
    expect(labels({ ...click(settled), time: 1.7 })).toEqual(['fish', 'human'])
    expect(labels({ ...click(settled), time: TRANSFORM_SECONDS - 0.05 })).toEqual(['fish', 'fish', 'human', 'human'])
  })

  it('fixes the reverse mermaid one label at a time until there are two mermaids', () => {
    const story = Array.from({ length: Math.round(CHASE_SECONDS * 60) }, (_, i) => labels({ ...opening, time: i / 60 }).join(' '))
    let from = 0
    for (const beat of ['fish fish human human', 'fish fish hum human', 'fish fish fish human', 'fish fish hum human', 'fish fish human human', 'fish human']) {
      const at = story.indexOf(beat, from)
      expect(at, beat).toBeGreaterThanOrEqual(from)
      from = at + 1
    }
    expect(story.at(-1)).toBe('fish human')
  })

  it.each([
    ['her shape to his', click(settled), BECOMES_HIM_AT],
    ['the transformation to the chase', click(settled), TRANSFORM_SECONDS],
    ['the chase to rest', opening, CHASE_SECONDS],
  ])('does not move the labels from %s', (_, act, seconds) => {
    const labelsAt = (time: number) => {
      const { behindLedge, front } = paint(play(act, time, 1 / 240), [-6, -2])
      return [...behindLedge, ...front].flatMap((shape) => (shape.kind === 'label' ? [{ text: shape.text, at: shape.at, deg: shape.deg }] : [])).sort((a, b) => a.text.localeCompare(b.text) || a.at[0] - b.at[0])
    }
    const before = labelsAt(seconds - 0.01)
    const after = labelsAt(seconds + 0.01)
    expect(after.map(({ text }) => text)).toEqual(before.map(({ text }) => text))
    after.forEach(({ at, deg }, i) => {
      expect(Math.hypot(at[0] - before[i].at[0], at[1] - before[i].at[1])).toBeLessThan(6)
      expect(Math.abs(deg - before[i].deg)).toBeLessThan(6)
    })
  })

  it.each([30, 35, 43, 55, 70])('keeps her on screen at rest and while she waves, with %d units past the corner', (room) => {
    const rightOf = (d: string) => {
      const oval = d.match(/^M(-?[\d.]+) -?[\d.]+a([\d.]+)/)
      return oval ? Number(oval[1]) + 2 * Number(oval[2]) : Math.max(...[...d.matchAll(/[MLQ ](-?[\d.]+) -?[\d.]+/g)].map((match) => Number(match[1])))
    }
    const rightmost = (act: Act) =>
      Math.max(...paintScene(act, [0, 0], seatFor(room)).front.flatMap((shape) => (shape.kind === 'path' && shape.fill && !shape.transform ? [rightOf(shape.d) + (shape.width ?? 0) / 2] : [])))
    let furthest = 0
    for (let seated = 1.6; seated < 14; seated += 0.05) furthest = Math.max(furthest, rightmost({ ...settled, seated }))
    expect(furthest).toBeGreaterThan(STAGE.cliff)
    for (let peek = 0; peek < PEEK_SECONDS; peek += 0.02) furthest = Math.max(furthest, rightmost({ ...settled, peek }))
    expect(furthest - STAGE.cliff).toBeLessThan(room)
  })

  it('draws the same shapes in the same places as the chase ends and she rests', () => {
    const shapesAt = (act: Act) => paint(act, [-6, -2]).front.map((shape) => (shape.kind === 'path' ? (shape.d.match(/-?[\d.]+/g) ?? []).map(Number) : shape.at))
    const last = play(opening, CHASE_SECONDS - 0.02, 1 / 240)
    const first = play(opening, CHASE_SECONDS + 0.02, 1 / 240)
    expect([last.name, first.name]).toEqual(['chase', 'rest'])
    const before = shapesAt(last)
    const after = shapesAt(first)
    expect(after.map((numbers) => numbers.length)).toEqual(before.map((numbers) => numbers.length))
    after.forEach((numbers, i) => numbers.forEach((value, k) => expect(Math.abs(value - before[i][k])).toBeLessThan(4)))
  })

  it('gives each stage of the fix the body its labels describe', () => {
    const fills = (time: number) => {
      const shapes = paint({ ...opening, time }, [0, 0]).front
      return { lime: shapes.filter((shape) => shape.kind === 'path' && shape.fill === 'var(--accent)').length, labels: labels({ ...opening, time }).join(' ') }
    }
    const reverse = fills(1.95)
    const wholeFish = fills(4.2)
    const twoMermaids = fills(6.4)
    expect(reverse.labels).toBe('fish fish human human')
    expect(wholeFish).toEqual({ labels: 'fish fish fish human', lime: reverse.lime + 5 })
    expect(twoMermaids).toEqual({ labels: 'fish fish human human', lime: reverse.lime + 4 })
  })

  it('changes her into the reverse mermaid in one frame, keeping both nodes and the way the arrow points', () => {
    const heightOf = (numbers: number[]) => {
      const ys = numbers.filter((_, i) => i % 2 === 1)
      return Math.max(...ys) - Math.min(...ys)
    }
    const filledAt = (time: number) =>
      paint({ ...click(settled), time }, [0, 0]).front
        .flatMap((shape) => (shape.kind === 'path' && shape.fill && !shape.transform ? [(shape.d.match(/-?[\d.]+/g) ?? []).map(Number)] : []))
        .sort((a, b) => heightOf(a) - heightOf(b))
    const [arrowBefore, ...nodesBefore] = filledAt(BECOMES_HIM_AT - 0.001)
    const [arrowAfter, ...nodesAfter] = filledAt(BECOMES_HIM_AT + 0.001)
    expect([nodesBefore.length, nodesAfter.length]).toEqual([2, 2])
    expect(arrowAfter).toHaveLength(arrowBefore.length)
    arrowAfter.forEach((value, i) => expect(Math.abs(value - arrowBefore[i])).toBeLessThan(3))
  })

  it('starts a click from wherever her hands are, even in the middle of a wave', () => {
    const handsIn = (act: Act) =>
      paint(act, [4, 1]).front.flatMap((shape) => (shape.kind === 'path' && shape.fill === 'var(--ink)' && shape.d.includes('a') ? [(shape.d.match(/-?[\d.]+/g) ?? []).slice(0, 2).map(Number)] : []))
    for (const peek of [-1, 1.7, 2.2, 2.6, 3]) {
      const resting: Act = { ...settled, peek }
      const before = handsIn(resting)
      const after = handsIn({ ...click(resting), time: 0.001 })
      expect([before.length, after.length]).toEqual([2, 2])
      after.forEach(([x, y], i) => expect(Math.hypot(x - before[i][0], y - before[i][1])).toBeLessThan(3))
    }
  })

  it('lets the peeking fish duck when she is clicked, and not pop back afterwards', () => {
    const peeking = play(settled, 6.4)
    const fish = (act: Act) => paint(act, [0, 0]).behindLedge.length
    expect(fish(peeking)).toBeGreaterThan(0)
    const clicked = click(peeking)
    expect(paint(clicked, [0, 0]).behindLedge).toEqual(paint(peeking, [0, 0]).behindLedge)
    expect(fish(play(clicked, 0.5))).toBe(0)
    expect(play(clicked, TRANSFORM_SECONDS + CHASE_SECONDS).peek).toBeLessThan(0)
  })
})
