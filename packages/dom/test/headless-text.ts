import { beforeAll, vi } from 'vitest'

export function useRendererTextMetrics() {
  beforeAll(() => {
    const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    return () => context.mockRestore()
  })
}
