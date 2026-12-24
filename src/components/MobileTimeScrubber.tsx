import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, PointerEvent } from 'react'
import { emitScrubMotion } from '../lib/scrubMotion'

interface Props {
  /** One label per stop along the track, the first being Now (or Today) */
  labels: string[]
  scrubIdx: number | null
  onScrub: (index: number | null) => void
  ariaLabel: string
}

// A fat rounded track with a reticle knob riding inside it, resting on its first stop.
// Dragging slides the knob with the finger, a chip floats above it with the stop it's
// nearest (an hour or a day), and the hero previews it. Letting go springs it back.
export function MobileTimeScrubber({ labels, scrubIdx, onScrub, ariaLabel }: Props) {
  // The knob's travel, measured to map a finger to an hour
  const trackRef = useRef<HTMLDivElement>(null)
  // Where the knob sits along the track, 0–1; follows the finger, not the detents
  const [pos, setPos] = useState(0)
  const [dragging, setDragging] = useState(false)
  // True while the finger is actually travelling; the reticle spins only then
  const [moving, setMoving] = useState(false)
  const stillTimer = useRef(0)
  useEffect(() => () => clearTimeout(stillTimer.current), [])
  const last = Math.max(1, labels.length - 1)

  const ratioAt = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect()
    if (!rect || !rect.width) return 0
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
  }
  // Tells the sky chart where the knob is and whether the finger is travelling, so
  // its rings turn with the finger and stop the moment it stops
  const follow = (clientX: number) => {
    const r = ratioAt(clientX)
    if (r !== pos) {
      setMoving(true)
      emitScrubMotion({ hours: r * last, moving: true })
      clearTimeout(stillTimer.current)
      stillTimer.current = window.setTimeout(() => {
        setMoving(false)
        emitScrubMotion({ hours: r * last, moving: false })
      }, 120)
    }
    setPos(r)
    onScrub(Math.round(r * last))
  }
  const release = () => {
    setDragging(false)
    clearTimeout(stillTimer.current)
    setMoving(false)
    emitScrubMotion({ hours: 0, moving: false })
    setPos(0)
    onScrub(null)
  }

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    setDragging(true)
    follow(e.clientX)
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (dragging) follow(e.clientX)
  }

  // Arrow keys step through the hours; leaving the slider returns to Now
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const idx = Math.max(0, Math.min(last, (scrubIdx ?? 0) + step))
    setPos(idx / last)
    emitScrubMotion({ hours: idx, moving: false })
    onScrub(idx)
  }

  const idx = Math.min(scrubIdx ?? 0, labels.length - 1)
  const label = labels[idx]

  return (
    <div
      className={`time-scrub${dragging ? ' dragging' : ''}${moving ? ' moving' : ''}`}
      style={{ '--pos': pos } as CSSProperties}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={release}
      onPointerCancel={release}
      onKeyDown={onKeyDown}
      onBlur={() => { if (scrubIdx !== null && !dragging) release() }}
      role="slider"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={last}
      aria-valuenow={idx}
      aria-valuetext={label}
    >
      <div className="time-scrub-track">
        <div className="time-scrub-fill" />
        <div className="time-scrub-rail" ref={trackRef}>
          {labels.map((_, i) => (
            <span
              key={i}
              className={`time-scrub-detent${i <= idx && scrubIdx !== null ? ' passed' : ''}`}
              style={{ left: `${(i / last) * 100}%` }}
            />
          ))}
          <div className="time-scrub-knob">
            <div className="time-scrub-chip">{label}</div>
            <span className="time-scrub-reticle" />
            <span className="time-scrub-core" />
          </div>
        </div>
      </div>
    </div>
  )
}
