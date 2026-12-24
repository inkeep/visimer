export const CHASE_SECONDS = 12.2
export const SITS_DOWN_AT = 10.7
export const TRANSFORM_SECONDS = 2.75
export const CHASE_RESUMES_AT = 0.94
export const PEEK_SECONDS = 3.6
const BETWEEN_PEEKS = 15.4
const FIRST_PEEK_AFTER = 5.4

export interface Act {
  name: 'chase' | 'rest' | 'transform'
  time: number
  seated: number
  peek: number
}

export const opening: Act = { name: 'chase', time: 0, seated: 0, peek: -FIRST_PEEK_AFTER }
export const settled: Act = { name: 'rest', time: 0, seated: CHASE_SECONDS - SITS_DOWN_AT, peek: -FIRST_PEEK_AFTER }

export function advance(act: Act, seconds: number): Act {
  const time = act.time + seconds
  if (act.name === 'rest') {
    const peek = act.peek + seconds
    return { ...act, time, seated: act.seated + seconds, peek: peek > PEEK_SECONDS ? -BETWEEN_PEEKS : peek }
  }
  if (act.name === 'transform') return time < TRANSFORM_SECONDS ? { ...act, time } : { ...opening, time: CHASE_RESUMES_AT + time - TRANSFORM_SECONDS }
  return time < CHASE_SECONDS ? { ...act, time } : advance(settled, time - CHASE_SECONDS)
}

export const click = (act: Act): Act => (act.name === 'rest' ? { ...act, name: 'transform', time: 0 } : act)
