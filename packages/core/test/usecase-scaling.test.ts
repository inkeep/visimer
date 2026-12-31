import { expect, it } from 'vitest'
import { parse } from '../src'

interface CpuTime { user: number; system: number }
declare const process: { threadCpuUsage(since?: CpuTime): CpuTime }

it('parses long malformed Use Case declarations within the parser budget', () => {
  for (const line of [`A${' :::a'.repeat(20000)} !`, `A(${' '.repeat(100000)}x`]) {
    const start = process.threadCpuUsage()
    const result = parse(`usecase\n${line}`)
    const { user, system } = process.threadCpuUsage(start)
    expect((user + system) / 1000).toBeLessThan(1000)
    expect(result.lineItems?.items).toEqual([])
  }
})
