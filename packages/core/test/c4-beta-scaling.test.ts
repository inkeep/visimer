import { expect, it } from 'vitest'
import { parse } from '../src'

interface CpuTime { user: number; system: number }
declare const process: { threadCpuUsage(since?: CpuTime): CpuTime }

it('parses long malformed C4 beta statements within the parser budget', () => {
  for (const line of [`person p "Person"${' :::tag'.repeat(20000)} !`, `person p "${'x'.repeat(100000)}`]) {
    const start = process.threadCpuUsage()
    const result = parse(`c4-beta\n${line}`)
    const { user, system } = process.threadCpuUsage(start)
    expect((user + system) / 1000).toBeLessThan(1000)
    expect(result.lineItems?.items).toEqual([])
  }
})
