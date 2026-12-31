import { describe, expect, it } from 'vitest'
import { compileFlowchartOp, MermaidWysiwygEditor } from '../src'
import { hasUnreadAgentflowEdges } from '../src/flowchart/agentflow-safety'

const source = `agentflow-beta LR
  flow team["Team"]@{ model: "example" }
    task["Research"]@{ shape: task, instruction: "Keep this" }
    flow nested["Nested"]
      decide["Ready?"]@{ shape: decision }
    end
    task -->|yes| decide
  end
  connector api["API"]@{ protocol: "mcp" }
  task -.- api`

describe('Agentflow editing', () => {
  it('renames a task without changing metadata, typed arrows or flow boundaries and undoes exactly', () => {
    const editor = new MermaidWysiwygEditor({ code: source })
    expect(editor.result.typeInfo?.id).toBe('agentflow')
    expect(editor.dispatch({ type: 'renameNode', id: 'task', label: 'Investigate' })).not.toBeNull()
    expect(editor.code).toBe(source.replace('Research', 'Investigate'))
    expect(editor.undo()).toBe(true)
    expect(editor.code).toBe(source)
  })

  it('inserts a task into the selected nested flow and restores exact source', () => {
    const editor = new MermaidWysiwygEditor({ code: source })
    expect(editor.dispatch({ type: 'agentflow.addTask', flow: 'nested' })).not.toBeNull()
    expect(editor.code).toBe(source.replace('      decide["Ready?"]@{ shape: decision }\n', '      decide["Ready?"]@{ shape: decision }\n      step1[New task]@{ shape: task }\n'))
    expect(editor.undo()).toBe(true)
    expect(editor.code).toBe(source)
  })

  it('refuses an insertion when a global block makes containment uncertain', () => {
    const code = 'agentflow\n  flow a["A"]\n    global\n      x["Shared"]\n    end\n    y["Task"]\n  end'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'agentflow.addTask', flow: 'a' })).toBeNull()
    expect(editor.code).toBe(code)
  })

  it('refuses duplicate declarations and ambiguous flows', () => {
    const code = 'agentflow\n  flow a["A"]\n    x["First"]\n    x["Second"]\n  end'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'renameNode', id: 'x', label: 'Changed' })).toBeNull()
    expect(editor.code).toBe(code)
  })

  it('edits a typed branch label without changing its arrow or flow metadata', () => {
    const editor = new MermaidWysiwygEditor({ code: source })
    expect(editor.dispatch({ type: 'setEdgeLabel', edgeId: 'edge:task->decide#0', label: 'continue' })).not.toBeNull()
    expect(editor.code).toBe(source.replace('|yes|', '|continue|'))
    expect(editor.undo()).toBe(true)
    expect(editor.code).toBe(source)
  })

  it.each(['--x', '-.-'])('preserves the %s typed relationship while editing another label', arrow => {
    const code = `agentflow\n  flow team["Team"]\n    a["Task"]@{ shape: task }\n    b["Tool"]@{ shape: tool }\n    a ${arrow} b\n  end`
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'renameNode', id: 'b', label: 'API' })).not.toBeNull()
    expect(editor.code).toBe(code.replace('Tool', 'API'))
    expect(editor.undo()).toBe(true)
    expect(editor.code).toBe(code)
  })

  it('preserves CRLF without a final newline when inserting', () => {
    const code = 'agentflow\r\n  flow a["Flow"]\r\n    x["Task"]\r\n  end'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'agentflow.addTask', flow: 'a' })).not.toBeNull()
    expect(editor.code).toBe(code.replace('  end', '    step1[New task]@{ shape: task }\r\n  end'))
    expect(editor.undo()).toBe(true)
    expect(editor.code).toBe(code)
  })

  it('keeps a flow selectable and editable when it is an edge endpoint', () => {
    const code = 'agentflow LR\n  flow a["First"]\n    x["Task"]\n  end\n  flow b["Second"]\n    y["Task"]\n  end\n  a --> b'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.entityAt(code.indexOf('First'))).toBe('subgraph:a')
    expect(editor.dispatch({ type: 'agentflow.addTask', flow: 'a' })).not.toBeNull()
    expect(editor.code).toContain('    step1[New task]@{ shape: task }\n  end\n  flow b')
    expect(editor.undo()).toBe(true)
    expect(editor.code).toBe(code)
  })

  it('renames explicit flow and connector labels without changing their metadata', () => {
    const editor = new MermaidWysiwygEditor({ code: source })
    expect(editor.dispatch({ type: 'renameSubgraph', id: 'team', title: 'Support' })).not.toBeNull()
    expect(editor.code).toBe(source.replace('["Team"]', '["Support"]'))
    expect(editor.dispatch({ type: 'renameNode', id: 'api', label: 'Search API' })).not.toBeNull()
    expect(editor.code).toBe(source.replace('["Team"]', '["Support"]').replace('["API"]', '["Search API"]'))
  })

  it('enforces Agentflow restrictions through the public flowchart compiler', () => {
    const editor = new MermaidWysiwygEditor({ code: source })
    const context = { code: source, lines: editor.result.lines, graph: editor.result.flowchart! }
    expect(compileFlowchartOp(context, { type: 'connect', source: 'task', target: 'decide' })).toBeNull()
    expect(compileFlowchartOp(context, { type: 'deleteNode', id: 'task' })).toBeNull()
    expect(compileFlowchartOp(context, { type: 'setNodeShape', id: 'task', shape: 'rect' })).toBeNull()
    expect(compileFlowchartOp(context, { type: 'renameNode', id: 'task', label: 'Investigate' })?.edits).toBeTruthy()
    const global = new MermaidWysiwygEditor({ code: 'agentflow\n  global\n    x["Shared"]\n  end' })
    expect(compileFlowchartOp({ code: global.code, lines: global.result.lines, graph: global.result.flowchart! }, { type: 'renameNode', id: 'x', label: 'Changed' })).toBeNull()
  })

  it('does not reuse a parsed id adjoining a typed arrow', () => {
    const code = 'agentflow\n  flow work["Work"]\n    step1--x task\n  end'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'agentflow.addTask', flow: 'work' })).not.toBeNull()
    expect(editor.code).toContain('step2[New task]@{ shape: task }')
    expect(editor.code).toContain('step1--x task')
  })

  it.each(['task --xstep1', 'task --xstep1 %% note'])('does not reuse a target ID in %s', edge => {
    const code = `agentflow\n  flow work["Work"]\n    ${edge}\n  end`
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'agentflow.addTask', flow: 'work' })).not.toBeNull()
    expect(editor.code).toContain('step2[New task]@{ shape: task }')
    expect(editor.code).toContain(edge)
  })

  it('refuses a connector declaration after a semicolon', () => {
    const code = 'agentflow\n  api["Old task"]; connector api'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'renameNode', id: 'api', label: 'New' })).toBeNull()
    expect(editor.code).toBe(code)
  })

  it('refuses an unsupported nested flow header instead of placing a task in the wrong scope', () => {
    const code = 'agentflow\n  flow a["Outer"]\n    flow "unsupported heading"\n      x["Task"]\n    end\n  end'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'agentflow.addTask', flow: 'a' })).toBeNull()
    expect(editor.code).toBe(code)
  })

  it('refuses a nested flow introduced after a semicolon', () => {
    const code = 'agentflow\n  flow a["Outer"]\n    x["X"]; flow b["Inner"]\n      y["Y"]\n    end\n  end'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'agentflow.addTask', flow: 'a' })).toBeNull()
    expect(editor.code).toBe(code)
  })

  it('refuses an inline global scope and preserves the source', () => {
    const code = 'agentflow\n  flow a["Outer"]\n    x["X"]; global\n      y["Shared"]\n    end\n  end'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'agentflow.addTask', flow: 'a' })).toBeNull()
    expect(compileFlowchartOp({ code, lines: editor.result.lines, graph: editor.result.flowchart! }, { type: 'renameNode', id: 'x', label: 'New' })).toBeNull()
    expect(editor.code).toBe(code)
  })

  it('refuses a shared-line closing boundary', () => {
    const code = 'agentflow\n  flow a["Outer"]\n    flow b["Inner"]\n      x["X"]; end\n  end'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'agentflow.addTask', flow: 'a' })).toBeNull()
    expect(compileFlowchartOp({ code, lines: editor.result.lines, graph: editor.result.flowchart! }, { type: 'renameNode', id: 'x', label: 'New' })).toBeNull()
    expect(editor.code).toBe(code)
  })

  it('refuses duplicate flow identities', () => {
    const code = 'agentflow\n  flow a["First"]\n    x["X"]\n  end\n  flow a["Second"]\n    y["Y"]\n  end'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'agentflow.addTask', flow: 'a' })).toBeNull()
    expect(editor.code).toBe(code)
  })

  it('refuses a task declaration replaced by a bare connector of the same id', () => {
    const code = 'agentflow\n  api["Old task"]\n  connector api'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'renameNode', id: 'api', label: 'New' })).toBeNull()
    expect(editor.code).toBe(code)
  })

  it('does not corrupt a mid-arrow label ending in o or x', () => {
    const code = 'agentflow\n  flow a["Flow"]\n    check["Check"] -- no--> fix["Fix"]\n  end'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'setEdgeLabel', edgeId: 'edge:check->fix#0', label: 'retry' })).toBeNull()
    expect(editor.code).toBe(code)
  })

  it.each(['a -- one --> b %% note', 'a e[1]@-->|one| b'])('detects an unread edge: %s', first => {
    const code = `agentflow\n  ${first}\n  a -- two --> b`
    const editor = new MermaidWysiwygEditor({ code })
    expect(hasUnreadAgentflowEdges(editor.result.lines, editor.result.flowchart!)).toBe(true)
    expect(editor.dispatch({ type: 'setEdgeLabel', edgeId: 'edge:a->b#0', label: 'New' })).toBeNull()
    expect(editor.code).toBe(code)
  })

  it.each(['flow a["Flow"]@{ view: collapsed }', 'flow a["Flow"]\n  a@{ view: "collapsed" }'])('refuses insertion into a collapsed flow: %s', heading => {
    const code = `agentflow\n  ${heading}\n    x["Task"]\n  end`
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'agentflow.addTask', flow: 'a' })).toBeNull()
    expect(editor.code).toBe(code)
  })

  it('refuses to rename a connector with an overriding metadata label', () => {
    const code = 'agentflow\n  connector api["API"]@{ label: "Other" }'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'renameNode', id: 'api', label: 'New' })).toBeNull()
    expect(compileFlowchartOp({ code, lines: editor.result.lines, graph: editor.result.flowchart! }, { type: 'renameNode', id: 'api', label: 'New' })).toBeNull()
    expect(editor.code).toBe(code)
  })
})
