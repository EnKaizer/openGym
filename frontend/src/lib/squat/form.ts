// The quality of one squat rep: each check graded 0..1, weighted into a score out of 100. Pure.
//
// The checks and their thresholds start from iamtechnoana/openGym (branch kisisel, lib/squat/
// form-rules.js: depth, lean, heels, lockout); the weighted score per rep follows the camera form
// coach in Mokedad/BadgeFit (lib/police/form-coach.js). Both AGPL-3.0-or-later, credited here.
// New: the knees-in check from the front, and a graded score rather than pass or fail, so a rep a
// little short of depth loses a little.
//
// Thresholds are starting points, to be tuned against real recordings (docs/dev/CAMERA_SQUAT.md).
// A check the view cannot see (torso lean from the front, knees in from the side) is left out of
// the score instead of being counted as passed.
import type { Rep } from './rep-counter.ts'

export type CheckId = 'depth' | 'knees' | 'torso' | 'heels' | 'lockout'

export const FORM_DEFAULTS = Object.freeze({
  /** Hip over the knee by this much of the standing leg length still counts as deep enough.
   *  MediaPipe's hip point sits above the hip crease: good squats filmed side on measured about
   *  0.1 at the bottom (scripts/calibration). */
  depthOk: 0.1, depthBad: 0.3,
  /** Knee spread over ankle spread: at or over kneesOk is fine, at kneesBad the knees cave fully. */
  kneesOk: 0.9, kneesBad: 0.65,
  /** Torso lean from vertical at the bottom, degrees. */
  leanOk: 50, leanBad: 70,
  /** Heel lift, in standing leg lengths. */
  heelOk: 0.03, heelBad: 0.08,
  /** Knee signal standing before the rep, degrees. */
  lockOk: 165, lockBad: 150,
})
export type FormOptions = Partial<Record<keyof typeof FORM_DEFAULTS, number>>

export const WEIGHTS: Readonly<Record<CheckId, number>> = Object.freeze({ depth: 3, knees: 3, torso: 2, heels: 1, lockout: 1 })
/** The order a fault is told in when several are missed equally. */
export const CHECK_ORDER: readonly CheckId[] = ['depth', 'knees', 'torso', 'heels', 'lockout']

export interface Check { id: CheckId; grade: number; ok: boolean; value: number; weight: number }
export interface RepResult { n: number; score: number; checks: Check[]; worst: CheckId | null }

/** 1 at or better than `ok`, 0 at or worse than `bad`, a straight line between. Either direction. */
export function grade(value: number, ok: number, bad: number): number {
  if (ok === bad) return value === ok ? 1 : 0
  const g = (value - bad) / (ok - bad)
  return Math.max(0, Math.min(1, g))
}

/** How far the hip stayed above the knee at the bottom, in standing leg lengths (0 or less is at
 *  or under knee height). */
export function depthOf(rep: Pick<Rep, 'bottom' | 'legRef'>): number | null {
  const L = rep.legRef > 0 ? rep.legRef : rep.bottom.legLen
  return L > 0 ? (rep.bottom.kneeY - rep.bottom.hipY) / L : null
}

export function scoreRep(rep: Rep, options: FormOptions = {}): RepResult {
  const o = { ...FORM_DEFAULTS, ...options }
  const checks: Check[] = []
  const add = (id: CheckId, value: number | null, ok: number, bad: number) => {
    if (value == null || !Number.isFinite(value)) return
    const g = grade(value, ok, bad)
    checks.push({ id, grade: g, ok: g >= 0.999, value, weight: WEIGHTS[id] })
  }
  add('depth', depthOf(rep), o.depthOk, o.depthBad)
  if (rep.bottom.view === 'front') add('knees', rep.minKneeRatio, o.kneesOk, o.kneesBad)
  if (rep.bottom.view === 'side') add('torso', rep.bottom.torsoLean, o.leanOk, o.leanBad)
  add('heels', rep.heelRise, o.heelOk, o.heelBad)
  add('lockout', rep.topKnee, o.lockOk, o.lockBad)

  const total = checks.reduce((s, c) => s + c.weight, 0)
  const score = total ? Math.round(100 * checks.reduce((s, c) => s + c.weight * c.grade, 0) / total) : 0
  // The fault to tell: the one that cost the most points, the order above breaking a tie.
  const missed = checks.filter(c => !c.ok)
    .sort((a, b) => (b.weight * (1 - b.grade)) - (a.weight * (1 - a.grade)) || CHECK_ORDER.indexOf(a.id) - CHECK_ORDER.indexOf(b.id))
  return { n: rep.n, score, checks, worst: missed[0]?.id ?? null }
}

export interface SetSummary { reps: number; average: number; best: number; worst: number; faults: Record<CheckId, number> }

/** A set in numbers: the average score and how many reps missed each check. */
export function summarize(results: readonly RepResult[]): SetSummary {
  const faults: Record<CheckId, number> = { depth: 0, knees: 0, torso: 0, heels: 0, lockout: 0 }
  for (const r of results) for (const c of r.checks) if (!c.ok) faults[c.id]++
  const scores = results.map(r => r.score)
  return {
    reps: results.length,
    average: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 0,
    best: scores.length ? Math.max(...scores) : 0,
    worst: scores.length ? Math.min(...scores) : 0,
    faults,
  }
}
