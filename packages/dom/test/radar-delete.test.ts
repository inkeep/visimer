import { expect, it } from 'vitest'
import { isSingleRadarRow } from '../src/radar-delete'

it.each([
  ['axis a["A, B"]', true],
  ['axis a["**X**"], b["**Y**"]', false],
  ['curve x["X"]{1, 2, 3}', true],
  ['curve x["X"]{1, 2}, y["Y"]{2, 1}', false],
  ['curve x{1, 2}', false],
  ['axis a["unclosed]', false],
  ['axis a["escaped\\\"value"]', false],
])('classifies Radar row deletion: %s', (text, safe) => {
  expect(isSingleRadarRow(text)).toBe(safe)
})
