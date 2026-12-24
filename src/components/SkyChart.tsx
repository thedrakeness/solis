import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode, SVGProps } from 'react'
import { onScrubMotion } from '../lib/scrubMotion'

// Where the sun or moon's disc sits on screen, in viewport px
export type BodySlot = { x: number; y: number; r: number }

// A cloud sprite on screen: centre and half-size in viewport px, its turn in degrees
// (clockwise), and how much linework it hides (0–1)
export type CloudBlob = { x: number; y: number; r: number; rot: number; a: number }

// The scene's vapor texture baked to black, its brightness as alpha
const VEIL_HREF = '/textures/vapor-veil.png'

type Pt = { x: number; y: number }

// Cuts the linework away wherever clouds sit, so the chart reads as behind them, and
// fades it out above the card. The mask is painted into a small canvas and set as the
// chart's CSS mask: the browser keeps it as its own layer, so a new mask never redraws
// the linework, and a turning ring never redraws the mask. The clouds drift, so it's
// repainted a few times a second, and only when they've moved.
type MaskShape = { bottom: number; hole: { x: number; y: number; r: number } | null }
const MASK_SCALE = 0.5

function useChartMask(shape: MaskShape, clouds?: () => CloudBlob[]) {
  const root = useRef<HTMLDivElement>(null)
  const read = useRef({ clouds, shape })
  read.current = { clouds, shape }
  useEffect(() => {
    const veil = new Image()
    veil.src = VEIL_HREF
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    let raf = 0, last = 0, sig = '', busy = false, url = ''
    let live = true
    const draw = async () => {
      const el = root.current
      if (!ctx || !el) return
      const { clouds: get, shape: sh } = read.current
      const blobs = veil.complete ? (get?.() ?? []) : []
      const W = window.innerWidth, H = window.innerHeight
      const hk = sh.hole ? `${sh.hole.x.toFixed(1)},${sh.hole.y.toFixed(1)},${sh.hole.r.toFixed(1)}` : '-'
      const next = `${W}x${H}|${sh.bottom.toFixed(0)}|${hk}|` + blobs.map(b =>
        `${b.x.toFixed(0)},${b.y.toFixed(0)},${b.r.toFixed(0)},${b.rot.toFixed(0)},${b.a.toFixed(2)}`).join(';')
      if (next === sig) return
      sig = next
      busy = true
      canvas.width = Math.ceil(W * MASK_SCALE)
      canvas.height = Math.ceil(H * MASK_SCALE)
      ctx.setTransform(MASK_SCALE, 0, 0, MASK_SCALE, 0, 0)
      // Full strength from the top, easing out just above the card
      const fade = ctx.createLinearGradient(0, 0, 0, H)
      fade.addColorStop(Math.min(1, Math.max(0, (sh.bottom - 48) / H)), '#000')
      fade.addColorStop(Math.min(1, Math.max(0, sh.bottom / H)), 'rgba(0,0,0,0)')
      ctx.globalCompositeOperation = 'source-over'
      ctx.globalAlpha = 1
      ctx.fillStyle = fade
      ctx.fillRect(0, 0, W, H)
      // Each cloud's soft shape takes away as much of the linework as it's opaque
      ctx.globalCompositeOperation = 'destination-out'
      for (const b of blobs) {
        const r = Math.max(0, b.r)
        ctx.save()
        ctx.globalAlpha = b.a
        ctx.translate(b.x, b.y)
        ctx.rotate((b.rot * Math.PI) / 180)
        ctx.drawImage(veil, -r, -r, 2 * r, 2 * r)
        ctx.restore()
      }
      const blob = await new Promise<Blob | null>(res => canvas.toBlob(res))
      if (!live || !blob) { busy = false; return }
      const nextUrl = URL.createObjectURL(blob)
      // Decoded before it's applied, so the mask never blinks while it loads
      const img = new Image()
      img.src = nextUrl
      try { await img.decode() } catch { /* applied anyway */ }
      if (!live) { URL.revokeObjectURL(nextUrl); return }
      const { hole } = read.current.shape
      // The sun or moon's disc is cut out sharply, at full resolution, by a second layer
      const disc = hole
        ? `radial-gradient(circle at ${hole.x}px ${hole.y}px, transparent ${hole.r + 0.5}px, #000 ${hole.r + 1}px), `
        : ''
      const image = `${disc}url(${nextUrl})`
      el.style.setProperty('-webkit-mask-image', image)
      el.style.setProperty('mask-image', image)
      const comp = hole ? 'source-in' : 'source-over'
      el.style.setProperty('-webkit-mask-composite', comp)
      el.style.setProperty('mask-composite', hole ? 'intersect' : 'add')
      if (url) URL.revokeObjectURL(url)
      url = nextUrl
      busy = false
    }
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick)
      if (busy || now - last < 66) return
      last = now
      void draw()
    }
    raf = requestAnimationFrame(tick)
    return () => { live = false; cancelAnimationFrame(raf); if (url) URL.revokeObjectURL(url) }
  }, [])
  return root
}

