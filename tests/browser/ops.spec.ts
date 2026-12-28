import { expect, test as base, type Page } from '@playwright/test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { edgeAnimationFor, editLabelSource, labelDisplayText, MermaidWysiwygEditor, type EditorOp } from '@visimer/core'
import type { RendererAdapter } from '@visimer/dom'
import { deletions } from '../../packages/core/test/deletions'
import { edits, labels as editableLabels } from '../../packages/core/test/fidelity'
import { neighbors } from '../../packages/core/test/neighbors'
import { memberCases } from '../../packages/core/test/member-cases'
import { gitConfig, gitNames, history as gitHistory } from '../../packages/core/test/git-main'
import { deletions as parallelDeletions } from '../../packages/core/test/parallel'
import { itemLabels, referencedLabels } from '../../packages/core/test/item-label-cases'
import { composite, structural, unsafe } from '../../packages/core/test/unsafe'

declare global {
  interface Window {
    renderer: RendererAdapter
  }
}

let bundle: string

const test = base.extend({
  page: async ({ page }, use) => {
    const errors: string[] = []
    page.on('console', msg => {
      if (msg.type() === 'error') errors.push(msg.text())
    })
    page.on('pageerror', err => errors.push(err.message))
    await page.route('**/*', route => {
      const url = route.request().url()
      if (url !== 'http://visimer.test/renderer.js') {
        errors.push('Blocked ' + url)
        return route.abort()
      }
      return route.fulfill({ contentType: 'text/javascript', body: bundle, headers: { 'Access-Control-Allow-Origin': '*' } })
    })
    await page.addScriptTag({ url: 'http://visimer.test/renderer.js', type: 'module' })
    await use(page)
    await page.close()
    expect(errors).toEqual([])
  },
})

test.beforeAll(async ({}, { project }) => {
  const pele = project.name === 'pele'
  const { outputFiles } = await build({
    stdin: {
      resolveDir: resolve('tests/browser'),
      contents: pele
        ? "import { pele } from '../../packages/dom/test/pele-fixture'; import { peleAdapter } from '@visimer/dom'; window.renderer = peleAdapter(pele)"
        : "import mermaid from 'mermaid'; import { mermaidAdapter } from '@visimer/dom'; window.renderer = mermaidAdapter(mermaid)",
    },
    alias: pele ? {} : { mermaid: createRequire(project.metadata.manifest).resolve('mermaid') },
    bundle: true,
    format: 'esm',
    loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' },
    write: false,
  })
  if (!outputFiles) throw Error('No renderer bundle')
  bundle = outputFiles[0].text
})

async function render(page: Page, code: string) {
  const { annotations } = test.info()
  if (!annotations.some(({ type }) => type === 'canvas-render')) annotations.push({ type: 'canvas-render' })
  const result = await page.evaluate(async source => {
    const { svg } = await window.renderer.render(source)
    document.body.innerHTML = svg
    const root = document.querySelector('svg')
    if (!root) throw Error('No rendered SVG')
    const edge = root.querySelector('.edgePaths > path, path.flowchart-link, g.pele-edge path, g[data-ast^="e:"] path')
    const style = edge && getComputedStyle(edge)
    const carriers = [...root.querySelectorAll('text, foreignObject')]
    const labels = carriers.map(el => {
      if (!el.querySelector(':scope > tspan[x]:is([y],[dy])')) return el.textContent
      return [...el.childNodes].map((run, i) => {
        const line = i > 0 && run instanceof Element && run.matches('tspan[x]:is([y],[dy])')
        return (line ? ' ' : '') + run.textContent
      }).join('')
    })
    return {
      omittedLeaves: [...root.querySelectorAll('g.treemapLeafGroup[data-id]')]
        .filter(group => !group.querySelector('text, foreignObject') &&
          group.querySelector('rect.treemapLeaf')?.getAttribute('data-id') === group.getAttribute('data-id'))
        .map(group => group.getAttribute('data-id')),
      unwrapped: carriers.map(el => el.textContent?.replace(/\s+/g, ' ').trim()),
      labels: labels.map(label => label?.replace(/\s+/g, ' ').trim()),
      text: labels.join(' '),
      invalid: svg.match(/(?:NaN|[-+]?Infinity)/g),
      width: root.viewBox.baseVal.width,
      height: root.viewBox.baseVal.height,
      stroke: style?.stroke,
      thickness: style ? parseFloat(style.strokeWidth) : 0,
      animated: !!root.querySelector('animate'),
    }
  }, code)
  expect(result.invalid, code).toBeNull()
  expect(result.width, code).toBeGreaterThan(0)
  expect(result.height, code).toBeGreaterThan(0)
  return result
}

