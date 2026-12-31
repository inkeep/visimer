// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest'
import { Popover } from '../src'

const anchor = { left: 40, top: 40, width: 60, height: 20 }

afterEach(() => {
  document.body.replaceChildren()
})

function mount() {
  const host = document.createElement('div')
  document.body.append(host)
  return { host, popover: new Popover(host) }
}

test('a popover built without a chooser runs the action it shows', () => {
  const { host, popover } = mount()
  const onClick = vi.fn()
  popover.show(anchor, [{ title: 'Delete', glyph: 'x', onClick }])
  host.querySelector<HTMLButtonElement>('.mw-popover > button')?.click()
  expect(onClick).toHaveBeenCalledTimes(1)
  expect(popover.isOpen).toBe(false)
})

test('a popover built without a chooser runs the panel item it shows', () => {
  const { host, popover } = mount()
  const onClick = vi.fn()
  popover.show(anchor, [{ title: 'Colors', glyph: 'c', panel: { title: 'Colors', items: [{ title: 'Red', swatch: '#f00', onClick }] } }])
  host.querySelector<HTMLButtonElement>('.mw-popover > button')?.click()
  const cell = host.querySelector<HTMLButtonElement>('.mw-popover-panel button')
  expect(cell?.title).toBe('Red')
  cell?.click()
  expect(onClick).toHaveBeenCalledTimes(1)
})

test('an owned popover with a chooser sends the choice there instead', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const choose = vi.fn()
  const onClick = vi.fn()
  const popover = new Popover(host, choose)
  popover.show(anchor, [{ title: 'Delete', glyph: 'x', onClick }], 'node:A')
  host.querySelector<HTMLButtonElement>('.mw-popover > button')?.click()
  expect(choose).toHaveBeenCalledWith('node:A', 'Delete', null)
  expect(onClick).not.toHaveBeenCalled()
})

test('a panel choice carries its destination to the chooser', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const choose = vi.fn()
  const popover = new Popover(host, choose)
  popover.show(anchor, [{ title: 'Connect to', panel: { title: 'Connect to', items: [
    { title: 'Connect to Customer', targetId: 'node:customer', onClick: vi.fn() },
  ] } }], 'node:database')
  host.querySelector<HTMLButtonElement>('.mw-popover > button')?.click()
  host.querySelector<HTMLButtonElement>('.mw-popover-panel button')?.click()
  expect(choose).toHaveBeenCalledWith('node:database', 'Connect to Customer', 'Connect to', 'node:customer')
})

test('an unavailable action keeps its name, goes to the chooser and leaves the toolbar open', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const choose = vi.fn()
  const onClick = vi.fn()
  const popover = new Popover(host, choose)
  popover.show(anchor, [{ title: 'Delete', glyph: 'x', onClick, disabledReason: 'Not now' }], 'node:A')
  const button = host.querySelector<HTMLButtonElement>('.mw-popover > button')
  expect(button?.title).toBe('Delete')
  expect(button?.getAttribute('aria-description')).toBe('Not now')
  button?.click()
  expect(choose).toHaveBeenCalledWith('node:A', 'Delete', null)
  expect(onClick).not.toHaveBeenCalled()
  expect(popover.isOpen).toBe(true)
})
