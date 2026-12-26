import { useEffect, useState } from 'react'
import GlyphLoader from './GlyphLoader'

// First-load intro. The astrolabe turns over a still twilight sky. Once the
// forecast and the 3D sky are ready, the twilight fades away to the live sky
// behind it. Then the astrolabe shrinks and fades into it, just before the
// app fades in.
type Phase = 'hold' | 'reveal' | 'exit'

// Long enough to read as an intro rather than a flash
const MIN_HOLD_MS = 900
// A beat for the sky to take on the forecast's weather before it's uncovered
const SETTLE_BEAT_MS = 250
export const REVEAL_MS = 1100
// The astrolabe starts to shrink while the twilight is still fading away
const EXIT_AFTER_MS = 800
export const EXIT_MS = 1000

export function Splash({ ready, onExit, onDone }: { ready: boolean; onExit: () => void; onDone: () => void }) {
  const [phase, setPhase] = useState<Phase>('hold')
  const [held, setHeld] = useState(false)

  useEffect(() => {
    const t = setTimeout(() => setHeld(true), MIN_HOLD_MS)
    return () => clearTimeout(t)
  }, [])

  useEffect(() => {
    if (!ready || !held || phase !== 'hold') return
    const t = setTimeout(() => setPhase('reveal'), SETTLE_BEAT_MS)
    return () => clearTimeout(t)
  }, [ready, held, phase])

  useEffect(() => {
    if (phase === 'reveal') {
      const t = setTimeout(() => { setPhase('exit'); onExit() }, EXIT_AFTER_MS)
      return () => clearTimeout(t)
    }
    if (phase === 'exit') {
      const t = setTimeout(onDone, EXIT_MS)
      return () => clearTimeout(t)
    }
  }, [phase, onExit, onDone])

  return (
    <div className={`splash splash--${phase}`} role="status" aria-label="Loading weather">
      <div className="splash-sky" />
      <div className="splash-glyph">
        <GlyphLoader />
      </div>
    </div>
  )
}
