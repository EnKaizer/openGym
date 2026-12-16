// One camera set of any pattern (patterns.ts): landmarks in; the count, a score out of 100 per
// rep (or per hold) and what to say out. Pure: the camera, the drawing and the voice belong to
// views/MovementCheck.tsx. The squat keeps its own tuned engine (lib/squat) behind the same face
// (camera.ts).
//
// Reps. The pattern's signal is turned into progress: 0 at rest, 1 at the far end of the rep.
// The rep starts when progress passes OUT_AT and ends when it falls back under BACK_AT (the gap
// keeps a wobble from counting twice); the frames just after (SETTLE_MS) still count as its rest,
// so a lockout at the top of a deadlift belongs to the rep that finished there. A set may start
// at either end (a deadlift from the floor, an overhead press from the shoulders): counting
// starts once the body has been seen steadily for READY_MS, wherever it is.
//
// Holds. Time in position counts; every frame is graded on the pattern's checks; a hold ends when
// the body leaves the position for more than GRACE_MS. A fault held for TIP_AFTER_MS is said, no
// more often than every TIP_EVERY_MS.
import { makeBody, guessView, JOINT, SIDES, type Body, type Side, type View } from './body.ts'
import type { CheckDef, Feat, Pattern } from './patterns.ts'
import type { Landmark } from '../pose/types.ts'

export const ENGINE = Object.freeze({
  OUT_AT: 0.65, BACK_AT: 0.4, READY_MS: 1500, LOST_MS: 1000, SETUP_GAP_MS: 500, SETTLE_MS: 350, MIN_REP_MS: 500,
  ALPHA: 0.5, GRACE_MS: 800, MIN_HOLD_MS: 2000, TIP_AFTER_MS: 1500, TIP_EVERY_MS: 5000,
})
export type EngineOptions = Partial<typeof ENGINE>

export type ViewChoice = 'auto' | View
export type Phase = 'setup' | 'rest' | 'out' | 'hold' | 'lost'

export interface CheckResult { id: string; label: string; tip: string; grade: number; ok: boolean; value: number; weight: number }
export interface MoveResult {
  n: number
  score: number
  checks: CheckResult[]
  /** The check that cost the most points; null for a clean rep. */
  worst: CheckResult | null
  /** The side that worked, on an alternating pattern. */
  side?: Side
  /** A hold's length in seconds. */
  secs?: number
}

export type MoveEvent =
  | { type: 'ready'; view: View }
  | { type: 'lost' }
  | { type: 'found' }
  | { type: 'rep'; result: MoveResult }
  | { type: 'tip'; check: CheckResult }

export interface MoveFrame {
  events: MoveEvent[]
  count: number
  phase: Phase
  view: View
  guessing: boolean
  /** Joints to draw red now. */
  warn: Set<number>
  /** The hold so far, in ms (holds only). */
  holdMs: number
}

/** 1 at or better than `ok`, 0 at or worse than `bad`, a straight line between. Either direction. */
export function grade(value: number, ok: number, bad: number): number {
  if (ok === bad) return value === ok ? 1 : 0
  return Math.max(0, Math.min(1, (value - bad) / (ok - bad)))
}

const applies = (c: CheckDef, view: View) => !c.views || c.views.includes(view)

/** Weighted score out of 100 over the checks that could be read, and the costliest fault. */
export function scoreChecks(values: { def: CheckDef; value: number | null }[], n: number): MoveResult {
  const checks: CheckResult[] = []
  for (const { def, value } of values) {
    if (value == null || !Number.isFinite(value)) continue
    const g = grade(value, def.ok, def.bad)
    checks.push({ id: def.id, label: def.label, tip: def.tip, grade: g, ok: g >= 0.999, value, weight: def.weight })
  }
  const total = checks.reduce((s, c) => s + c.weight, 0)
  const score = total ? Math.round(100 * checks.reduce((s, c) => s + c.weight * c.grade, 0) / total) : 0
  const worst = checks.filter(c => !c.ok).sort((a, b) => b.weight * (1 - b.grade) - a.weight * (1 - a.grade))[0] ?? null
  return { n, score, checks, worst }
}

// What one rep collects, feature by feature.
interface Agg { min: number; max: number; sum: number; n: number }
interface RepTrace {
  startT: number
  peakT: number
  backT: number | null
  peakP: number
  side: Side | undefined
  atPeak: Feat
  aggs: Record<string, Agg>
  restBefore: { p: number; f: Feat } | null
  restAfter: { p: number; f: Feat } | null
}

