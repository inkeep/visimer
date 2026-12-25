import { describe, expect, it } from 'vitest'
import { HERO_SUBHEAD, heroBootHtml } from './hero-copy'

describe('hero copy typography', () => {
  it('binds "the" to ".mmd" with a non-breaking space in both React copy and boot HTML', () => {
    expect(HERO_SUBHEAD).toContain('the\u00A0.mmd')
    expect(HERO_SUBHEAD).not.toContain('the .mmd')
    expect(heroBootHtml()).toContain('the\u00A0.mmd')
    expect(heroBootHtml()).not.toContain('the .mmd')
  })
})
