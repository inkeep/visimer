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

test('a scope-sensitive insertion preserves the pressed action metadata', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const choose = vi.fn()
  const popover = new Popover(host, choose)
  popover.show(anchor, [{ title: 'Add block beside', scopeSensitiveInsertion: true, onClick: vi.fn() }], 'item:2')
  host.querySelector<HTMLButtonElement>('.mw-popover > button')!.click()
  expect(choose).toHaveBeenCalledWith('item:2', 'Add block beside', null, undefined, undefined, true)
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

test('a guarded panel choice carries its guard to the chooser', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const choose = vi.fn()
  const popover = new Popover(host, choose)
  popover.show(anchor, [{ title: 'Next field', panel: { title: 'Bits', items: [
    { title: '8 bits', guard: 'inventory', onClick: vi.fn() },
  ] } }], 'item:1')
  host.querySelector<HTMLButtonElement>('.mw-popover > button')?.click()
  host.querySelector<HTMLButtonElement>('.mw-popover-panel button')?.click()
  expect(choose).toHaveBeenCalledWith('item:1', '8 bits', 'Next field', undefined, 'inventory')
})

test('a panel trigger exposes its expanded state', () => {
  const { host, popover } = mount()
  popover.show(anchor, [{ title: 'Next field', panel: { title: 'Bits', items: [{ title: '8 bits', onClick: vi.fn() }] } }])
  const button = host.querySelector<HTMLButtonElement>('.mw-popover > button')!
  expect(button.getAttribute('aria-expanded')).toBe('false')
  button.click()
  expect(button.getAttribute('aria-expanded')).toBe('true')
  button.click()
  expect(button.getAttribute('aria-expanded')).toBe('false')
})

test('a guarded section closes when its inventory changes', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const popover = new Popover(host, vi.fn())
  const actions = (guard: string) => [{ title: 'Options', panel: { title: 'Options', sections: [{ items: [
    { title: 'A', guard, onClick: vi.fn() },
  ] }] } }]
  popover.show(anchor, actions('old'), 'item:1')
  host.querySelector<HTMLButtonElement>('.mw-popover > button')!.click()
  expect(host.querySelector('.mw-popover-panel')).not.toBeNull()
  popover.show(anchor, actions('new'), 'item:1')
  expect(host.querySelector('.mw-popover-panel')).toBeNull()
})

test('a guarded direct action closes when its inventory changes', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const popover = new Popover(host, vi.fn())
  popover.show(anchor, [{ title: 'Add series', guard: 'old', onClick: vi.fn() }], 'item:1')
  expect(popover.isOpen).toBe(true)
  popover.show(anchor, [{ title: 'Add series', guard: 'new', onClick: vi.fn() }], 'item:1')
  expect(popover.isOpen).toBe(false)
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
