import { handDrawn } from '@mermaid-js/plugin-hand-drawn'
import { math } from '@mermaid-js/plugin-math'
import mermaid from 'mermaid'

await mermaid.registerPlugins([math, handDrawn])

export default mermaid
