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
  const [playing, setPlaying] = useState(true)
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
      onPlayingChange: setPlaying,
    })
    stage.current = created
    setPlaying(true)
    return () => created.destroy()
  }, [reducedMotion])

  const transformHer = () => {
    if (stage.current?.click()) track('hero_mermaid_clicked')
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
        <button type="button" className="hero-mermaid-her" aria-label="Turn the cartoon mermaid into a reverse mermaid" onClick={transformHer} />
        {!reducedMotion && (
          <button type="button" className="hero-mermaid-pause" aria-label={playing ? 'Pause the mermaid animation' : 'Play the mermaid animation'} onClick={() => stage.current?.setPaused(playing)}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d={playing ? 'M4 3.5h3v9H4zM9 3.5h3v9H9z' : 'M5 3.5v9l7.5-4.5z'} />
            </svg>
          </button>
        )}
      </div>
    </div>
  )
}
