// One frame's body, read for the movement checks (docs/dev/CAMERA_MOVEMENT.md). Pure.
//
// All 33 MediaPipe points come in (a result with fewer is no body, MIN_POSE_POINTS); a reading needs
// only the joints it uses seen (keypoints.ts). Joint
// angles are measured in 3D on MediaPipe's world points when the reader gives them, so a knee or
// an elbow reads the same from the side, from the front or anywhere between; without them (tests,
// an older reader) they are measured in the picture. Leans, heights and lines (is the torso
// upright, is the hip above the shoulder-ankle line) are always read in the picture, where "down"
// is the floor as long as the phone stands upright.
//
// The picture's x and y arrive as 0..1 of its width and height, so x is stretched by the aspect
// ratio before anything is measured. Picture y grows downward.
import { LM, MIN_POSE_POINTS } from '../pose/landmarks.ts'
import type { Landmark } from '../pose/types.ts'

export type View = 'side' | 'front'
export type Side = 'L' | 'R'
export type Joint = 'ear' | 'shoulder' | 'elbow' | 'wrist' | 'hip' | 'knee' | 'ankle' | 'heel' | 'foot'
export const SIDES: readonly Side[] = ['L', 'R']

/** A point is trusted from this MediaPipe visibility up. */
export const MIN_VIS = 0.55

export const JOINT: Readonly<Record<Side, Readonly<Record<Joint, number>>>> = {
  L: { ear: LM.L_EAR, shoulder: LM.L_SHOULDER, elbow: LM.L_ELBOW, wrist: LM.L_WRIST, hip: LM.L_HIP, knee: LM.L_KNEE, ankle: LM.L_ANKLE, heel: LM.L_HEEL, foot: LM.L_FOOT },
  R: { ear: LM.R_EAR, shoulder: LM.R_SHOULDER, elbow: LM.R_ELBOW, wrist: LM.R_WRIST, hip: LM.R_HIP, knee: LM.R_KNEE, ankle: LM.R_ANKLE, heel: LM.R_HEEL, foot: LM.R_FOOT },
}

export interface P { x: number; y: number; z: number }

export interface Body {
  view: View
  /** The side nearer the camera, the one a side view reads. */
  near: Side
  /** Whether joint angles are true 3D angles. */
  has3d: boolean
  seen(j: Joint, s: Side): boolean
  /** A point in the picture (x stretched by the aspect ratio), null when not seen well. */
  pt(j: Joint, s: Side): P | null
  nose(): P | null
  /** The angle a-m-c at m, in degrees 0..180. */
  angle(a: Joint, m: Joint, c: Joint, s: Side): number | null
  /** How far the segment bottom→top leans from straight up, in the picture, 0..180. */
  lean(top: Joint, bottom: Joint, s: Side): number | null
  /** How far `p` sits above the line a-c in the picture (negative: below), in lengths of a-c. */
  above(p: Joint, a: Joint, c: Joint, s: Side): number | null
  /** Distance a-b in the picture. */
  len(a: Joint, b: Joint, s: Side): number | null
  /** The direction a→b: in 3D on the world points when there are any, else in the picture. */
  dir(a: Joint, b: Joint, s: Side): P | null
}

const visOf = (p: Landmark | undefined): number => (p && typeof p.v === 'number' ? p.v : 0)

/** Angle a-m-c at m in degrees for 2D or 3D points; null for a coincident point. */
export function angle3(a: P, m: P, c: P): number | null {
  const ux = a.x - m.x, uy = a.y - m.y, uz = a.z - m.z
  const vx = c.x - m.x, vy = c.y - m.y, vz = c.z - m.z
  const nu = Math.hypot(ux, uy, uz), nv = Math.hypot(vx, vy, vz)
  if (nu === 0 || nv === 0) return null
  const cos = Math.max(-1, Math.min(1, (ux * vx + uy * vy + uz * vz) / (nu * nv)))
  return Math.acos(cos) * 180 / Math.PI
}

/** Lean of bottom→top from straight up in the picture: 0 upright, 90 lying, 180 upside down. */
export function leanOf(top: P, bottom: P): number {
  return Math.atan2(Math.abs(top.x - bottom.x), bottom.y - top.y) * 180 / Math.PI
}

/** Signed height of p over the line a-c (picture y grows down), in lengths of a-c. */
export function aboveLine(p: P, a: P, c: P): number | null {
  const dx = c.x - a.x, dy = c.y - a.y
  const L = Math.hypot(dx, dy)
  if (!(L > 0)) return null
  // Perpendicular distance, signed so that "up" in the picture is positive whichever end is left.
  const cross = (dx * (p.y - a.y) - dy * (p.x - a.x)) / L
  return (dx >= 0 ? -cross : cross) / L
}

