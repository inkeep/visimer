import { expect, test } from '@playwright/test'
import { gunzipSync, inflateSync } from 'node:zlib'

function decode(buffer: Buffer): string {
  const values = [buffer.toString('utf8')]
  for (const unpack of [gunzipSync, inflateSync]) {
    try { values.push(unpack(buffer).toString('utf8')) } catch {}
  }
  for (const value of [...values]) {
    const data = new URLSearchParams(value).get('data')
    if (data) values.push(Buffer.from(data, 'base64').toString('utf8'))
    if (/^[A-Za-z0-9+/]+=*$/.test(value)) values.push(Buffer.from(value, 'base64').toString('utf8'))
  }
  return values.join('\n')
}

function events(requests: string[]): Array<{ event: string; properties: Record<string, unknown> }> {
  const found: Array<{ event: string; properties: Record<string, unknown> }> = []
  const visit = (value: unknown) => {
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value)) { value.forEach(visit); return }
    const item = value as Record<string, unknown>
    if (typeof item.event === 'string' && item.properties && typeof item.properties === 'object') {
      found.push(item as { event: string; properties: Record<string, unknown> })
    }
    Object.values(item).forEach(visit)
  }
  for (const request of requests) for (const line of request.split('\n')) {
    try { visit(JSON.parse(line)) } catch {}
  }
  return found
}

test('analytics omit diagram content while preserving preset events', async ({ page }) => {
  test.setTimeout(120_000)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false })
    Object.defineProperty(navigator, 'userAgentData', { get: () => undefined })
  })
  const marker = 'synthetic-diagram-unique-84721'
  const code = `flowchart LR\nA[${marker}] --> B[End]`
  const encoded = Buffer.from(code).toString('base64url')
  const requests: string[] = []
  const diagnostics: string[] = []
  page.on('console', message => {
    if (message.text().includes('Events are being dropped')) diagnostics.push('SDK detected a bot')
  })
  await page.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== 'http://127.0.0.1:5174') return route.abort()
    if (url.pathname.startsWith('/ingest')) {
      diagnostics.push(`${request.method()} ${url.pathname} bytes=${request.postDataBuffer()?.length ?? 0}`)
      requests.push(url.href + '\n' + decode(request.postDataBuffer() ?? Buffer.alloc(0)))
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{"status":1}' })
    }
    return route.continue()
  })
  await page.goto('/')
  const tree = page.getByRole('link', { name: /TreeView.*Partial editing/ })
  const href = await tree.getAttribute('href')
  expect(href).toContain('#code=')
  const presetHash = href!.split('#code=')[1]
  await tree.click()
  await expect(page.getByText('src', { exact: true })).toBeVisible()
  await page.evaluate(encoded => { window.location.hash = `code=${encoded}` }, encoded)
  await expect(page.locator('.cm-content')).toContainText(marker)
  await page.reload()
  await expect(page.locator('.cm-content')).toContainText(marker)
  await page.getByText(marker, { exact: true }).click()
  await page.getByRole('button', { name: /Samples/ }).click()
  await page.getByRole('button', { name: 'JSON', exact: true }).click()
  await expect(page.locator('.cm-content')).toContainText('Visimer')
  try {
    await expect.poll(() => requests.some(value => value.includes('preset_switched')), { timeout: 15000 }).toBe(true)
  } catch (error) {
    console.log('Analytics endpoints:', diagnostics)
    throw error
  }
  await page.goBack()
  await page.goForward()
  const before = requests.filter(value => value.includes('preset_switched')).length
  await page.getByRole('button', { name: /Samples/ }).click()
  await page.getByRole('button', { name: 'TreeView', exact: true }).click()
  await expect.poll(() => requests.filter(value => value.includes('preset_switched')).length, { timeout: 15000 }).toBeGreaterThan(before)
  const pageviews = events(requests).filter(event => event.event === '$pageview').length
  await page.goto('/')
  await expect.poll(() => events(requests).filter(event => event.event === '$pageview').length, { timeout: 15000 }).toBeGreaterThan(pageviews)
  const captured = requests.join('\n')
  for (const required of ['diagram_type_tried', 'treeview', 'preset_switched', 'json']) {
    expect(captured.includes(required), required).toBe(true)
  }
  expect(captured.includes('$autocapture')).toBe(false)
  for (const [label, forbidden] of [['plain marker', marker], ['encoded marker', encoded], ['preset code', presetHash], ['code hash key', '#code=']]) {
    expect(captured.includes(forbidden), label).toBe(false)
  }
  const source = Buffer.from(presetHash, 'base64url').toString('utf8')
  expect(captured.includes(source), 'plaintext sample source').toBe(false)
  expect(captured.includes(JSON.stringify(source).slice(1, -1)), 'JSON-escaped sample source').toBe(false)
})

