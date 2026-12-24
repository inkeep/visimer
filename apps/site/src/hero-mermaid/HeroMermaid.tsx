import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { track } from '../analytics'
import { STAGE } from './scene'
import { createStage, type Stage } from './stage'
import './hero-mermaid.css'

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'
const subscribeToMotion = (notify: () => void) => {
  const query = window.matchMedia(REDUCED_MOTION)
  query.addEventListener('change', notify)
  return () => query.removeEventListener('change', notify)
}
const prefersReducedMotion = () => window.matchMedia(REDUCED_MOTION).matches

export function HeroMermaid() {
  const reducedMotion = useSyncExternalStore(subscribeToMotion, prefersReducedMotion)
  const [paused, setPaused] = useState(false)
  const svg = useRef<SVGSVGElement>(null)
  const behindLedge = useRef<SVGGElement>(null)
  const front = useRef<SVGGElement>(null)
  const stage = useRef<Stage | null>(null)

  useEffect(() => {
    if (!svg.current || !behindLedge.current || !front.current) return
    const created = createStage({
      svg: svg.current,
      behindLedge: behindLedge.current,
      front: front.current,
      editor: document.querySelector('#demo .pg-grid'),
      reducedMotion,
    })
    stage.current = created
    setPaused(false)
    return () => created.destroy()
  }, [reducedMotion])

  const togglePaused = () => {
    stage.current?.setPaused(!paused)
    setPaused(!paused)
  }
  const reverseHer = () => {
    const act = stage.current?.click()
    if (act) track('hero_mermaid_clicked', { act })
  }

  return (
    <div className="hero-mermaid">
      <svg ref={svg} viewBox={`0 0 ${STAGE.width} ${STAGE.height}`} aria-hidden="true">
        <clipPath id="hero-mermaid-ledge">
          <path d={`M-900 -600H1800V1200H${STAGE.cliff}V${STAGE.ledge}H-900Z`} />
        </clipPath>
        <g ref={behindLedge} clipPath="url(#hero-mermaid-ledge)" />
        <g ref={front} />
      </svg>
      <div className="hero-mermaid-actor">
        <button type="button" className="hero-mermaid-her" aria-label="Flip the cartoon mermaid upside down" onClick={reverseHer} />
        {!reducedMotion && (
          <button type="button" className="hero-mermaid-pause" aria-label={paused ? 'Play the mermaid animation' : 'Pause the mermaid animation'} onClick={togglePaused}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d={paused ? 'M5 3.5v9l7.5-4.5z' : 'M4 3.5h3v9H4zM9 3.5h3v9H9z'} />
            </svg>
          </button>
        )}
      </div>
    </div>
  )
}