function hasCaption(drawn: Awaited<ReturnType<typeof render>>, kind: string, value: string) {
  const expected = value.replace(/\s+/g, ' ').trim() + (kind.startsWith('Sankey') ? ' 3' : '')
  if (drawn.labels.includes(expected) || drawn.unwrapped.includes(expected)) return true
  if (kind.startsWith('treemap')) {
    if (kind === 'treemap leaf' && drawn.omittedLeaves.includes('node:Root/' + value)) return true
    return drawn.labels.some(s => s && s.length > 1 && s.endsWith('…') && expected.startsWith(s.slice(0, -1)))
  }
  if (kind.startsWith('kanban')) {
    for (let i = 0; i < drawn.labels.length; i++) {
      let text = ''
      for (const part of drawn.labels.slice(i)) {
        if (!part) break
        text += (expected[text.length] === ' ' ? ' ' : '') + part
        if (text === expected) return true
        if (!expected.startsWith(text)) break
      }
    }
  }
  return false
}

for (const [kind, code, edit, read] of editableLabels) {
  test('literal round trip: ' + kind, async ({ page }) => {
    for (const value of edits) {
      const ed = new MermaidWysiwygEditor({ code })
      const result = ed.dispatch(edit(value))
      if (kind === 'treemap leaf' && value === value.trim()) expect(result, value).not.toBeNull()
      if (!result) {
        expect(ed.code).toBe(code)
        continue
      }
      expect(read(ed.result), ed.code).toBe(value)
      const drawn = await render(page, ed.code)
      expect.soft(hasCaption(drawn, kind, value), JSON.stringify({ value, code: ed.code, labels: drawn.labels })).toBe(true)
    }
  })
}

