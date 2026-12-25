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
  const group = useRef<SVGGElement>(null)
  const stage = useRef<Stage | null>(null)

  useEffect(() => {
    if (!svg.current || !group.current) return
    const created = createStage({
      svg: svg.current,
      group: group.current,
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
        <g ref={group} />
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
      <div className="hero-mermaid-cue" aria-hidden="true">
        Tap to
        <br />
        reverse
        <svg viewBox="0 0 58 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 4C14 18 32 22 53 13M53 13L44 10M53 13L47 21" />
        </svg>
      </div>
    </div>
  )
}
