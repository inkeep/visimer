import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export function listedTests(output) {
  const tests = output.split('\n').filter(line => line.startsWith('  [')).map(line => line.slice(2))
  const total = /^Total: (\d+) tests? in \d+ files?$/m.exec(output)
  if (!total) throw Error('The Playwright listing has no total line')
  if (Number(total[1]) !== tests.length) throw Error(`The Playwright listing names ${total[1]} tests but ${tests.length} test lines were read`)
  return tests
}

export function shardOf(tests, index, count) {
  if (!Number.isInteger(count) || count < 1 || !Number.isInteger(index) || index < 1 || index > count) {
    throw Error(`Invalid shard ${index}/${count}`)
  }
  const mine = tests.filter((_, position) => position % count === index - 1)
  if (!mine.length) throw Error(`Shard ${index}/${count} has no tests`)
  return mine
}

export function sameTests(selected, matched) {
  const chosen = new Set(selected)
  const found = new Set(matched)
  const missing = selected.filter(test => !found.has(test))
  const extra = matched.filter(test => !chosen.has(test))
  if (missing.length || extra.length) {
    throw Error(`The test list selects other tests than the shard holds: missing ${JSON.stringify(missing)}, extra ${JSON.stringify(extra)}`)
  }
}

function list(...args) {
  const listing = spawnSync('pnpm', ['exec', 'playwright', 'test', '--config', 'tests/browser/playwright.config.ts', '--list', ...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  if (listing.error) throw listing.error
  if (listing.status !== 0) {
    process.stderr.write(listing.stdout + listing.stderr)
    throw Error(`playwright --list exited ${listing.status ?? listing.signal}`)
  }
  return listedTests(listing.stdout)
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [index, count] = process.argv.slice(2).map(Number)
  const tests = list()
  const mine = shardOf(tests, index, count)
  const dir = mkdtempSync(join(tmpdir(), 'visimer-shard-'))
  try {
    const file = join(dir, 'tests.txt')
    writeFileSync(file, mine.join('\n') + '\n')
    sameTests(mine, list('--test-list', file))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  process.stdout.write(mine.join('\n') + '\n')
  process.stderr.write(`Shard ${index}/${count}: ${mine.length} of ${tests.length} tests\n`)
}
