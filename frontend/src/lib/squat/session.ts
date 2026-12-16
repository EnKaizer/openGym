// One camera set of squats: landmarks in, count, score per rep and what to say out. Pure: the
// camera, the drawing and the voice are views/SquatCheck.tsx's. Built on the shape of
// iamtechnoana/openGym's lib/squat/session.js (branch kisisel, AGPL-3.0-or-later).
//
// The view (side or front) is either chosen or, on 'auto', guessed from the body while the person
// gets ready: the last frames vote, and a change of mind starts the getting-ready over, since the
// standing references were taken for the other view. Once counting starts the view is kept.
import { frameMetrics, guessView, LEG, type SquatFrame, type View } from './geometry.ts'
import { createRepCounter, type CounterOptions, type Phase } from './rep-counter.ts'
import { FORM_DEFAULTS, scoreRep, summarize, type FormOptions, type RepResult, type SetSummary } from './form.ts'
import type { Landmark } from '../pose/types.ts'

export type ViewChoice = 'auto' | View

export type SessionEvent =
  | { type: 'ready'; view: View }
  | { type: 'lost' }
  | { type: 'found' }
  | { type: 'rep'; result: RepResult }

export interface SessionFrame {
  events: SessionEvent[]
  count: number
  phase: Phase
  view: View
  /** Whether the view can still change (auto, before counting starts). */
  guessing: boolean
  frame: SquatFrame | null
  /** Joints to draw in red now: knees caving in, or the torso leaning too far, mid-rep. */
  warn: Set<number>
}

const VOTES = 15

/** From the front the knee signal is the true 3D angle (geometry.ts), which reads about 155
 *  standing rather than 180: the counter's marks and the standing-tall check sit lower. Depth is
 *  read in 3D too, where good squats measured about 0.2 at the bottom. Set on filmed squats
 *  (scripts/calibration). */
export const FRONT_COUNTER: CounterOptions = Object.freeze({ downAt: 125, upAt: 140, minRepMs: 400 })
export const FRONT_FORM: FormOptions = Object.freeze({ lockOk: 150, lockBad: 135, depthOk: 0.22, depthBad: 0.4 })
const counterFor = (v: View, counter: CounterOptions) => createRepCounter(v === 'front' ? { ...FRONT_COUNTER, ...counter } : counter)

export function createSquatSession({ view = 'auto', counter = {}, form = {} }: { view?: ViewChoice; counter?: CounterOptions; form?: FormOptions } = {}) {
  const f = { ...FORM_DEFAULTS, ...form }
  let current: View = view === 'auto' ? 'side' : view
  let locked = view !== 'auto'
  let c = counterFor(current, counter)
  let started = false
  const votes: View[] = []
  const results: RepResult[] = []

  function vote(lm: Landmark[] | null, aspect: number) {
    const g = guessView(lm, aspect)
    if (!g) return
    votes.push(g)
    if (votes.length > VOTES) votes.shift()
    const front = votes.filter(v => v === 'front').length
    const winner: View = front * 2 > votes.length ? 'front' : 'side'
    if (winner !== current) { current = winner; c = counterFor(current, counter) }
  }

  function warnings(m: SquatFrame | null, phase: Phase): Set<number> {
    const w = new Set<number>()
    if (!m || phase !== 'down') return w
    if (m.kneeRatio != null && m.kneeRatio < f.kneesOk) {
      for (const s of ['left', 'right'] as const) { w.add(LEG[s].hip); w.add(LEG[s].knee); w.add(LEG[s].ankle) }
    }
    if (m.torsoLean != null && m.torsoLean > f.leanOk && m.side) { w.add(LEG[m.side].shoulder); w.add(LEG[m.side].hip) }
    return w
  }

  return {
    push(lm: Landmark[] | null, t: number, aspect = 1, world: Landmark[] | null = null): SessionFrame {
      if (!locked && !started) vote(lm, aspect)
      const m = frameMetrics(lm, current, aspect, world)
      const events: SessionEvent[] = []
      for (const ev of c.push(m, t)) {
        if (ev.type === 'ready') { started = true; locked = true; events.push({ type: 'ready', view: current }) }
        else if (ev.type === 'rep') { const r = scoreRep(ev.rep, ev.rep.bottom.view === 'front' ? { ...FRONT_FORM, ...form } : form); results.push(r); events.push({ type: 'rep', result: r }) }
        else events.push(ev)
      }
      return { events, count: c.count, phase: c.phase, view: current, guessing: !locked, frame: m, warn: warnings(m, c.phase) }
    },
    get results(): readonly RepResult[] { return results },
    summary(): SetSummary { return summarize(results) },
  }
}
