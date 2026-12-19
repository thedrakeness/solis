import { useEffect, useRef } from 'react'

export type PrecipKind = 'rain' | 'snow'

// Where the rain or snow cloud sits. The camera's vertical FOV is fixed, so its height
// and width both scale with the window height, and it stays centred on any screen
const CLOUD = { y: 0.3, radiusY: 0.15, radiusX: 0.42 }

const FADE_MS = 1200
// Pixels of cloud width per particle at full strength: heavy rain is dense,
// heavy snow less so, since each flake is larger and lingers longer
const SPACING: Record<PrecipKind, number> = { rain: 3, snow: 5 }
// The share of a full sky that still falls at the lightest strength
const LIGHTEST = 0.12
// Seconds to ease from one strength to the next, so scrubbing never pops
const EASE_S = 0.8

type Particle = {
  kind: PrecipKind; on: boolean
  x: number; birth: number; y: number; speed: number
  length: number; size: number; alpha: number
  sway: number; phase: number; freq: number
}

const blank = (): Particle => ({
  kind: 'rain', on: false, x: 0, birth: 0, y: 0, speed: 0, length: 0, size: 0, alpha: 0, sway: 0, phase: 0, freq: 0,
})

// A particle takes the kind and strength of the moment it leaves the cloud, so a
// change of either drifts in as old ones land and new ones fall.
// Reduced motion gets a settled sky, so particles scatter along their whole fall
function spawn(p: Particle, w: number, h: number, kind: PrecipKind, level: number, on: boolean, settled: boolean) {
  const span = Math.min(w / 2, CLOUD.radiusX * h)
  const dx = (Math.random() * 2 - 1) * span
  // Starts inside the cloud, near its curved underside, so it emerges from it
  const edge = Math.sqrt(Math.max(0, 1 - (dx / (CLOUD.radiusX * h)) ** 2))
  p.kind = kind
  p.on = on
  p.x = w / 2 + dx
  p.birth = (CLOUD.y + CLOUD.radiusY * edge * (0.3 + Math.random() * 0.7)) * h
  p.y = settled ? p.birth + Math.random() * (h - p.birth) : p.birth
  if (kind === 'rain') {
    // Drizzle is short, faint and a touch slower; a downpour long, bright streaks
    p.speed = (0.75 + Math.random() * 0.45) * h * (0.85 + 0.3 * level)
    p.length = (8 + Math.random() * 10) * (1 + level)
    p.size = 0.9 + 0.5 * level
    p.alpha = (0.25 + Math.random() * 0.45) * (0.7 + 0.3 * level)
  } else {
    // Flakes drift down over several seconds, swaying side to side
    p.speed = (0.06 + Math.random() * 0.06) * h * (0.8 + 0.5 * level)
    p.size = (1 + Math.random() * 1.6) * (0.8 + 0.4 * level)
    p.alpha = 0.5 + Math.random() * 0.45
    p.sway = 6 + Math.random() * 12
    p.phase = Math.random() * Math.PI * 2
    p.freq = 0.6 + Math.random() * 0.8
  }
}

function draw(ctx: CanvasRenderingContext2D, p: Particle, h: number) {
  if (!p.on) return
  // Fades in as it leaves the cloud and out before it reaches the ground
  const out = (p.y - p.birth) / (h - p.birth)
  const fade = Math.min(1, out / 0.05, (1 - out) / 0.35)
  if (fade <= 0) return
  if (p.kind === 'rain') {
    ctx.globalAlpha = p.alpha * fade
    ctx.lineWidth = p.size
    ctx.beginPath()
    ctx.moveTo(p.x, p.y)
    ctx.lineTo(p.x - p.length * 0.08, p.y + p.length)
    ctx.stroke()
    return
  }
  const x = p.x + Math.sin(p.phase) * p.sway
  // A soft halo under a brighter core reads as a flake, not a dot
  ctx.globalAlpha = p.alpha * fade * 0.3
  ctx.beginPath()
  ctx.arc(x, p.y, p.size * 2, 0, Math.PI * 2)
  ctx.fill()
  ctx.globalAlpha = p.alpha * fade
  ctx.beginPath()
  ctx.arc(x, p.y, p.size, 0, Math.PI * 2)
  ctx.fill()
}

