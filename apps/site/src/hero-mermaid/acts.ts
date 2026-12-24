export const FIX_SECONDS = 8.9
export const SITS_DOWN_AT = 6.04
export const REVERSE_SECONDS = 2.1
export const FIX_RESUMES_AT = 0.75

export interface Act {
  name: 'fix' | 'rest' | 'reverse'
  time: number
  seated: number
}

export const opening: Act = { name: 'fix', time: 0, seated: 0 }
export const settled: Act = { name: 'rest', time: 0, seated: FIX_SECONDS - SITS_DOWN_AT }

export function advance(act: Act, seconds: number): Act {
  const time = act.time + seconds
  if (act.name === 'rest') return { ...act, time, seated: act.seated + seconds }
  if (act.name === 'reverse') return time < REVERSE_SECONDS ? { ...act, time } : { ...opening, time: FIX_RESUMES_AT + time - REVERSE_SECONDS }
  return time < FIX_SECONDS ? { ...act, time } : advance(settled, time - FIX_SECONDS)
}

export const click = (act: Act): Act => (act.name === 'rest' ? { ...act, name: 'reverse', time: 0 } : act)