function addFeat(aggs: Record<string, Agg>, f: Feat) {
  for (const [k, v] of Object.entries(f)) {
    if (v == null || !Number.isFinite(v)) continue
    const a = aggs[k]
    if (!a) aggs[k] = { min: v, max: v, sum: v, n: 1 }
    else { a.min = Math.min(a.min, v); a.max = Math.max(a.max, v); a.sum += v; a.n++ }
  }
}

function readCheck(c: CheckDef, r: RepTrace): number | null {
  if (c.at === 'outMs') return r.peakT - r.startT
  if (c.at === 'backMs') return r.backT == null ? null : r.backT - r.peakT
  if (c.at === 'peak') return r.atPeak[c.key] ?? null
  if (c.at === 'rest') {
    // The frame nearest rest, before the rep or just after it.
    const cands = [r.restBefore, r.restAfter].filter((x): x is { p: number; f: Feat } => !!x && x.f[c.key] != null)
    cands.sort((a, b) => a.p - b.p)
    return cands[0]?.f[c.key] ?? null
  }
  const a = r.aggs[c.key]
  if (!a) return null
  if (c.at === 'min') return a.min
  if (c.at === 'max') return a.max
  if (c.at === 'range') return a.max - a.min
  return a.sum / a.n
}

/** `oneSide`: a one-arm or one-leg exercise, read like an alternating one so the side that moves
 *  is the side judged, whichever is nearer the camera. */
