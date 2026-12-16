// Steadier points: a One Euro filter (Casiez, Roussel and Vogel, CHI 2012) on each of the 33
// points, picture and world alike. Pure.
//
// A pose model's points shake by a pixel or two from frame to frame even on a still body, and a
// joint angle read off three shaking points shakes more. A plain average would steady them but
// drag behind a fast rep; the One Euro filter smooths hard when a point is slow and lets go when
// it moves fast, so a still body reads still and a quick rep is not cut short.
import type { Landmark, PoseFrame } from './types.ts'

export const SMOOTH_DEFAULTS = Object.freeze({ minCutoff: 1.2, beta: 0.4, dCutoff: 1.0 })
export type SmoothOptions = Partial<typeof SMOOTH_DEFAULTS>

const alpha = (cutoff: number, dt: number) => {
  const tau = 1 / (2 * Math.PI * cutoff)
  return 1 / (1 + tau / dt)
}

/** One number over time. */
export function oneEuro(options: SmoothOptions = {}) {
  const o = { ...SMOOTH_DEFAULTS, ...options }
  let x: number | null = null
  let dx = 0
  let lastT: number | null = null
  return (value: number, tMs: number): number => {
    if (x == null || lastT == null || !(tMs > lastT)) { x = value; lastT = tMs; return value }
    const dt = (tMs - lastT) / 1000
    lastT = tMs
    const rawDx = (value - x) / dt
    dx = dx + alpha(o.dCutoff, dt) * (rawDx - dx)
    const cutoff = o.minCutoff + o.beta * Math.abs(dx)
    x = x + alpha(cutoff, dt) * (value - x)
    return x
  }
}

/** A filter per coordinate of every point. Visibility passes through as it is. A frame with
 *  nobody in it, or a gap over `resetMs`, starts the filters over so a new body never slides in. */
export function createPoseSmoother(options: SmoothOptions & { resetMs?: number } = {}) {
  const resetMs = options.resetMs ?? 500
  let lmF: ((v: number, t: number) => number)[] = []
  let wF: ((v: number, t: number) => number)[] = []
  let lastT = -Infinity
  const make = (n: number) => Array.from({ length: n * 3 }, () => oneEuro(options))
  const run = (pts: Landmark[], fs: ((v: number, t: number) => number)[], t: number): Landmark[] =>
    pts.map((p, i) => ({ x: fs[i * 3]!(p.x, t), y: fs[i * 3 + 1]!(p.y, t), z: fs[i * 3 + 2]!(p.z, t), v: p.v }))

  return (f: PoseFrame): PoseFrame => {
    if (!f.lm) { lmF = []; wF = []; return f }
    if (f.t - lastT > resetMs || lmF.length !== f.lm.length * 3) { lmF = make(f.lm.length); wF = [] }
    lastT = f.t
    const lm = run(f.lm, lmF, f.t)
    if (!f.world) return { t: f.t, lm }
    if (wF.length !== f.world.length * 3) wF = make(f.world.length)
    return { t: f.t, lm, world: run(f.world, wF, f.t) }
  }
}
