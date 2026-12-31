import { describe, expect, it } from 'vitest'
import { compileFlowchartOp, compileSwimlaneOp, MermaidWysiwygEditor, parse, type EditorOp, type SwimlaneOp } from '../src'

it('preserves flowchart-elk when setting its direction', () => {
  const editor = new MermaidWysiwygEditor({ code: 'flowchart-elk\n  A --> B' })
  editor.dispatch({ type: 'setDirection', direction: 'LR' })
  expect(editor.code).toBe('flowchart-elk LR\n  A --> B')
})

describe.each(['swimlane-beta', 'swimlane'])('%s', (header) => {
  const code = `${header} LR\n  subgraph customer [Customer]\n    request[Request]\n    subgraph details [Details]\n      clarify[Clarify]\n    end\n  end\n  subgraph support [Support]\n    triage[Triage]\n  end\n  request -->|Handoff| triage`

  it('projects lanes and nested boxes without changing the header', () => {
    const result = parse(code)
    expect(result.typeInfo?.id).toBe('swimlane')
    expect(result.flowchart?.direction).toBe('LR')
    expect(result.flowchart?.subgraphs.map(({ id, parent }) => [id, parent])).toEqual([
      ['customer', null], ['details', 'customer'], ['support', null],
    ])
    expect(result.code).toBe(code)
    const editor = new MermaidWysiwygEditor({ code })
    editor.setSelection(['node:request'], 'canvas')
    expect(editor.selectionSpans().some(span => code.slice(span.start, span.end).includes('request'))).toBe(true)
  })

  it('edits a lane, step and handoff with exact undo', () => {
    const editor = new MermaidWysiwygEditor({ code })
    editor.dispatch({ type: 'renameSubgraph', id: 'customer', title: 'Buyer' })
    editor.dispatch({ type: 'renameNode', id: 'request', label: 'Submit' })
    editor.dispatch({ type: 'setEdgeLabel', edgeId: 'edge:request->triage#0', label: 'Received' })
    expect(editor.code).toBe(code.replace('[Customer]', '[Buyer]').replace('[Request]', '[Submit]').replace('|Handoff|', '|Received|'))
    editor.undo()
    editor.undo()
    editor.undo()
    expect(editor.code).toBe(code)
  })

  it('adds a step in the selected lane and a sibling lane, with undo', () => {
    const editor = new MermaidWysiwygEditor({ code })
    editor.dispatch({ type: 'swimlane.addStep', lane: 'support' })
    expect(editor.code).toBe(code.replace('    triage[Triage]\n  end', '    triage[Triage]\n    step1[New step]\n  end'))
    const added = editor.dispatch({ type: 'swimlane.addLane', after: 'support' })
    expect(added?.created).toEqual(['subgraph:lane1', 'node:step2'])
    expect(editor.selection).toEqual(['subgraph:lane1'])
    expect(editor.code).toContain('  end\n  subgraph lane1 [New lane]\n    step2[New step]\n  end\n  request')
    editor.undo()
    editor.undo()
    expect(editor.code).toBe(code)
  })

  it('refuses nested boxes as lanes and unclosed lanes', () => {
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'swimlane.addStep', lane: 'details' })).toBeNull()
    expect(editor.dispatch({ type: 'swimlane.addLane', after: 'details' })).toBeNull()
    editor.setCode(`${header}\n  subgraph broken\n    A[Step]`)
    expect(editor.dispatch({ type: 'swimlane.addStep', lane: 'broken' })).toBeNull()
  })

  it('preserves CRLF and refuses ambiguous membership', () => {
    const crlf = code.replaceAll('\n', '\r\n')
    const editor = new MermaidWysiwygEditor({ code: crlf })
    editor.dispatch({ type: 'swimlane.addStep', lane: 'support' })
    expect(editor.code).toBe(crlf.replace('    triage[Triage]\r\n', '    triage[Triage]\r\n    step1[New step]\r\n'))
    editor.undo()
    editor.dispatch({ type: 'swimlane.addLane', after: 'support' })
    expect(editor.code).toBe(crlf.replace('  end\r\n  request -->', '  end\r\n  subgraph lane1 [New lane]\r\n    step1[New step]\r\n  end\r\n  request -->'))
    editor.undo()
    const ambiguous = code.replace('    triage[Triage]', '    triage[Triage]\n    request') + '\n  triage --> request'
    editor.setCode(ambiguous)
    expect(editor.dispatch({ type: 'renameNode', id: 'request', label: 'Changed' })).toBeNull()
    expect(editor.dispatch({ type: 'connect', source: 'request', target: 'triage' })).toBeNull()
    expect(editor.dispatch({ type: 'setEdgeLabel', edgeId: 'edge:request->triage#0', label: 'Changed' })).toBeNull()
    expect(editor.code).toBe(ambiguous)
  })

  it('uses CRLF for insertions after a final end with no newline', () => {
    const source = `${header}\r\n  subgraph support [Support]\r\n    triage[Triage]\r\n  end`
    const editor = new MermaidWysiwygEditor({ code: source })
    editor.dispatch({ type: 'swimlane.addStep', lane: 'support' })
    expect(editor.code).toBe(source.replace('  end', '    step1[New step]\r\n  end'))
    editor.undo()
    expect(editor.code).toBe(source)
    editor.dispatch({ type: 'swimlane.addLane', after: 'support' })
    expect(editor.code).toBe(source + '\r\n  subgraph lane1 [New lane]\r\n    step1[New step]\r\n  end')
    editor.undo()
    expect(editor.code).toBe(source)
  })

  it('connects lanes without moving either step', () => {
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'connect', source: 'triage', target: 'request', label: 'Reply' })).not.toBeNull()
    expect(editor.code).toBe(code + '\n  triage -->|Reply| request')
    editor.undo()
    expect(editor.code).toBe(code)
  })

  it('edits lane endpoints without treating bare references as node declarations', () => {
    const source = `${header}\n  subgraph customer [Customer]\n    A[Request]\n  end\n  subgraph shop [Shop]\n    B[Work]\n  end\n  customer -->|go| shop`
    const editor = new MermaidWysiwygEditor({ code: source })
    expect(editor.dispatch({ type: 'renameNode', id: 'customer', label: 'Wrong target' })).toBeNull()
    expect(editor.dispatch({ type: 'deleteEdge', edgeId: 'edge:customer->shop#0' })).toBeNull()
    expect(editor.code).toBe(source)
    expect(editor.dispatch({ type: 'renameSubgraph', id: 'customer', title: 'Buyer' })).not.toBeNull()
    expect(editor.dispatch({ type: 'setEdgeLabel', edgeId: 'edge:customer->shop#0', label: 'sent' })).not.toBeNull()
    expect(editor.dispatch({ type: 'swimlane.addStep', lane: 'shop' })).not.toBeNull()
    expect(editor.code).toBe(source.replace('[Customer]', '[Buyer]').replace('|go|', '|sent|').replace('    B[Work]\n', '    B[Work]\n    step1[New step]\n'))
    editor.undo(); editor.undo(); editor.undo()
    expect(editor.code).toBe(source)
  })

  it('refuses a lane that is also explicitly declared as a node', () => {
    const source = `${header}\n  subgraph team [Team]\n    A[Work]\n  end\n  team[Node] --> A`
    const editor = new MermaidWysiwygEditor({ code: source })
    expect(editor.dispatch({ type: 'renameSubgraph', id: 'team', title: 'Other' })).toBeNull()
    expect(editor.dispatch({ type: 'swimlane.addStep', lane: 'team' })).toBeNull()
    expect(editor.code).toBe(source)
  })

  it('refuses trailing-space lane ambiguity and insertion that would renumber generated lanes', () => {
    const trailing = `${header}\n  subgraph api \n    A[Work]\n  end\n  client --> api`
    const editor = new MermaidWysiwygEditor({ code: trailing })
    expect(editor.dispatch({ type: 'renameSubgraph', id: 'api', title: 'Gateway' })).toBeNull()
    expect(editor.dispatch({ type: 'setEdgeLabel', edgeId: 'edge:client->api#0', label: 'changed' })).toBeNull()
    expect(editor.code).toBe(trailing)
    const generated = `${header}\n  subgraph customer [Customer]\n    A[Work]\n  end\n  subgraph Support Team\n    B[Work]\n  end\n  subgraph Review Team\n    C[Work]\n  end\n  customer --> subGraph2`
    editor.setCode(generated)
    expect(editor.dispatch({ type: 'swimlane.addLane', after: 'customer' })).toBeNull()
    expect(editor.code).toBe(generated)
  })

  it.each(['Customer Team', '"Customer Team"', '"Customer"'])('inserts into implicit lane %s but refuses its unsafe rename', heading => {
    const source = `${header}\n  subgraph ${heading}\n    A[Work]\n  end`
    const editor = new MermaidWysiwygEditor({ code: source })
    expect(editor.dispatch({ type: 'renameSubgraph', id: heading, title: 'Buyer' })).toBeNull()
    expect(editor.dispatch({ type: 'swimlane.addStep', lane: heading })).not.toBeNull()
    expect(editor.code).toBe(source.replace('  end', '    step1[New step]\n  end'))
    editor.undo()
    expect(editor.code).toBe(source)
  })

  it.each(['subGraph0', '"subGraph0"'])('refuses insertions when an implicit lane could collide with %s', id => {
    const source = `${header}\n  subgraph Customer Team\n    A[Work]\n  end\n  subgraph ${id} [Other]\n    B[Work]\n  end`
    const editor = new MermaidWysiwygEditor({ code: source })
    expect(editor.dispatch({ type: 'swimlane.addStep', lane: 'Customer Team' })).toBeNull()
    expect(editor.dispatch({ type: 'swimlane.addStep', lane: id })).toBeNull()
    expect(editor.code).toBe(source)
  })

  it('allows a step in an implicit lane when an unrelated generated-style ID cannot collide', () => {
    const source = `${header}\n  subgraph Customer Team\n    A[Work]\n  end\n  subgraph subGraph999 [Other]\n    B[Work]\n  end`
    const editor = new MermaidWysiwygEditor({ code: source })
    expect(editor.dispatch({ type: 'swimlane.addStep', lane: 'Customer Team' })).not.toBeNull()
    editor.undo()
    expect(editor.code).toBe(source)
  })

  it('allows a sibling after a quoted single-word lane', () => {
    const source = `${header}\n  subgraph "Customer"\n    A[Work]\n  end`
    const editor = new MermaidWysiwygEditor({ code: source })
    expect(editor.dispatch({ type: 'swimlane.addLane', after: '"Customer"' })).not.toBeNull()
    editor.undo()
    expect(editor.code).toBe(source)
  })

  it('refuses generic node operations and ambiguous targets, including direct compilation', () => {
    const ambiguous = code.replace('    triage[Triage]', '    triage[Triage]\n    request') + '\n  triage --> request'
    const editor = new MermaidWysiwygEditor({ code: ambiguous })
    for (const op of [
      { type: 'addNode' }, { type: 'duplicateNode', id: 'triage' }, { type: 'deleteNode', id: 'triage' },
      { type: 'setFlowCurve', value: 'linear' }, { type: 'connect', source: 'triage', target: 'request' },
    ] as EditorOp[]) {
      expect(editor.dispatch(op)).toBeNull()
      expect(compileFlowchartOp({ code: editor.code, lines: editor.result.lines, graph: editor.result.flowchart! }, op as Parameters<typeof compileFlowchartOp>[1])).toBeNull()
    }
    expect(editor.dispatch({ type: 'swimlane.addSteps', lane: 'support' } as unknown as EditorOp)).toBeNull()
    expect(editor.dispatch({ type: 'setEdgeLabel', edgeId: 'edge:triage->request#0', label: 'Changed' })).toBeNull()
    expect(compileSwimlaneOp({ code: editor.code, lines: editor.result.lines, graph: editor.result.flowchart! }, { type: 'swimlane.addSteps', lane: 'support' } as unknown as SwimlaneOp)).toBeNull()
    expect(editor.code).toBe(ambiguous)
  })

  it('refuses ambiguous ownership on a shared lane opening line', () => {
    const source = `${header}\n  subgraph first\n    A[Original]\n  end\n  subgraph second; A\n    B\n  end`
    const editor = new MermaidWysiwygEditor({ code: source })
    expect(editor.dispatch({ type: 'renameNode', id: 'A', label: 'Changed' })).toBeNull()
    expect(editor.dispatch({ type: 'connect', source: 'B', target: 'A' })).toBeNull()
    expect(editor.code).toBe(source)
  })

  it('avoids parsed IDs adjacent to arrowheads and accepts unrelated shared edges', () => {
    const source = `${header}\n  subgraph team\n    A[One]\n  end\n  A---xstep1; C --> D`
    const editor = new MermaidWysiwygEditor({ code: source })
    expect(editor.dispatch({ type: 'swimlane.addStep', lane: 'team' })?.created).toEqual(['node:step2'])
    expect(editor.code).toBe(source.replace('  end', '    step2[New step]\n  end'))
    editor.undo()
    expect(editor.code).toBe(source)
  })

  it('refuses stale lane targets and unread shared boundaries without modifying source', () => {
    const editor = new MermaidWysiwygEditor({ code })
    const revised = code.replace('subgraph support [Support]', 'subgraph changed [Support]')
    editor.setCode(revised)
    expect(editor.dispatch({ type: 'swimlane.addStep', lane: 'support' })).toBeNull()
    expect(editor.code).toBe(revised)
    const shared = `${header}\n  subgraph team; A[One]; end\n  A --> B`
    editor.setCode(shared)
    expect(editor.dispatch({ type: 'swimlane.addStep', lane: 'team' })).toBeNull()
    expect(editor.dispatch({ type: 'swimlane.addLane', after: 'team' })).toBeNull()
    expect(editor.code).toBe(shared)
    const collision = `${header}\n  subgraph team\n    A[One]\n  end\n  team[Also a node]`
    editor.setCode(collision)
    expect(editor.dispatch({ type: 'swimlane.addStep', lane: 'team' })).toBeNull()
    expect(editor.code).toBe(collision)
  })
})
