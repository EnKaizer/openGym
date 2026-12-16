// Squat rep counter: a state machine over the knee signal (geometry.ts SquatFrame.knee). Pure.
// Ported from iamtechnoana/openGym, branch kisisel, lib/squat/rep-counter.js (AGPL-3.0-or-later),
// with its author's credit. Changes here: TypeScript, the rep carries how tall the person stood
// before it (topKnee, so a rep is scored the moment it ends), the standing leg length (legRef, a
// steady yardstick for depth from the front, where the thigh shortens as it points at the camera)
// and the narrowest knee spread of the rep (front view).
//
// push(frame, tMs) takes one frame, or null when the body isn't seen, and returns its events:
//   { type: 'ready' }   in full view for readyMs, standing tall at least once: counting starts
//   { type: 'rep', rep } a rep finished: the knee came back above upAt
//   { type: 'lost' } / { type: 'found' }   key points gone for lostMs / back again
// The gap between downAt and upAt (hysteresis) keeps a wobble from counting twice; a dip shorter
// than minRepMs is noise. The knee signal is smoothed (EMA).
import type { SquatFrame } from './geometry.ts'

export const COUNTER_DEFAULTS = Object.freeze({ downAt: 110, upAt: 150, minRepMs: 600, readyMs: 2000, setupGapMs: 500, lostMs: 1000, alpha: 0.5 })
export type CounterOptions = Partial<Record<keyof typeof COUNTER_DEFAULTS, number>>

export interface Rep {
  n: number
  /** The deepest real frame of the rep. */
  bottom: SquatFrame
  /** The smallest smoothed knee signal. */
  minKnee: number
  /** The tallest smoothed knee signal while standing before this rep. */
  topKnee: number
  /** The heels' highest lift over their standing height, in leg lengths. */
  heelRise: number
  /** Leg length while standing, in the picture. */
  legRef: number
  /** Front view: the smallest knee spread over ankle spread during the rep; null from the side. */
  minKneeRatio: number | null
  startT: number
  endT: number
}

export type CounterEvent = { type: 'ready' } | { type: 'lost' } | { type: 'found' } | { type: 'rep'; rep: Rep }
export type Phase = 'setup' | 'up' | 'down' | 'lost'

export function createRepCounter(options: CounterOptions = {}) {
  const o = { ...COUNTER_DEFAULTS, ...options }
  let phase: Phase = 'setup'
  let resume: Phase = 'up'
  let smooth: number | null = null
  let visibleSince: number | null = null
  let lastSeen: number | null = null
  let count = 0
  let heelRef: number | null = null
  let legRef: number | null = null
  let topKnee = 0
  let leftTopT: number | null = null
  let rep: Omit<Rep, 'n' | 'endT'> | null = null

  const ema = (ref: number | null, v: number) => (ref == null ? v : 0.9 * ref + 0.1 * v)

  function push(m: SquatFrame | null, t: number): CounterEvent[] {
    const events: CounterEvent[] = []
    if (!m) {
      // Getting ready, a short gap (a joint missed for a moment) keeps the clock; a longer one restarts it.
      if (phase === 'setup') { if (lastSeen == null || t - lastSeen > o.setupGapMs) visibleSince = null }
      else if (phase !== 'lost' && lastSeen != null && t - lastSeen > o.lostMs) {
        resume = phase
        phase = 'lost'
        events.push({ type: 'lost' })
      }
      return events
    }
    lastSeen = t
    smooth = smooth == null ? m.knee : o.alpha * m.knee + (1 - o.alpha) * smooth
    if (phase === 'lost') { phase = resume; events.push({ type: 'found' }) }

    if (phase === 'setup') {
      // Seen steadily for readyMs, standing tall at least once in that time (the yardsticks are
      // taken standing). Not standing the whole time: people often start moving before the
      // camera is ready, and a set filmed from its middle still counts from the next rep.
      if (visibleSince == null) visibleSince = t
      if (smooth >= o.upAt) {
        legRef = ema(legRef, m.legLen)
        if (m.heelY != null) heelRef = ema(heelRef, m.heelY)
        topKnee = Math.max(topKnee, smooth)
      }
      if (t - visibleSince >= o.readyMs && legRef != null) { phase = 'up'; events.push({ type: 'ready' }) }
      return events
    }

    if (phase === 'up') {
      if (smooth >= o.upAt) {
        leftTopT = null
        legRef = ema(legRef, m.legLen)
        if (m.heelY != null) heelRef = ema(heelRef, m.heelY)
        topKnee = Math.max(topKnee, smooth)
      } else if (leftTopT == null) {
        leftTopT = t
      }
      if (smooth < o.downAt) {
        phase = 'down'
        rep = {
          bottom: m, minKnee: smooth, topKnee, heelRise: 0, legRef: legRef ?? m.legLen,
          minKneeRatio: m.kneeRatio, startT: leftTopT ?? t,
        }
      }
      return events
    }

    // phase === 'down'. The thresholds read the smoothed signal; the bottom is the deepest real
    // frame, because the smoothed minimum lags a frame behind and lands on the way back up.
    const r = rep!
    if (smooth < r.minKnee) r.minKnee = smooth
    if (m.knee < r.bottom.knee) r.bottom = m
    if (m.kneeRatio != null) r.minKneeRatio = r.minKneeRatio == null ? m.kneeRatio : Math.min(r.minKneeRatio, m.kneeRatio)
    if (heelRef != null && m.heelY != null && r.legRef > 0) r.heelRise = Math.max(r.heelRise, (heelRef - m.heelY) / r.legRef)
    if (smooth >= o.upAt) {
      phase = 'up'
      if (t - r.startT >= o.minRepMs) {
        count++
        events.push({ type: 'rep', rep: { ...r, n: count, endT: t } })
      }
      rep = null
      leftTopT = null
      // The next rep is judged on how tall the person stands from here on.
      topKnee = smooth
    }
    return events
  }

  return {
    push,
    get count() { return count },
    get phase() { return phase },
  }
}
