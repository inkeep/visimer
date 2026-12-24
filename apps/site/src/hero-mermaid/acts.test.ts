import { describe, expect, it } from 'vitest'
import { advance, CHASE_SECONDS, click, opening, REVERSE_SECONDS, settled, SWAT_SECONDS, type Act } from './acts'
import { paint } from './scene'

const play = (act: Act, seconds: number, step = 1 / 60) => {
  let next = act
  for (let t = 0; t < seconds; t += step) next = advance(next, step)
  return next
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
    const reversing = play(click(settled), 1)
    expect(click(reversing)).toBe(reversing)
  })

  it('reverses her on a click and lets her get back up', () => {
    const clicked = click(settled)
    expect(clicked.name).toBe('reverse')
    expect(play(clicked, REVERSE_SECONDS + 0.1).name).toBe('rest')
  })

  it('swats the toolbar away on every third click', () => {
    let act = settled
    const names: string[] = []
    for (let i = 0; i < 6; i++) {
      act = click(act)
      names.push(act.name)
      act = play(act, REVERSE_SECONDS + 0.1)
    }
    expect(names).toEqual(['reverse', 'reverse', 'swat', 'reverse', 'reverse', 'swat'])
  })

  it.each([
    ['chase to rest', opening, CHASE_SECONDS],
    ['reverse to rest', click(settled), REVERSE_SECONDS],
    ['swat to rest', { ...click(settled), name: 'swat' } as Act, SWAT_SECONDS],
  ])('does not jump from %s', (_, act, seconds) => {
    const numbers = (at: Act) => paint(at, [-6, -2]).front.flatMap((shape) => (shape.kind === 'label' ? shape.at : (shape.d.match(/-?[\d.]+/g) ?? []).map(Number)))
    const last = play(act, seconds - 0.02, 1 / 240)
    const first = play(act, seconds + 0.02, 1 / 240)
    expect(last.name).toBe(act.name)
    expect(first.name).toBe('rest')
    const before = numbers(last)
    const after = numbers(first)
    expect(after).toHaveLength(before.length)
    expect(Math.max(...after.map((value, i) => Math.abs(value - before[i])))).toBeLessThan(4)
  })

  it('lets the peeking fish duck when she is clicked, and not pop back afterwards', () => {
    const peeking = play(settled, 6.4)
    const fish = (act: Act) => paint(act, [0, 0]).behindLedge.length
    expect(fish(peeking)).toBeGreaterThan(0)
    const clicked = click(peeking)
    expect(paint(clicked, [0, 0]).behindLedge).toEqual(paint(peeking, [0, 0]).behindLedge)
    expect(fish(play(clicked, 0.5))).toBe(0)
    expect(fish(play(clicked, REVERSE_SECONDS + 0.1))).toBe(0)
  })

  it('leaves her alone on the ledge at the end of the chase', () => {
    const { behindLedge, front } = paint({ ...opening, time: CHASE_SECONDS }, [0, 0])
    expect(behindLedge).toEqual([])
    expect(front.filter((shape) => shape.kind === 'label').map((shape) => shape.text)).toEqual(['fish', 'human'])
  })
})