const sideScore = (lm: Landmark[], s: Side): number =>
  (['shoulder', 'elbow', 'wrist', 'hip', 'knee', 'ankle'] as const).reduce((sum, j) => sum + visOf(lm[JOINT[s][j]]), 0)

/** The side the camera sees better. */
export function nearSide(lm: Landmark[]): Side {
  return sideScore(lm, 'R') > sideScore(lm, 'L') ? 'R' : 'L'
}

/** Shoulders and hips wide apart next to the torso's length: the camera faces the person. From
 *  the side both pairs fold onto each other. Null when the four points are not all seen. */
export function guessView(lm: Landmark[] | null, aspect = 1): View | null {
  if (!Array.isArray(lm) || lm.length < MIN_POSE_POINTS) return null
  const pts = [LM.L_SHOULDER, LM.R_SHOULDER, LM.L_HIP, LM.R_HIP].map(i => lm[i]!)
  if (pts.some(p => visOf(p) < MIN_VIS)) return null
  const [ls, rs, lh, rh] = pts.map(p => ({ x: p.x * aspect, y: p.y }))
  const torso = Math.hypot((ls!.x + rs!.x - lh!.x - rh!.x) / 2, (ls!.y + rs!.y - lh!.y - rh!.y) / 2)
  if (!(torso > 0)) return null
  const spread = (Math.hypot(ls!.x - rs!.x, ls!.y - rs!.y) + Math.hypot(lh!.x - rh!.x, lh!.y - rh!.y)) / 2
  return spread / torso > 0.4 ? 'front' : 'side'
}

export function makeBody(lm: Landmark[] | null, opts: { view: View; aspect?: number; world?: Landmark[] | null }): Body | null {
  if (!Array.isArray(lm) || lm.length < MIN_POSE_POINTS) return null
  const aspect = opts.aspect ?? 1
  const world = Array.isArray(opts.world) && opts.world.length === lm.length ? opts.world : null
  const idx = (j: Joint, s: Side) => JOINT[s][j]
  const seenAt = (i: number) => visOf(lm[i]) >= MIN_VIS
  const pic = (i: number): P | null => (seenAt(i) ? { x: lm[i]!.x * aspect, y: lm[i]!.y, z: 0 } : null)
  const w3 = (i: number): P | null => (world && seenAt(i) ? { x: world[i]!.x, y: world[i]!.y, z: world[i]!.z } : null)

  return {
    view: opts.view,
    near: nearSide(lm),
    has3d: !!world,
    seen: (j, s) => seenAt(idx(j, s)),
    pt: (j, s) => pic(idx(j, s)),
    nose: () => pic(LM.NOSE),
    angle(a, m, c, s) {
      const get = world ? w3 : pic
      const A = get(idx(a, s)), M = get(idx(m, s)), C = get(idx(c, s))
      return A && M && C ? angle3(A, M, C) : null
    },
    lean(top, bottom, s) {
      const T = pic(idx(top, s)), B = pic(idx(bottom, s))
      return T && B ? leanOf(T, B) : null
    },
    above(p, a, c, s) {
      const Pp = pic(idx(p, s)), A = pic(idx(a, s)), C = pic(idx(c, s))
      return Pp && A && C ? aboveLine(Pp, A, C) : null
    },
    len(a, b, s) {
      const A = pic(idx(a, s)), B = pic(idx(b, s))
      return A && B ? Math.hypot(A.x - B.x, A.y - B.y) : null
    },
    dir(a, b, s) {
      const get = world ? w3 : pic
      const A = get(idx(a, s)), B = get(idx(b, s))
      return A && B ? { x: B.x - A.x, y: B.y - A.y, z: B.z - A.z } : null
    },
  }
}

/** The mean of the numbers given, null when there are none. */
export function avg(...xs: (number | null | undefined)[]): number | null {
  const ok = xs.filter((x): x is number => typeof x === 'number' && Number.isFinite(x))
  return ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : null
}

/** A per-side reading for this frame: the side asked for; from the side the near side, or the far
 *  one when the near side misses a point it needs; from the front both sides averaged, or the one
 *  side that is seen. */
export function sided(b: Body, s: Side | undefined, f: (s: Side) => number | null): number | null {
  if (s) return f(s)
  if (b.view === 'side') return f(b.near) ?? f(b.near === 'L' ? 'R' : 'L')
  return avg(f('L'), f('R'))
}

/** How far the two sides differ, from the front only (from the side the far one is hidden). */
export function lrDiff(b: Body, f: (s: Side) => number | null): number | null {
  if (b.view !== 'front') return null
  const l = f('L'), r = f('R')
  return l == null || r == null ? null : Math.abs(l - r)
}