// Rain or snow falling from the scene's clouds, drawn over the sky and behind the
// app. `level` (0–1) sets how hard it falls: how many, and for rain, how long and
// bright the streaks are. Changes ease in rather than restarting the fall.
export function Precipitation({ kind, level, still }: { kind: PrecipKind | null; level: number; still: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  // What the running loop reads; the last kind stays so a fading sky keeps falling as it was
  const want = useRef({ kind: (kind ?? 'rain') as PrecipKind, level, active: kind !== null })
  want.current = { kind: kind ?? want.current.kind, level, active: kind !== null }
  const wake = useRef(() => {})

  useEffect(() => {
    const el = canvas.current
    const ctx = el?.getContext('2d')
    if (!el || !ctx) return

    let w = 0
    let h = 0
    let pool: Particle[] = []
    let shown = want.current.level
    let span = 0
    // How many of the pool fall now, for a kind at a strength
    const count = (k: PrecipKind, lv: number) =>
      Math.round((span / SPACING[k]) * (LIGHTEST + (1 - LIGHTEST) * lv))
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio, 2)
      w = window.innerWidth
      h = window.innerHeight
      el.width = w * dpr
      el.height = h * dpr
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.strokeStyle = '#e4ecf8'
      ctx.fillStyle = '#f4f8ff'
      ctx.lineCap = 'round'
      span = Math.min(w, CLOUD.radiusX * h * 2)
      // Sized for the densest sky; a lighter one leaves the rest idle
      const { kind: k, level: lv, active } = want.current
      const n = count(k, lv)
      pool = Array.from({ length: Math.round(span / Math.min(...Object.values(SPACING))) }, (_, i) => {
        const p = blank()
        spawn(p, w, h, k, lv, active && i < n, true)
        return p
      })
    }
    const paint = () => {
      ctx.clearRect(0, 0, w, h)
      for (const p of pool) draw(ctx, p, h)
    }

    let id = 0
    let running = false
    let last = 0
    let quietSince = 0
    const step = (now: number) => {
      // A long gap means the tab was away, so don't jump the particles
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const { kind: k, level: lv, active } = want.current
      shown += (lv - shown) * (1 - Math.exp(-dt / EASE_S))
      const n = active ? count(k, shown) : 0
      for (let i = 0; i < pool.length; i++) {
        const p = pool[i]
        p.y += p.speed * dt
        if (p.kind === 'snow') p.phase += p.freq * dt
        if (p.y >= h) spawn(p, w, h, k, shown, i < n, false)
      }
      paint()
      // Once the layer has faded out there's nothing left to draw
      if (active) quietSince = now
      else if (now - quietSince > FADE_MS) { running = false; return }
      id = requestAnimationFrame(step)
    }
    const start = () => {
      if (running || still) return
      running = true
      last = quietSince = performance.now()
      id = requestAnimationFrame(step)
    }
    // Reduced motion redraws a settled sky for each change instead of animating
    wake.current = () => {
      if (!still) {
        if (!want.current.active || running) return
        // Rain or snow starting from a dry sky fills it at once, as the layer fades in
        shown = want.current.level
        resize()
        start()
        return
      }
      shown = want.current.level
      resize()
      paint()
    }

    const refit = () => { resize(); if (still) paint() }
    refit()
    wake.current()
    window.addEventListener('resize', refit)
    return () => {
      window.removeEventListener('resize', refit)
      cancelAnimationFrame(id)
      wake.current = () => {}
    }
  }, [still])

  useEffect(() => { wake.current() }, [kind, level])

  return <canvas ref={canvas} className={`weather-rain${kind ? ' on' : ''}`} />
}