// Where the line through a and b meets the circle; the upper or lower crossing
function crossing(a: Pt, b: Pt, c: Pt, r: number, side: 'upper' | 'lower'): Pt | null {
  const dx = b.x - a.x, dy = b.y - a.y
  const fx = a.x - c.x, fy = a.y - c.y
  const A = dx * dx + dy * dy
  const B = 2 * (fx * dx + fy * dy)
  const C = fx * fx + fy * fy - r * r
  const disc = B * B - 4 * A * C
  if (disc < 0) return null
  const pts = [-1, 1].map(s => {
    const t = (-B + s * Math.sqrt(disc)) / (2 * A)
    return { x: a.x + t * dx, y: a.y + t * dy }
  })
  pts.sort((p, q) => p.y - q.y)
  return side === 'upper' ? pts[0] : pts[1]
}

// Nodes stay below the location picker so they never sit against its text
const TOP_CLEAR = 72

const polar = (c: Pt, r: number, deg: number): Pt => ({
  x: c.x + r * Math.cos((deg * Math.PI) / 180),
  y: c.y + r * Math.sin((deg * Math.PI) / 180),
})

// Same as WeatherScene: measured as if the snap scroller sat at the top, since the sky is fixed.
// The 'Hour by Hour' pill straddles the card's top edge, so the chart ends just above it.
function measureBottom() {
  const scrollY = document.querySelector('.main--snap')?.scrollTop ?? 0
  const card = document.querySelector<HTMLElement>('.mob-hero-scrubber')
  return card?.offsetHeight ? card.getBoundingClientRect().top + scrollY - 14 : window.innerHeight * 0.8
}

// Linework: a warm parchment cream by night, like ink on an old star chart; white against the day sky
const INK = { night: '#e6dcc4', day: '#ffffff' }

type Node = Pt & { kind: 'open' | 'double' | 'body'; ring: Ring }

// The rings turn like the plates of an astrolabe as the time scrubber moves: degrees per
// hour ahead, each at its own rate, some against the others
const RATES = { dial: 6, dots: -3.5, rete: 4.5, family: 2.5, halo: -2.5, band: -2, outer: 1.25 }
type Ring = keyof typeof RATES

// Turns the rings with the scrubber's knob, following the finger closely so they stop
// within a beat of it stopping, and lets the spinning rings run only while the finger
// travels. Each ring is its own layer, turned with a CSS transform: the GPU turns the
// already-drawn ring, so nothing is redrawn while the rings move.
function useTurn(still: boolean, root: { current: HTMLDivElement | null }) {
  const layers = useRef<Partial<Record<Ring, HTMLDivElement | null>>>({})
  const state = useRef({ x: 0, target: 0, raf: 0, last: 0 })

  const paint = () => {
    const { x } = state.current
    for (const k of Object.keys(RATES) as Ring[]) {
      layers.current[k]?.style.setProperty('transform', `rotate(${(x * RATES[k]).toFixed(3)}deg)`)
    }
  }

  useLayoutEffect(paint)

  useEffect(() => {
    const st = state.current
    const step = (now: number) => {
      // Capped loosely, so slow frames still land the rings on the finger
      const dt = Math.min(0.25, (now - st.last) / 1000)
      st.last = now
      // A short ease (~70ms) smooths touch jitter without carrying past the finger
      st.x += (st.target - st.x) * (1 - Math.exp(-dt / 0.07))
      if (Math.abs(st.target - st.x) < 0.001) { st.x = st.target; st.raf = 0; paint(); return }
      paint()
      st.raf = requestAnimationFrame(step)
    }
    const off = onScrubMotion(({ hours, moving }) => {
      root.current?.classList.toggle('scrub-moving', moving && !still)
      st.target = hours
      if (still) { st.x = hours; paint(); return }
      if (st.raf) return
      st.last = performance.now()
      st.raf = requestAnimationFrame(step)
    })
    return () => { off(); cancelAnimationFrame(st.raf); st.raf = 0 }
  }, [still])

  return (k: Ring) => (el: HTMLDivElement | null) => { layers.current[k] = el }
}

