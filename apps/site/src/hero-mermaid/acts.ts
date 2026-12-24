export const CHASE_SECONDS = 8.2
export const SITS_DOWN_AT = 6.6
export const REVERSE_SECONDS = 4.2
export const SWAT_SECONDS = 1.9
const FED_UP_EVERY = 3
export const PEEK_SECONDS = 3.4
const BETWEEN_PEEKS = 15.6
const FIRST_PEEK_AFTER = 5.4

export interface Act {
  name: 'chase' | 'rest' | 'reverse' | 'swat'
  time: number
  seated: number
  peek: number
  clicks: number
}

export const opening: Act = { name: 'chase', time: 0, seated: 0, peek: -FIRST_PEEK_AFTER, clicks: 0 }
export const settled: Act = { name: 'rest', time: 0, seated: CHASE_SECONDS - SITS_DOWN_AT, peek: -FIRST_PEEK_AFTER, clicks: 0 }

const SECONDS = { chase: CHASE_SECONDS, rest: Infinity, reverse: REVERSE_SECONDS, swat: SWAT_SECONDS }

export function advance(act: Act, seconds: number): Act {
  const time = act.time + seconds
  if (act.name === 'rest') {
    const peek = act.peek + seconds
    return { ...act, time, seated: act.seated + seconds, peek: peek > PEEK_SECONDS ? -BETWEEN_PEEKS : peek }
  }
  const over = time - SECONDS[act.name]
  if (over < 0) return { ...act, time }
  const seated = (act.name === 'chase' ? settled.seated : act.seated) + over
  return { ...act, name: 'rest', time: over, seated, peek: act.peek > 0 ? -BETWEEN_PEEKS : act.peek }
}

export function click(act: Act): Act {
  if (act.name !== 'rest') return act
  const clicks = act.clicks + 1
  return { ...act, name: clicks % FED_UP_EVERY === 0 ? 'swat' : 'reverse', time: 0, clicks }
}
