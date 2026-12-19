// The time scrubber's live finger motion, passed straight to the sky chart so the rings
// can follow the finger without re-rendering the app on every touch move.
// hours: how far ahead the knob sits, fractional; moving: the finger is travelling now.
export type ScrubMotion = { hours: number; moving: boolean }

const listeners = new Set<(m: ScrubMotion) => void>()

export function emitScrubMotion(m: ScrubMotion) {
  for (const l of listeners) l(m)
}

export function onScrubMotion(l: (m: ScrubMotion) => void) {
  listeners.add(l)
  return () => { listeners.delete(l) }
}
