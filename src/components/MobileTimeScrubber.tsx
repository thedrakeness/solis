import { startTransition, useEffect, useLayoutEffect, useRef } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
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
//
// The knob has to keep up with the finger while the 3D sky, the chart and the hero all
// redraw, so a finger move never goes through React: it writes the knob's and the
// fill's transforms straight to the DOM (no layout, composited on the GPU). React only
// hears about it when the nearest stop changes, and renders that as interruptible work.
export function MobileTimeScrubber({ labels, scrubIdx, onScrub, ariaLabel }: Props) {
  const root = useRef<HTMLDivElement>(null)
  // The knob's travel, measured to map a finger to a stop
  const rail = useRef<HTMLDivElement>(null)
  const knob = useRef<HTMLDivElement>(null)
  const fill = useRef<HTMLDivElement>(null)
  const drag = useRef({ on: false, left: 0, width: 0, pos: 0, idx: -1 })
  const stillTimer = useRef(0)
  useEffect(() => () => clearTimeout(stillTimer.current), [])
  const last = Math.max(1, labels.length - 1)

  // Puts the knob at pos (0–1 along the rail) and fills the bar up to it
  const place = (pos: number) => {
    drag.current.pos = pos
    const w = rail.current?.offsetWidth ?? drag.current.width
    knob.current?.style.setProperty('transform', `translate3d(${(pos * w).toFixed(2)}px, -50%, 0) translateX(-50%)`)
    // The fill spans the whole bar; clipping its right side reveals it up to the knob
    fill.current?.style.setProperty('clip-path', `inset(0 ${((1 - pos) * w).toFixed(2)}px 0 0 round 999px)`)
  }
  useLayoutEffect(() => {
    place(drag.current.pos)
    const ro = new ResizeObserver(() => { if (!drag.current.on) place(drag.current.pos) })
    if (rail.current) ro.observe(rail.current)
    return () => ro.disconnect()
  }, [])

  const report = (idx: number | null) => {
    if (idx === drag.current.idx) return
    drag.current.idx = idx ?? -1
    startTransition(() => onScrub(idx))
  }

  // Tells the sky chart where the knob is and whether the finger is travelling, so
  // its rings turn with the finger and stop the moment it stops
  const follow = (clientX: number) => {
    const d = drag.current
    const r = d.width ? Math.max(0, Math.min(1, (clientX - d.left) / d.width)) : 0
    if (r !== d.pos) {
      root.current?.classList.add('moving')
      emitScrubMotion({ hours: r * last, moving: true })
      clearTimeout(stillTimer.current)
      stillTimer.current = window.setTimeout(() => {
        root.current?.classList.remove('moving')
        emitScrubMotion({ hours: r * last, moving: false })
      }, 120)
    }
    place(r)
    report(Math.round(r * last))
  }
  const release = () => {
    if (!drag.current.on) return
    drag.current.on = false
    clearTimeout(stillTimer.current)
    // Dropping .dragging restores the transitions, so the knob springs home
    root.current?.classList.remove('dragging', 'moving')
    emitScrubMotion({ hours: 0, moving: false })
    place(0)
    report(null)
  }

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    // Measured once per drag, so moves never force a layout
    const rect = rail.current?.getBoundingClientRect()
    drag.current.left = rect?.left ?? 0
    drag.current.width = rect?.width ?? 0
    drag.current.on = true
    root.current?.classList.add('dragging')
    follow(e.clientX)
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current.on) return
    // Every touch sample since the last frame; the newest is where the finger is now
    const events = e.nativeEvent.getCoalescedEvents?.()
    follow(events?.length ? events[events.length - 1].clientX : e.clientX)
  }

  // Arrow keys step through the stops; leaving the slider returns to Now
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const idx = Math.max(0, Math.min(last, (scrubIdx ?? 0) + step))
    place(idx / last)
    emitScrubMotion({ hours: idx, moving: false })
    report(idx)
  }

  const idx = Math.min(scrubIdx ?? 0, labels.length - 1)
  const label = labels[idx]

  return (
    <div
      ref={root}
      className="time-scrub"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={release}
      onPointerCancel={release}
      onKeyDown={onKeyDown}
      onBlur={() => { if (scrubIdx !== null && !drag.current.on) { place(0); report(null) } }}
      role="slider"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={last}
      aria-valuenow={idx}
      aria-valuetext={label}
    >
      <div className="time-scrub-track">
        <div className="time-scrub-fill" ref={fill} />
        <div className="time-scrub-rail" ref={rail}>
          {labels.map((_, i) => (
            <span
              key={i}
              className={`time-scrub-detent${i <= idx && scrubIdx !== null ? ' passed' : ''}`}
              style={{ left: `${(i / last) * 100}%` }}
            />
          ))}
          <div className="time-scrub-knob" ref={knob}>
            <div className="time-scrub-chip">{label}</div>
            <div className="time-scrub-grip">
              <span className="time-scrub-reticle" />
              <span className="time-scrub-core" />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