const exampleGroups = [
  [['Use Case', 'Buyer', 'usecase'], ['Swimlanes', 'Support', 'swimlane'], ['Ishikawa', 'Process', 'ishikawa'], ['YAML', 'Visimer', 'yaml'], ['C4 beta', 'Customer', 'c4beta'], ['Venn', 'Alpha', 'venn']],
  [['Railroad', 'auto', 'railroad'], ['Agentflow', 'Team', 'agentflow'], ['ZenUML', 'Order', 'zenuml'], ['Cynefin', 'Investigate', 'cynefin'], ['Event Modeling', 'AddItem', 'eventmodeling'], ['Wardley map', 'Portal', 'wardley']],
]

for (const [index, examples] of exampleGroups.entries()) test(`new example links preserve safe preset events without sending source (${index + 1})`, async ({ page }) => {
  test.setTimeout(120_000)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false })
    Object.defineProperty(navigator, 'userAgentData', { get: () => undefined })
  })
  const requests: string[] = []
  await page.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== 'http://127.0.0.1:5174') return route.abort()
    if (url.pathname.startsWith('/ingest')) {
      requests.push(url.href + '\n' + decode(request.postDataBuffer() ?? Buffer.alloc(0)))
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{"status":1}' })
    }
    return route.continue()
  })
  await page.goto('/')
  const agentflowHref = await page.getByRole('link', { name: /Agentflow.*Partial editing/ }).getAttribute('href')
  const extraHashes: string[] = [agentflowHref!.split('#code=')[1]]
  for (const [name, label, key] of examples) {
    await page.goto('/')
    const link = page.getByRole('link', { name: new RegExp(`${name}.*Partial editing`) })
    extraHashes.push((await link.getAttribute('href'))!.split('#code=')[1])
    const before = events(requests).filter(event => event.event === 'diagram_type_tried' && event.properties.preset === key).length
    await link.click()
    await expect(page.locator('.site-demo-canvas').getByText(label, { exact: true })).toBeVisible()
    await expect.poll(() => events(requests).filter(event => event.event === 'diagram_type_tried' && event.properties.preset === key).length, { timeout: 15000 }).toBeGreaterThan(before)
  }
  await expect.poll(() => examples.every(([, , name]) => events(requests).some(event => event.event === 'diagram_type_tried' && event.properties.preset === name)), { timeout: 15000 }).toBe(true)
  const switched = events(requests).filter(event => event.event === 'preset_switched' && event.properties.preset === 'agentflow').length
  await page.getByRole('button', { name: /Samples/ }).click()
  await page.getByRole('button', { name: 'Agentflow', exact: true }).click()
  await expect.poll(() => events(requests).filter(event => event.event === 'preset_switched' && event.properties.preset === 'agentflow').length, { timeout: 15000 }).toBeGreaterThan(switched)
  const pageviews = events(requests).filter(event => event.event === '$pageview').length
  await page.goto('/')
  await expect.poll(() => events(requests).filter(event => event.event === '$pageview').length, { timeout: 15000 }).toBeGreaterThan(pageviews)
  const captured = requests.join('\n')
  for (const required of ['diagram_type_tried', 'preset_switched', ...examples.map(([, , key]) => key)]) {
    expect(captured.includes(required), required).toBe(true)
  }
  expect(captured.includes('$autocapture')).toBe(false)
  for (const [label, forbidden] of [['code hash key', '#code='], ...extraHashes.map(hash => ['new preset code', hash])]) {
    expect(captured.includes(forbidden), label).toBe(false)
  }
  for (const hash of extraHashes) {
    const source = Buffer.from(hash, 'base64url').toString('utf8')
    expect(captured.includes(source), 'plaintext sample source').toBe(false)
    expect(captured.includes(JSON.stringify(source).slice(1, -1)), 'JSON-escaped sample source').toBe(false)
  }
})