// A ring drawn once into a square layer just big enough for it, centred on the body
// so it turns about it. reach: how far its marks reach from the body
function Plate({ c, reach, line, children, style, className, plateRef }: {
  c: Pt; reach: number; line: SVGProps<SVGGElement>; children: ReactNode
  style?: CSSProperties; className?: string; plateRef?: (el: HTMLDivElement | null) => void
}) {
  const size = 2 * reach
  return (
    <div
      ref={plateRef}
      className={`chart-plate${className ? ` ${className}` : ''}`}
      style={{ left: c.x - reach, top: c.y - reach, width: size, height: size, ...style }}
    >
      <svg viewBox={`${c.x - reach} ${c.y - reach} ${size} ${size}`} width={size} height={size}>
        <g {...line}>{children}</g>
      </svg>
    </div>
  )
}

// A faint celestial chart centred on the sun or moon: a graduated dial, a ring
// of dots, a circle hanging from the dial down to the hourly card, a dotted meridian,
// horizon and construction lines from above the screen. Its rings turn only while the
// time scrubber's finger moves, and follow the knob back to Now when it's let go. It sits over the 3D canvas,
// so the body's disc is masked out to read as in front, and the clouds' shapes are
// masked out to read as in front of the chart.
export function SkyChart({ body, masked, day, still = false, clouds }: {
  body: BodySlot; masked: boolean; day: boolean; still?: boolean
  clouds?: () => CloudBlob[]
}) {
  const [bottom, setBottom] = useState(measureBottom)
  useLayoutEffect(() => setBottom(measureBottom()), [body])
  const root = useChartMask({ bottom, hole: masked ? body : null }, clouds)
  const ringRef = useTurn(still, root)

  const W = window.innerWidth
  const H = window.innerHeight
  const c = { x: body.x, y: body.y }
  const limbIn = body.r * 1.32
  const limbOut = limbIn + 9
  const dotR = limbOut * 1.3
  const family = limbOut * 1.9
  const top = c.y - limbOut
  // Reaches the card below and runs off the top of the screen above
  const ring = Math.max(bottom - c.y, family * 1.15)

  // Full dial, every 2°; every 5th runs the full limb width
  const ticks = Array.from({ length: 180 }, (_, i) => {
    const deg = i * 2
    return { a: polar(c, limbIn, deg), b: polar(c, i % 5 === 0 ? limbOut : limbIn + 3.5, deg) }
  })
  // A circle that touches the dial at its top and hangs down to the card
  const hang = Math.max((bottom - top) / 2, limbOut * 1.6)

  // Construction lines fan out from a point well above the screen down to the card
  const apex = { x: c.x + W * 0.06, y: -H * 0.45 }
  const rays = [-2, -1, 0, 1, 2].map(k => ({ x: c.x + k * W * 0.38, y: bottom }))

  // A handful of bodies and nodes on the rings, not every crossing
  const at = (p: Pt | null, kind: Node['kind'], ring: Ring) => (p ? { ...p, kind, ring } : null)
  const nodes = [
    at({ x: c.x, y: top }, 'body', 'dial'),
    at({ x: c.x + family, y: c.y }, 'open', 'family'),
    at(crossing(apex, rays[3], c, family, 'upper'), 'double', 'family'),
    at(polar(c, family, 200), 'body', 'family'),
    at(crossing(apex, rays[1], c, dotR, 'lower'), 'open', 'dots'),
    at(crossing(apex, rays[1], c, ring, 'upper'), 'double', 'outer'),
  ].filter((p): p is Node => !!p && p.x > 8 && p.x < W - 8 && p.y > TOP_CLEAR && p.y < bottom)

  // Faint additions that make the turning legible: hour marks on the family ring, a
  // broken band between the dots and the family, an off-centre ecliptic, and points on the outer ring
  const hourMarks = Array.from({ length: 24 }, (_, i) => {
    const deg = i * 15
    return { a: polar(c, family, deg), b: polar(c, family + (i % 6 === 0 ? 7 : 3.5), deg) }
  })
  const band = (dotR + family) / 2
  const eclR = family * 0.74
  const ecl = polar(c, family * 0.22, -70)
  // A halo of dots just outside the family ring; it and the family ring also spin, in
  // opposite directions, but only while the scrubber's finger is moving
  const halo = family * 1.25
  const haloPts = Array.from({ length: 48 }, (_, i) => ({ ...polar(c, halo, i * 7.5), big: i % 12 === 0 }))
  const spin = (dir: 1 | -1, secs: number) => ({
    animation: `chart-spin ${secs}s linear infinite${dir < 0 ? ' reverse' : ''}`,
  })
  const outerPts = Array.from({ length: 12 }, (_, i) => polar(c, ring, i * 30 + 15))

  const ringNodes = (k: Ring) => nodes.filter(p => p.ring === k)
  const nodeMarks = (list: Node[]) => (
    <>
      <g opacity="0.18">
        {list.filter(p => p.kind !== 'body').map((p, i) => (
          <g key={i}>
            <circle cx={p.x} cy={p.y} r="3.2" />
            {p.kind === 'double' && <circle cx={p.x} cy={p.y} r="6.5" />}
          </g>
        ))}
      </g>
      <g opacity="0.26" fill={ink} stroke="none">
        {list.filter(p => p.kind === 'body').map((p, i) => <circle key={i} cx={p.x} cy={p.y} r="2.4" />)}
      </g>
    </>
  )

  const ink = day ? INK.day : INK.night
  const lineProps = { fill: 'none', stroke: ink, strokeWidth: day ? 1.25 : 1, strokeLinecap: 'round' as const }

  // A layer just big enough for a ring, centred on the body so it turns about it
  const box = (reach: number) => ({ left: c.x - reach, top: c.y - reach, width: 2 * reach, height: 2 * reach })
  const eclReach = Math.hypot(ecl.x - c.x, ecl.y - c.y) + eclR + 2

  return (
    <div ref={root} className="sky-chart" aria-hidden="true">
      {/* What never turns, drawn once */}
      <svg className="chart-still" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <g {...lineProps}>
          <g opacity="0.07">
            {rays.map((p, i) => <line key={i} x1={apex.x} y1={apex.y} x2={p.x} y2={p.y} />)}
          </g>
          <circle cx={c.x} cy={top + hang} r={hang} opacity="0.08" />
          <line x1="0" y1={c.y} x2={W} y2={c.y} opacity="0.09" />
          <line x1={c.x} y1="0" x2={c.x} y2={bottom} opacity="0.2" strokeWidth="1.3" strokeDasharray="0 6" />
          <circle cx={c.x} cy={c.y} r={limbOut} opacity="0.14" />
        </g>
      </svg>

      <Plate c={c} line={lineProps} plateRef={ringRef('outer')} reach={ring + 8}>
        <circle cx={c.x} cy={c.y} r={ring} opacity="0.07" />
        <g opacity="0.12" fill={ink} stroke="none">
          {outerPts.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={i % 3 === 0 ? 1.8 : 1.1} />)}
        </g>
        {nodeMarks(ringNodes('outer'))}
      </Plate>
      <Plate c={c} line={lineProps} plateRef={ringRef('rete')} reach={eclReach}>
        <circle cx={ecl.x} cy={ecl.y} r={eclR} opacity="0.07" strokeDasharray="1 5" />
        <circle cx={ecl.x} cy={ecl.y} r="1.6" opacity="0.14" fill={ink} stroke="none" />
      </Plate>
      <div ref={ringRef('family')} className="chart-plate" style={box(family + 9)}>
        <Plate c={c} line={lineProps} reach={family + 9} style={{ left: 0, top: 0 }}>
          <circle cx={c.x} cy={c.y} r={family} opacity="0.1" />
        </Plate>
        <Plate c={c} line={lineProps} reach={family + 9} className="chart-spin" style={{ left: 0, top: 0, ...spin(1, 24) }}>
          <g opacity="0.13" strokeWidth="0.85">
            {hourMarks.map((t, i) => <line key={i} x1={t.a.x} y1={t.a.y} x2={t.b.x} y2={t.b.y} />)}
          </g>
          {nodeMarks(ringNodes('family'))}
        </Plate>
      </div>
      <div ref={ringRef('halo')} className="chart-plate" style={box(halo + 4)}>
        <Plate c={c} line={lineProps} reach={halo + 4} style={{ left: 0, top: 0 }}>
          <circle cx={c.x} cy={c.y} r={halo} opacity="0.08" />
        </Plate>
        <Plate c={c} line={lineProps} reach={halo + 4} className="chart-spin" style={{ left: 0, top: 0, ...spin(-1, 20) }}>
          <g opacity="0.22" fill={ink} stroke="none">
            {haloPts.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={p.big ? 2.2 : 1.1} />)}
          </g>
        </Plate>
      </div>
      <Plate c={c} line={lineProps} plateRef={ringRef('band')} reach={band + 2}>
        <circle cx={c.x} cy={c.y} r={band} opacity="0.06" strokeDasharray="18 10 2 10" />
      </Plate>
      <Plate c={c} line={lineProps} plateRef={ringRef('dial')} reach={limbOut + 8}>
        <g opacity="0.12" strokeWidth="0.75">
          {ticks.map((t, i) => <line key={i} x1={t.a.x} y1={t.a.y} x2={t.b.x} y2={t.b.y} />)}
        </g>
        {nodeMarks(ringNodes('dial'))}
      </Plate>
      <Plate c={c} line={lineProps} plateRef={ringRef('dots')} reach={dotR + 8}>
        <circle cx={c.x} cy={c.y} r={dotR} opacity="0.2" strokeWidth="1.5" strokeDasharray="0 7" />
        {nodeMarks(ringNodes('dots'))}
      </Plate>
    </div>
  )
}
