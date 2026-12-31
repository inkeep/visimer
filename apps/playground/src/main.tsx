import { handDrawn } from '@mermaid-js/plugin-hand-drawn'
import { math } from '@mermaid-js/plugin-math'
import mermaid from 'mermaid'
import { createRoot } from 'react-dom/client'
import { canvasTheme } from '../../js-playground/src/canvas-theme'
import App from './App'
import './app.css'

await mermaid.registerPlugins([math, handDrawn, canvasTheme])

createRoot(document.getElementById('root')!).render(<App />)
