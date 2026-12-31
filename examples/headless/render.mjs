import { parse, render } from 'mermaid13'
import { MermaidWysiwygEditor } from '../../packages/core/dist/index.js'

const [format = 'svg', code = 'flowchart LR\n  A[Draft] --> B[Ship]'] = process.argv.slice(2)
const editor = new MermaidWysiwygEditor({ code })
const edit = editor.dispatch({ type: 'renameNode', id: 'A', label: 'Review' })
if (!edit) {
  await parse(code)
  throw new Error('Could not rename node A. Supply a flowchart with node A.')
}

if (format === 'svg') {
  const { svg } = await render('diagram', editor.code)
  console.log(svg)
} else if (format === 'unicode' || format === 'ascii') {
  const { text } = await render('diagram', editor.code, { format: 'ascii', ascii: { charset: format } })
  if (format === 'ascii' && /[^\p{ASCII}]/u.test(text)) {
    throw new Error('Use unicode for diagrams with non-ASCII text')
  }
  console.log(text)
} else {
  throw new Error('Choose svg, unicode or ascii')
}
