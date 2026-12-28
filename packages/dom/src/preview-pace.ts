export const previewPace = { slowMs: 100, pauseMs: 250 }

export async function longestBlock<T>(work: () => Promise<T>): Promise<[T, number]> {
  let last = performance.now()
  let longest = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const tick = () => {
    const now = performance.now()
    longest = Math.max(longest, now - last)
    last = now
    timer = setTimeout(tick)
  }
  timer = setTimeout(tick)
  try {
    const result = await work()
    return [result, Math.max(longest, performance.now() - last)]
  } finally {
    clearTimeout(timer)
  }
}