for (const label of ['New label', 'New, OK!', 'Say "hi"', '<b>Hi</b>', 'A: B;C', 'x"y]z{w}', ': colon;semi', 'title', '**Bold**', '`hi`', 'direction LR', '日本語', 'x=y']) {
  test('line-item captions render literally: ' + label, async ({ page }) => {
    for (const [form, code, line, original] of [...itemLabels, ...referencedLabels]) {
      await test.step(form, async () => {
        const ed = new MermaidWysiwygEditor({ code })
        const itemId = 'item:' + line
        const read = () => ed.result.lineItems!.items.find(item => item.entityId === itemId)?.label
        expect(read(), form).toBe(original)
        const op = { type: 'li.setLabel', itemId, label } as const
        const preview = ed.preview(op)
        const result = ed.dispatch(op)
        const refused = form.startsWith('C4 element') && (/["`]/.test(label) || label === 'direction LR') ||
          form.startsWith('architecture') && /[<\]*`]/.test(label) ||
          form.startsWith('Sankey') && (label.includes('<') || label === '日本語')
        if (refused) {
          expect(preview, form).toBeNull()
          expect(result, form).toBeNull()
          expect(ed.code, form).toBe(code)
          expect(ed.canUndo).toBe(false)
        } else {
          expect(result, form).not.toBeNull()
          expect(ed.code, form).toBe(preview)
          expect(read(), form).toBe(label)
        }
        const drawn = await render(page, ed.code)
        const expected = (refused ? original : label).replace(/\s+/g, ' ')
        expect.soft(drawn.labels, form).toContainEqual(expect.stringContaining(expected))
        if (!refused) {
          ed.undo()
          expect(ed.code, form).toBe(code)
        }
      })
    }
  })
}

test('a second Delete cannot remove a parallel survivor', async ({ page }) => {
  for (const { code, after, target, expected, ids } of parallelDeletions) {
    await test.step(target + ' of ' + ids.length, async () => {
      const ed = new MermaidWysiwygEditor({ code })
      ed.setSelection([target])
      await render(page, code)
      const result = ed.deleteEntities(ed.selection)
      expect(ids.map(id => result?.idRemap.get(id))).toEqual(expected)
      expect(ed.selection).toEqual([])
      expect(ed.deleteEntities(ed.selection)).toBeNull()
      expect(ed.code).toBe(after)
      await render(page, ed.code)
      ed.undo()
      expect(ed.code).toBe(code)
      expect(ed.selection).toEqual([target])
      ed.redo()
      expect(ed.selection).toEqual([])
      expect(ed.code).toBe(after)
    })
  }
})

test('implicit neighbors stay on the canvas when their last connection goes', async ({ page }) => {
  for (const [kind, code, target, expected, names] of neighbors) {
    await test.step(kind, async () => {
      const ed = new MermaidWysiwygEditor({ code })
      const before = await render(page, code)
      for (const name of names) expect(before.text, kind).toContain(name)
      expect(ed.canDeleteEntities([target])).toBe(true)
      ed.deleteEntities([target])
      expect(ed.code).toBe(expected)
      const after = await render(page, ed.code)
      for (const name of names) expect(after.text, kind).toContain(name)
      ed.undo()
      expect(ed.code).toBe(code)
    })
  }
})

test('explicit neighbors retain their labels, types and notes', async ({ page }) => {
  const cases: [string, string, string[]][] = [
    ['classDiagram\n class Animal["Wild animal"]\n Animal --> Duck', 'class:Duck', ['Wild animal']],
    ['erDiagram\n C["Client"] {\n  int id PK\n }\n C ||--o{ O : places', 'entity:O', ['Client', 'int', 'id', 'PK']],
    ['stateDiagram-v2\n state "At rest" as Idle\n Idle --> Busy\n note right of Idle: waiting', 'state:Busy', ['At rest', 'waiting']],
    ['sequenceDiagram\n actor Alice as Client\n Alice->>Bob: ping\n Note over Alice: waiting', 'participant:Bob', ['Client', 'waiting']],
  ]
  for (const [code, id, labels] of cases) {
    const ed = new MermaidWysiwygEditor({ code })
    expect(ed.deleteEntities([id]), code).not.toBeNull()
    const after = await render(page, ed.code)
    for (const label of labels) expect(after.text, code).toContain(label)
  }
  const ed = new MermaidWysiwygEditor({ code: 'stateDiagram-v2\n state Split <<choice>>\n Split --> Busy' })
  ed.deleteEntities(['state:Busy'])
  expect(ed.result.state?.stateById.get('Split')?.stereotype).toBe('choice')
  await render(page, ed.code)
  await expect(page.locator('svg :is(polygon, path[d]):not(defs *, marker *)')).not.toHaveCount(0)
})

test('the final deletion is offered only for renderable results', async ({ page }) => {
  const cases: [string, string, boolean][] = [
    ['flowchart TD\n A[Only]', 'node:A', true],
    ['sequenceDiagram\n participant Alice', 'participant:Alice', true],
    ['stateDiagram-v2\n Only', 'state:Only', true],
    ['erDiagram\n CUSTOMER', 'entity:CUSTOMER', true],
    ['journey\n Task: 5: Me', 'item:1', true],
    ['quadrantChart\n A: [0.4,0.6] color: #546478, stroke-color: #546478', 'item:1', true],
    ['requirementDiagram\n element spec {\n  type: file\n }', 'item:1', true],
    ['timeline\n 2020 : Work', 'item:1', true],
    ['architecture-beta\n service api(server)[API]', 'item:1', true],
    ['treemap-beta\n"Only": 10', 'item:1', true],
    ['radar-beta\n curve a["A"]{1,2,3}', 'item:1', true],
    ['classDiagram\n class Only', 'class:Only', false],
    ['gantt\n Only :2026-01-01, 3d', 'task:1', false],
    ['pie\n "Only" : 1', 'slice:1', false],
    ['C4Context\n Person(a, "Alice")', 'item:1', false],
    ['block-beta\n A', 'item:1', false],
    ['sankey-beta\nA,B,5', 'item:1', false],
    ['xychart-beta\n title "Values"\n bar [1,2]', 'item:2', false],
    ['mindmap\n root((Root))', 'item:1', false],
    ['kanban\n Todo', 'item:1', false],
    ['packet-beta\n0-31: "Only"', 'item:1', false],
    ['gitGraph\n commit', 'item:1', false],
  ]
  for (const [code, id, allowed] of cases) {
    const header = code.split('\n')[0]
    await test.step(header, async () => {
      const ed = new MermaidWysiwygEditor({ code })
      expect(ed.entityExists(id), code).toBe(true)
      if (allowed) await render(page, code)
      expect(ed.canDeleteEntities([id]), code).toBe(allowed)
      expect(ed.previewDelete([id]), code).toBe(allowed ? header : null)
      expect(ed.deleteEntities([id]) !== null, code).toBe(allowed)
      expect(ed.code).toBe(allowed ? header : code)
      expect(ed.canUndo).toBe(allowed)
      await render(page, ed.code)
      if (allowed) {
        ed.undo()
        expect(ed.code).toBe(code)
      }
    })
  }
})

test('unsafe edits leave a renderable diagram untouched', async ({ page }) => {
  const sequence = new MermaidWysiwygEditor({ code: 'sequenceDiagram\nA->>+C: start\nC-->>-A: done\nB->>C: See you' })
  sequence.dispatch({ type: 'seq.moveEvent', eventId: 'event:2', afterEvent: 'event:3' })
  expect(sequence.code).toContain('B->>C: See you\nC-->>-A: done')
  await render(page, sequence.code)
  const refusals: [string, string, EditorOp][] = [
    ...unsafe,
    ['composite', composite, { type: 'st.deleteState', id: 'Active' }],
  ]
  for (const [name, code, index] of structural) {
    refusals.push([name, code, { type: 'li.deleteItem', itemId: 'item:' + index }])
  }
  for (const [name, code, op] of refusals) {
    await test.step(name, async () => {
      const ed = new MermaidWysiwygEditor({ code })
      expect(ed.dispatch(op)).toBeNull()
      expect(ed.code).toBe(code)
      await render(page, ed.code)
    })
  }
})


test('blank node and group edits leave valid labels on screen', async ({ page }) => {
  const code = 'flowchart LR\nsubgraph client [Client]\n  A[Customer]\nend\nA --> B'
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.dispatch({ type: 'renameNode', id: 'A', label: '' })).toBeNull()
  expect(ed.dispatch({ type: 'renameSubgraph', id: 'client', title: '  ' })).toBeNull()
  expect(ed.code).toBe(code)
  const { text } = await render(page, ed.code)
  expect(text).toContain('Customer')
  expect(text).toContain('Client')
})

test('typed syntax renders literally without changing existing emphasis or entities', async ({ page }) => {
  const source = '<b>Old</b> #9829;'
  const original = 'Old ♥'
  for (const literal of ['<b>not bold</b>', '#quot;', '&amp;', '&#9829;']) {
    const display = original + ' ' + literal
    const label = editLabelSource(source, original, display)
    const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\nA["' + source + '"] --> B' })
    ed.dispatch({ type: 'renameNode', id: 'A', label })
    expect(ed.code).toContain(source)
    expect((await render(page, ed.code)).text).toContain(display)
    const edge = new MermaidWysiwygEditor({ code: 'flowchart LR\nA -->|"' + source + '"| B' })
    edge.dispatch({ type: 'setEdgeLabel', edgeId: 'edge:A->B#0', label })
    expect((await render(page, edge.code)).text).toContain(display)
  }
})

test('renaming the default Git branch keeps all commits, lanes and merge parents', async ({ page }) => {
  const topology = () => page.evaluate(() => {
    const points = [...document.querySelectorAll<SVGCircleElement>('svg circle')].map(c => [c.cx.baseVal.value, c.cy.baseVal.value])
    const lanes = [...new Set(points.map(p => p[1]))]
    const xs = [...new Set(points.map(p => p[0]))]
    const edges = [...document.querySelectorAll('svg path')].flatMap(path => {
      const numbers = path.getAttribute('d')?.match(/-?[\d.]+/g)?.map(Number)
      if (!numbers) return []
      const start = xs.indexOf(numbers[0])
      const end = xs.indexOf(numbers[numbers.length - 2])
      return start >= 0 && end >= 0 ? [start + '>' + end] : []
    })
    return { lanes: points.map(p => lanes.indexOf(p[1])), edges: edges.sort() }
  })
  for (const config of gitConfig) {
    for (const label of gitNames) {
      const ed = new MermaidWysiwygEditor({ code: config + gitHistory })
      const row = ed.result.lineItems!.items.find(item => item.text === 'checkout main')!
      expect(ed.dispatch({ type: 'li.setLabel', itemId: row.entityId, label }), label).not.toBeNull()
      const drawn = await render(page, ed.code)
      expect(drawn.labels.filter(Boolean).sort()).toEqual([label, 'develop', 'Root', 'Work', 'Patch', 'Join', 'Final', 'Bridge', 'Last'].sort())
      expect(await topology()).toEqual({
        lanes: [0, 1, 0, 0, 0, 0, 1, 1, 0],
        edges: ['0>1', '0>2', '1>3', '1>5', '2>3', '3>4', '4>5', '4>6'],
      })
    }
  }
})

test('member source and display syntax preserve compartments, types and classifiers', async ({ page }) => {
  for (const { source, display, input, classifier, kind } of memberCases) {
    await test.step(input, async () => {
      const ed = new MermaidWysiwygEditor({ code: 'classDiagram\n class Duck {\n  +swim(int depth) bool\n }' })
      expect(ed.dispatch({ type: 'cl.setMemberText', id: 'Duck', memberLine: 2, text: input })).not.toBeNull()
      expect(ed.code.split('\n')[2]).toBe('  ' + source)
      const drawn = await render(page, ed.code)
      expect(drawn.labels, input).toContain(display)
      const row = page.locator('.methods-group .nodeLabel, .members-group .nodeLabel, .member, .pele-member')
      expect(await row.count(), input).toBe(1)
      const actual = await row.evaluate(el => {
        const parts = [el, el.closest('g.label'), ...el.querySelectorAll('p,tspan')].filter(e => e !== null)
        const styles = parts.map(e => getComputedStyle(e))
        return {
          kind: el.closest('.methods-group, .method, .pele-method') ? 'method' : 'attribute',
          italic: styles.some(s => s.fontStyle === 'italic'),
          underline: styles.some(s => s.textDecorationLine.includes('underline')),
        }
      })
      expect(actual, input).toEqual({ kind, italic: classifier === '*', underline: classifier === '$' })
    })
  }
})

test('ER cells stay in a single attribute row and class return types have one colon', async ({ page }) => {
  const code = 'erDiagram\n CUSTOMER {\n  string email PK\n }'
  const ed = new MermaidWysiwygEditor({ code })
  const row = { type: 'er.setAttributeCell', id: 'CUSTOMER', attrLine: 2 } as const
  expect(ed.dispatch({ ...row, cell: 'name', value: 'email with spaces' })).toBeNull()
  expect(ed.code).toBe(code)
  for (const [cell, value] of [
    ['type', 'varchar(50)'], ['name', 'address'], ['key', 'FK'], ['comment', 'Full name'],
  ] as const) {
    expect(ed.dispatch({ ...row, cell, value })).not.toBeNull()
    expect((await render(page, ed.code)).text).toContain(value)
  }
  expect(ed.code).toBe('erDiagram\n CUSTOMER {\n  varchar(50) address FK "Full name"\n }')
  ed.dispatch({ ...row, cell: 'comment', value: 'Old #quot; &amp;' })
  expect((await render(page, ed.code)).text).toContain('Old #quot; &amp;')
  const account = new MermaidWysiwygEditor({ code: 'classDiagram\n class Bank {\n  +deposit(amount) bool\n }' })
  const method = account.result.classGraph!.classes[0].members[0]
  const text = method.displayText + ' with spaces'
  account.dispatch({ type: 'cl.setMemberText', id: 'Bank', memberLine: method.lineIndex, text })
  expect(account.code).toContain('+deposit(amount) bool with spaces')
  expect((await render(page, account.code)).text).toContain('+deposit(amount) : bool with spaces')
})

test('deleting inline and block state notes leaves owners and transitions intact', async ({ page }) => {
  const kept = 'stateDiagram-v2\n[*] --> Idle\nIdle --> Busy'
  const first = '\nnote right of Idle: waiting'
  const second = '\nnote left of Busy\n  working\n  on task\nend note'
  const code = kept + first + second
  const ed = new MermaidWysiwygEditor({ code })
  const ids = ed.result.state!.notes.map(note => note.entityId)
  expect(ids).toHaveLength(2)
  const original = await render(page, code)
  expect(original.text).toContain('waiting')
  expect(original.text).toContain('working')
  for (const [selection, expected] of [
    [[ids[0]], kept + second],
    [[ids[1]], kept + first],
    [ids, kept],
  ] as const) {
    expect(ed.canDeleteEntities(selection)).toBe(true)
    ed.deleteEntities(selection)
    expect(ed.code).toBe(expected)
    const { text } = await render(page, ed.code)
    expect(text).toContain('Idle')
    expect(text).toContain('Busy')
    expect(text.includes('waiting')).toBe(expected.includes('waiting'))
    expect(text.includes('working')).toBe(expected.includes('working'))
    ed.undo()
    expect(ed.code).toBe(code)
  }
})

test('state notes, journey captions and ER relation labels remain attached to their owners', async ({ page }) => {
  for (const note of ['note right of Idle : waits here', 'note right of Idle\n  waits here\nend note']) {
    const code = 'stateDiagram-v2\n[*] --> Idle\nIdle --> Busy\n' + note
    const state = new MermaidWysiwygEditor({ code })
    state.dispatch({ type: 'st.setNoteText', noteId: state.result.state!.notes[0].entityId, text: 'ready now' })
    expect(state.code).toBe(code.replace('waits here', 'ready now'))
    expect((await render(page, state.code)).text).toContain('ready now')
  }
  const journey = new MermaidWysiwygEditor({ code: 'journey\n section Work\n  Do work: 5: Me, Cat' })
  journey.dispatch({ type: 'li.setJourneyLabel', itemId: 'item:1', label: 'Office' })
  journey.dispatch({ type: 'li.setJourneyLabel', itemId: 'item:2', label: 'Write docs' })
  expect(journey.code).toContain('Write docs: 5: Me, Cat')
  const { text } = await render(page, journey.code)
  for (const label of ['Office', 'Write docs', 'Me', 'Cat']) expect(text).toContain(label)
  const er = new MermaidWysiwygEditor({ code: 'erDiagram\n C ||--o{ O : places\n O ||--|{ L : contains' })
  er.dispatch({ type: 'er.setRelationLabel', relId: 'erel:O->L#0', label: 'many items' })
  const labels = await render(page, er.code)
  expect(labels.text).toContain('places')
  expect(labels.text).toContain('many items')
  for (const label of ['many', 'Old #quot; &amp;']) {
    er.dispatch({ type: 'er.setRelationLabel', relId: 'erel:O->L#0', label })
    expect((await render(page, er.code)).text).toContain(label)
  }
})

test('ER deletion preview after a multiword rename leaves the live diagram intact', async ({ page }) => {
  const ed = new MermaidWysiwygEditor({ code: 'erDiagram\n CUSTOMER ||--o{ ORDER : places' })
  const name = 'CUSTOMER plus several more words'
  ed.dispatch({ type: 'er.renameEntity', id: 'CUSTOMER', name })
  const renamed = ed.code
  expect(ed.canDeleteEntities(['entity:CUSTOMER'])).toBe(true)
  expect(ed.code).toBe(renamed)
  expect((await render(page, ed.code)).text).toContain(name)
  ed.deleteEntities(['entity:CUSTOMER'])
  expect(ed.code).toBe('erDiagram\n ORDER')
  expect((await render(page, ed.code)).text).toContain('ORDER')
  ed.undo()
  expect(ed.code).toBe(renamed)
})

test('notes, annotation and reversed cardinalities follow their owners', async ({ page }) => {
  for (const [code, id] of [
    ['classDiagram\nclass Keep\nclass Drop\nnote for Drop "Attached"', 'class:Drop'],
    ['stateDiagram-v2\n[*] --> Keep\nKeep --> Drop\nnote left of Drop: Attached', 'state:Drop'],
  ]) {
    const ed = new MermaidWysiwygEditor({ code })
    expect(ed.deleteEntities([id])).not.toBeNull()
    expect((await render(page, code)).text).toContain('Attached')
    const { text } = await render(page, ed.code)
    expect(text).toContain('Keep')
    expect(text).not.toMatch(/Drop|Attached/)
  }
  const ed = new MermaidWysiwygEditor({ code: 'classDiagram\nclass Shape {\n  <<interface>>\n  +area()\n}\nShape --> Box' })
  ed.dispatch({ type: 'cl.setAnnotation', id: 'Shape', annotation: 'service' })
  const annotated = await render(page, ed.code)
  expect(annotated.text).toContain('service')
  expect(annotated.text).not.toContain('interface')
  ed.dispatch({ type: 'cl.setAnnotation', id: 'Shape', annotation: null })
  expect((await render(page, ed.code)).text).not.toContain('service')
  const relId = 'rel:Shape->Box#0'
  const before = ed.code
  ed.dispatchBatch([
    { type: 'cl.setCardinality', relId, side: 'source', value: '1' },
    { type: 'cl.setCardinality', relId, side: 'target', value: '*' },
  ])
  expect(ed.code).toContain('Shape "1" --> "*" Box')
  await render(page, ed.code)
  ed.undo()
  expect(ed.code).toBe(before)
  ed.redo()
  ed.dispatch({ type: 'cl.reverseRelation', relId })
  expect(ed.code).toContain('Box "*" --> "1" Shape')
  expect(ed.selection).toEqual(['rel:Box->Shape#0'])
  await render(page, ed.code)
})

test('row deletes, mixed selection and reverse survive redraw', async ({ page }) => {
  for (const [code, id] of [
    ['sequenceDiagram\nA->>B: Drop\nB->>A: Keep', 'event:1'],
    ['gantt\nDrop :2026-01-01, 1d\nKeep :2026-01-04, 2d', 'task:1'],
  ]) {
    const ed = new MermaidWysiwygEditor({ code })
    ed.setSelection([id])
    ed.deleteEntities(ed.selection)
    expect(ed.selection).toEqual([])
    expect((await render(page, ed.code)).text).toContain('Keep')
  }
  const code = 'flowchart LR\nA --> B\nC --> D\nX --> Y'
  const ed = new MermaidWysiwygEditor({ code })
  ed.deleteEntities(['node:A', 'node:C', 'edge:X->Y#0'])
  expect(ed.result.flowchart?.edges).toHaveLength(0)
  await render(page, ed.code)
  ed.undo()
  expect(ed.code).toBe(code)
  ed.dispatch({ type: 'reverseEdge', edgeId: 'edge:A->B#0' })
  expect(ed.selection).toEqual(['edge:B->A#0'])
  await render(page, ed.code)
  const state = new MermaidWysiwygEditor({ code: 'stateDiagram-v2\nA --> B' })
  state.dispatch({ type: 'st.reverseTransition', transId: 'trans:A->B#0' })
  expect(state.selection).toEqual(['trans:B->A#0'])
  await render(page, state.code)
})

test('curve updates reuse multiline init and legacy animation is static on 13', async ({ page }, { project }) => {
  const code = '%%{init: {\n "theme":"dark"\n}}%%\nflowchart LR\nA --> B'
  const ed = new MermaidWysiwygEditor({ code })
  ed.dispatch({ type: 'setFlowCurve', value: 'linear' })
  expect(ed.code.match(/%%\{init/g)).toHaveLength(1)
  expect(ed.result.flowchart?.curve?.value).toBe('linear')
  await render(page, ed.code)
  const legacy = new MermaidWysiwygEditor({ code: 'flowchart LR\nA --> B\nlinkStyle 0 animation-name:vsmr-flow,animation-duration:1s' })
  const rendered = await render(page, legacy.code)
  if (parseInt(project.name) >= 13) {
    expect(rendered.thickness).toBeGreaterThan(0)
    expect(rendered.animated).toBe(false)
    expect(edgeAnimationFor(legacy.result.flowchart!.edges[0], 13)).toBe('none')
    legacy.dispatch({ type: 'setEdgeAnimation', edgeId: 'edge:A->B#0', value: 'fast' })
    expect((await render(page, legacy.code)).animated).toBe(true)
    expect(edgeAnimationFor(legacy.result.flowchart!.edges[0], 13)).toBe('fast')
  }
})

test('thickness and color compose, and invisible removes the stroke', async ({ page }) => {
  const code = 'flowchart LR\nA --> B'
  const edgeId = 'edge:A->B#0'
  const normal = await render(page, code)
  expect(normal.thickness).toBeGreaterThan(0)
  const ops: EditorOp[] = [
    { type: 'setEdgeColor', edgeId, value: '#ff0000' },
    { type: 'setEdgeStyle', edgeId, line: 'thick' },
  ]
  for (const order of [ops, [...ops].reverse()]) {
    const ed = new MermaidWysiwygEditor({ code })
    for (const op of order) ed.dispatch(op)
    const thick = await render(page, ed.code)
    expect(thick.stroke).toBe('rgb(255, 0, 0)')
    expect(thick.thickness).toBeGreaterThan(normal.thickness)
  }
  for (const source of [code, 'flowchart LR\nA -->|go| B\nlinkStyle 0 stroke:red,stroke-width:2px']) {
    const ed = new MermaidWysiwygEditor({ code: source })
    ed.dispatch({ type: 'setEdgeStyle', edgeId, line: 'invisible' })
    const hidden = await render(page, ed.code)
    expect(hidden.thickness === 0 || hidden.stroke === 'none' || hidden.stroke === 'rgba(0, 0, 0, 0)').toBe(true)
  }
})


test('live previews cancel without history and commit as one rename', async ({ page }) => {
  const code = 'flowchart LR\nA[Customer order] --> B'
  const ed = new MermaidWysiwygEditor({ code })
  const abandoned = ed.beginEdit()
  abandoned.update({ type: 'renameNode', id: 'A', label: 'Customer order abandoned' })
  expect((await render(page, ed.code)).text).toContain('abandoned')
  abandoned.abort()
  expect(ed.undo()).toBe(false)
  expect(ed.code).toBe(code)
  expect((await render(page, ed.code)).text).toContain('Customer order')
  const live = ed.beginEdit()
  for (const label of ['New (draft)', 'Final order']) {
    live.update({ type: 'renameNode', id: 'A', label })
    expect((await render(page, ed.code)).text).toContain(label)
  }
  live.commit()
  ed.undo()
  expect(ed.code).toBe(code)
  expect(ed.canUndo).toBe(false)
  ed.redo()
  expect((await render(page, ed.code)).text).toContain('Final order')
})

test('class and ER aliases show spaces without replacing their connected IDs', async ({ page }) => {
  for (const [header, type, decl, rel, child] of [
    ['classDiagram', 'cl.renameClass', 'class Duck', 'Duck --> Fish', '+fly()'],
    ['erDiagram', 'er.renameEntity', 'Duck', 'Duck ||--o{ Fish : sees', 'string name'],
  ] as const) {
    for (const block of ['', '\n' + decl + ' {\n  ' + child + '\n}']) {
      const code = header + '\n' + rel + block
      const ed = new MermaidWysiwygEditor({ code })
      for (const name of ['Duck plus several more words', 'Other duck']) {
        expect(ed.dispatch({ type, id: 'Duck', name })).not.toBeNull()
        expect(ed.code).toContain(rel)
        const { text } = await render(page, ed.code)
        expect(text).toContain(name)
        expect(text).toContain('Fish')
        if (block) expect(text).toContain(type === 'cl.renameClass' ? 'fly' : 'name')
      }
    }
  }
})

test('display edits preserve source entities and emphasis for nodes and edges', async ({ page }) => {
  for (const [source, display, edited, expected] of [
    ['He said #quot;hi#quot; & left', 'He said "hi" & left', 'He said "hey" & left', 'He said #quot;hey#quot; & left'],
    ['Fish &amp; chips #9829;', 'Fish & chips ♥', 'Fish & chips ♥!', 'Fish &amp; chips #9829;!'],
    ['<b>Bold</b> and <i>it</i>', 'Bold and it', 'Bold and it now', '<b>Bold</b> and <i>it</i> now'],
  ]) {
    const code = 'flowchart LR\nA["' + source + '"] --> B'
    const ed = new MermaidWysiwygEditor({ code })
    expect((await render(page, ed.code)).text).toContain(display)
    expect(labelDisplayText(source)).toBe(display)
    const label = editLabelSource(source, display, edited)
    ed.dispatch({ type: 'renameNode', id: 'A', label })
    expect(ed.code).toBe(code.replace(source, expected))
    expect((await render(page, ed.code)).text).toContain(edited)
    ed.undo()
    expect(ed.code).toBe(code)
    const edge = new MermaidWysiwygEditor({ code: 'flowchart LR\nA -->|"' + source + '"| B' })
    edge.dispatch({ type: 'setEdgeLabel', edgeId: 'edge:A->B#0', label })
    expect(edge.code).toBe('flowchart LR\nA -->|"' + expected + '"| B')
    expect((await render(page, edge.code)).text).toContain(edited)
  }
})


test('last-node deletes do not leave phantom subgraph labels', async ({ page }) => {
  const code = 'flowchart LR\nsubgraph client [Client]\n  UI[Web app]\nend\nsubgraph api [API layer]\n  GW[Gateway] --> SVC[Service]\nend\nUI --> GW\nSVC --> DB[(Postgres)]'
  for (const [ids, removed, kept] of [
    [['node:UI'], 'Client', 'API layer'],
    [['node:GW', 'node:SVC'], 'API layer', 'Client'],
  ] as const) {
    const ed = new MermaidWysiwygEditor({ code })
    expect((await render(page, code)).text).toContain(removed)
    expect(ed.deleteEntities(ids)).not.toBeNull()
    const { text } = await render(page, ed.code)
    expect(text).not.toContain(removed)
    expect(text).toContain(kept)
    expect(text).toContain('Postgres')
    ed.undo()
    expect(ed.code).toBe(code)
  }
})

test('activation and fragment edits preserve surviving messages', async ({ page }) => {
  const pair = 'sequenceDiagram\nA->>+B: start\nB-->>-A: done'
  for (const [ids, expected] of [
    [['event:1'], 'sequenceDiagram\nB-->>A: done'],
    [['event:2'], 'sequenceDiagram\nA->>B: start'],
    [['event:1', 'event:2'], 'sequenceDiagram\nparticipant A\nparticipant B'],
  ] as const) {
    const ed = new MermaidWysiwygEditor({ code: pair })
    ed.deleteEntities(ids)
    expect(ed.code).toBe(expected)
    await render(page, ed.code)
    ed.undo()
    expect(ed.code).toBe(pair)
  }
  const code = 'sequenceDiagram\nparticipant A\nparticipant B\nalt Fine\n A->>B: ping\nelse Bad\n B->>A: pong\nend\nA->>C: later'
  const ed = new MermaidWysiwygEditor({ code })
  ed.deleteEntities(['event:4'])
  expect((await render(page, ed.code)).text).toContain('pong')
  ed.dispatch({ type: 'seq.moveEvent', eventId: 'event:6', afterEvent: 'event:8' })
  expect(ed.code).toBe('sequenceDiagram\nparticipant A\nparticipant B\nA->>C: later\nB->>A: pong')
  expect((await render(page, ed.code)).text).toContain('pong')
  const participant = new MermaidWysiwygEditor({ code })
  participant.deleteEntities(['participant:A'])
  expect(participant.code).toBe('sequenceDiagram\nparticipant B\nparticipant C')
  await render(page, participant.code)
})

test('structural row deletes carry only their dependencies', async ({ page }) => {
  for (const [name, code, line, expected] of deletions) {
    await test.step(name, async () => {
      const ed = new MermaidWysiwygEditor({ code })
      await render(page, code)
      expect(ed.deleteEntities(['item:' + line])).not.toBeNull()
      expect(ed.code).toBe(expected)
      await render(page, ed.code)
    })
  }
})