export function createMovementSession(def: Pattern, { view = 'auto', engine = {}, oneSide = false }: { view?: ViewChoice; engine?: EngineOptions; oneSide?: boolean } = {}) {
  const pattern: Pattern = oneSide && !def.alternating && def.kind === 'reps' ? { ...def, alternating: true } : def
  const o = { ...ENGINE, ...engine }
  const minRepMs = pattern.minRepMs ?? o.MIN_REP_MS
  let current: View = view === 'auto' ? pattern.views[0]! : view
  let locked = view !== 'auto'
  const votes: View[] = []
  const results: MoveResult[] = []

  let phase: Phase = 'setup'
  let resume: Phase = 'rest'
  let visibleSince: number | null = null
  let lastSeen: number | null = null
  let smooth: number | null = null
  let base: number | null = null          // relative patterns: the person's own rest
  let restSnap: { p: number; f: Feat } | null = null
  let rep: RepTrace | null = null
  let pending: { rep: RepTrace; until: number } | null = null
  let count = 0
  // holds
  let holdStart: number | null = null
  let outSince: number | null = null
  let holdSums: { def: CheckDef; sum: number; n: number }[] = []
  const badSince: Record<string, number> = {}
  let lastTip = -Infinity

  const checks = () => pattern.checks.filter(c => applies(c, current))

  function restart() {
    phase = 'setup'; visibleSince = null; smooth = null; base = null; restSnap = null; rep = null; pending = null
  }

  function vote(lm: Landmark[] | null, aspect: number) {
    const g = guessView(lm, aspect)
    if (!g) return
    votes.push(g)
    if (votes.length > 15) votes.shift()
    const front = votes.filter(v => v === 'front').length
    const winner: View = front * 2 > votes.length ? 'front' : 'side'
    if (winner !== current) { current = winner; restart() }
  }

  /** Progress 0 (rest) .. 1 (far end), and the side it was read on. */
  function progress(b: Body): { p: number; side: Side | undefined; raw: number } | null {
    const toP = (raw: number) => {
      const r0 = pattern.relative ? (base ?? raw) + pattern.rest : pattern.rest
      const r1 = pattern.relative ? (base ?? raw) + pattern.peak : pattern.peak
      return (raw - r0) / (r1 - r0)
    }
    if (pattern.alternating) {
      let best: { p: number; side: Side; raw: number } | null = null
      for (const s of SIDES) {
        const raw = pattern.signal(b, s)
        if (raw == null) continue
        const p = toP(raw)
        if (!best || p > best.p) best = { p, side: s, raw }
      }
      return best
    }
    const raw = pattern.signal(b)
    return raw == null ? null : { p: toP(raw), side: undefined, raw }
  }

  function newRep(t: number, side: Side | undefined): RepTrace {
    return { startT: t, peakT: t, backT: null, peakP: -Infinity, side, atPeak: {}, aggs: {}, restBefore: restSnap, restAfter: null }
  }

  function finishRep(r: RepTrace, events: MoveEvent[]) {
    if (r.backT == null || r.backT - r.startT < minRepMs) return
    count++
    const res = scoreChecks(checks().map(def => ({ def, value: readCheck(def, r) })), count)
    if (r.side) res.side = r.side
    results.push(res)
    events.push({ type: 'rep', result: res })
  }

  function finishHold(t: number, events: MoveEvent[]) {
    if (holdStart == null) return
    const ms = (outSince ?? t) - holdStart
    holdStart = null; outSince = null
    if (ms < o.MIN_HOLD_MS) { holdSums = []; return }
    count++
    const res = scoreChecks(holdSums.map(h => ({ def: h.def, value: h.n ? h.sum / h.n : null })), count)
    res.secs = Math.round(ms / 1000)
    results.push(res)
    events.push({ type: 'rep', result: res })
    holdSums = []
  }

  function warnings(b: Body, f: Feat, side: Side | undefined): Set<number> {
    const w = new Set<number>()
    if (phase !== 'out' && phase !== 'hold') return w
    for (const c of checks()) {
      if (!c.warn || !(c.at === 'min' || c.at === 'max' || c.at === 'mean')) continue
      const v = f[c.key]
      if (v == null || grade(v, c.ok, c.bad) >= 0.5) continue
      const sides = side ? [side] : b.view === 'side' ? [b.near] : SIDES
      for (const s of sides) for (const j of c.warn) w.add(JOINT[s][j])
    }
    return w
  }

  function pushReps(b: Body | null, t: number, events: MoveEvent[]): { f: Feat; side: Side | undefined } {
    const pr = b ? progress(b) : null
    if (!b || !pr) {
      // Getting ready, a short gap (a joint missed for a moment) keeps the clock; a longer one restarts it.
      if (phase === 'setup') { if (lastSeen == null || t - lastSeen > o.SETUP_GAP_MS) visibleSince = null }
      else if (phase !== 'lost' && lastSeen != null && t - lastSeen > o.LOST_MS) {
        if (pending) { finishRep(pending.rep, events); pending = null }
        resume = phase === 'out' ? 'out' : 'rest'
        phase = 'lost'
        events.push({ type: 'lost' })
      }
      return { f: {}, side: undefined }
    }
    lastSeen = t
    if (phase === 'lost') { phase = resume; events.push({ type: 'found' }) }

    if (phase === 'setup') {
      if (pattern.relative) base = base == null ? pr.raw : 0.8 * base + 0.2 * pr.raw
      visibleSince ??= t
      if (t - visibleSince < o.READY_MS) return { f: {}, side: pr.side }
      events.push({ type: 'ready', view: current })
      locked = true
    }
    // Recomputed after setup: a relative pattern's rest has only now settled.
    const now = progress(b)!
    smooth = smooth == null || phase === 'setup' ? now.p : o.ALPHA * now.p + (1 - o.ALPHA) * smooth
    const side = rep?.side ?? now.side
    const f = pattern.features(b, pattern.alternating ? side : undefined)

    if (phase === 'setup') {
      phase = smooth >= o.OUT_AT ? 'out' : 'rest'
      if (phase === 'out') rep = newRep(t, now.side)
      else restSnap = { p: smooth, f }
    }

    if (pending) {
      if (!pending.rep.restAfter || smooth < pending.rep.restAfter.p) pending.rep.restAfter = { p: smooth, f }
      if (t >= pending.until || smooth >= o.BACK_AT + 0.15) { finishRep(pending.rep, events); pending = null; restSnap = null }
    }

    if (phase === 'rest') {
      if (!pending && (!restSnap || smooth <= restSnap.p)) restSnap = { p: smooth, f }
      if (smooth >= o.OUT_AT) {
        if (pending) { finishRep(pending.rep, events); pending = null }
        phase = 'out'
        rep ??= newRep(t, now.side)
      } else if (smooth > o.BACK_AT && rep == null) {
        // Leaving rest: the rep's clock starts here, once it goes far enough to count.
        rep = newRep(t, now.side)
        rep.peakP = smooth
      } else if (smooth <= o.BACK_AT) {
        rep = null
      }
      if (rep) { addFeat(rep.aggs, f); if (smooth > rep.peakP) { rep.peakP = smooth; rep.peakT = t; rep.atPeak = f } }
      return { f, side }
    }

    // phase === 'out'
    const r = rep ?? (rep = newRep(t, now.side))
    addFeat(r.aggs, f)
    if (smooth > r.peakP) { r.peakP = smooth; r.peakT = t; r.atPeak = f }
    if (smooth < o.BACK_AT) {
      r.backT = t
      phase = 'rest'
      pending = { rep: r, until: t + o.SETTLE_MS }
      r.restAfter = { p: smooth, f }
      rep = null
      restSnap = null
    }
    return { f, side: r.side }
  }

  function pushHold(b: Body | null, t: number, events: MoveEvent[]): Feat {
    if (!b) {
      if (phase === 'setup') { if (lastSeen == null || t - lastSeen > o.SETUP_GAP_MS) visibleSince = null }
      else if (phase === 'hold' && lastSeen != null && t - lastSeen > o.GRACE_MS) { outSince = lastSeen; finishHold(t, events); phase = 'rest' }
      return {}
    }
    lastSeen = t
    if (phase === 'setup') {
      visibleSince ??= t
      if (t - visibleSince < o.READY_MS) return {}
      events.push({ type: 'ready', view: current })
      locked = true
      phase = 'rest'
    }
    const f = pattern.features(b)
    const inPose = pattern.inPose?.(b) ?? false
    if (inPose) {
      outSince = null
      if (phase !== 'hold') {
        phase = 'hold'; holdStart = t
        holdSums = checks().map(def => ({ def, sum: 0, n: 0 }))
      }
      for (const h of holdSums) {
        const v = f[h.def.key]
        if (v == null || !Number.isFinite(v)) continue
        h.sum += v; h.n++
        const g = grade(v, h.def.ok, h.def.bad)
        if (g < 0.5) {
          badSince[h.def.id] ??= t
          if (t - badSince[h.def.id]! >= o.TIP_AFTER_MS && t - lastTip >= o.TIP_EVERY_MS) {
            lastTip = t
            events.push({ type: 'tip', check: { id: h.def.id, label: h.def.label, tip: h.def.tip, grade: g, ok: false, value: v, weight: h.def.weight } })
          }
        } else delete badSince[h.def.id]
      }
    } else if (phase === 'hold') {
      outSince ??= t
      if (t - outSince > o.GRACE_MS) { finishHold(t, events); phase = 'rest' }
    }
    return f
  }

  return {
    push(lm: Landmark[] | null, t: number, aspect = 1, world: Landmark[] | null = null): MoveFrame {
      if (!locked && phase === 'setup') vote(lm, aspect)
      const b = makeBody(lm, { view: current, aspect, world })
      const events: MoveEvent[] = []
      let warn = new Set<number>()
      if (pattern.kind === 'hold') {
        const f = pushHold(b, t, events)
        if (b) warn = warnings(b, f, undefined)
      } else {
        const { f, side } = pushReps(b, t, events)
        if (b) warn = warnings(b, f, pattern.alternating ? side : undefined)
      }
      return { events, count, phase, view: current, guessing: !locked, warn, holdMs: phase === 'hold' && holdStart != null ? t - holdStart : 0 }
    },
    /** Ends the set: a rep waiting on its last frames, or a hold in progress, is scored now. */
    finish(t: number): MoveEvent[] {
      const events: MoveEvent[] = []
      if (pending) { finishRep(pending.rep, events); pending = null }
      if (pattern.kind === 'hold' && phase === 'hold') { finishHold(t, events); phase = 'rest' }
      return events
    },
    get results(): readonly MoveResult[] { return results },
    get count() { return count },
  }
}

export interface MoveSummary { reps: number; average: number; secs: number; sides: Record<Side, number>; faults: Record<string, { n: number; tip: string }> }

/** A set in numbers: reps (or holds), the average score, the seconds held, reps by side and how
 *  many reps missed each check. */
export function summarizeMoves(results: readonly MoveResult[]): MoveSummary {
  const faults: Record<string, { n: number; tip: string }> = {}
  const sides: Record<Side, number> = { L: 0, R: 0 }
  let secs = 0
  for (const r of results) {
    if (r.side) sides[r.side]++
    secs += r.secs ?? 0
    for (const c of r.checks) if (!c.ok) (faults[c.id] ??= { n: 0, tip: c.tip }).n++
  }
  const scores = results.map(r => r.score)
  return { reps: results.length, average: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 0, secs, sides, faults }
}

/** The tip most reps needed, null when none missed anything. */
export function mainTip(results: readonly MoveResult[]): string | null {
  let best: { n: number; tip: string } | null = null
  for (const f of Object.values(summarizeMoves(results).faults)) if (!best || f.n > best.n) best = f
  return best?.tip ?? null
}
