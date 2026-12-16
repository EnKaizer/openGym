// Squat geometry from MediaPipe's 33 pose landmarks (docs/dev/CAMERA_SQUAT.md). Pure.
//
// Side view and front view, because each sees a different fault: from the side the torso lean and
// the heels, from the front the knees caving in. Depth is read in both. The side-view reading
// (angleAt, leanFromVertical, pickSide, the hip/knee/heel heights) is ported from the squat rep
// counter in iamtechnoana/openGym, branch kisisel (AGPL-3.0-or-later), with its author's credit.
//
// x and y arrive as 0..1 of the picture's width and height, so x is stretched by the aspect ratio
// before anything is measured. Image y grows downward.
import { LM } from '../pose/landmarks.ts'
import type { Landmark } from '../pose/types.ts'

export type View = 'side' | 'front'
export type Side = 'left' | 'right'

/** A point is trusted from this MediaPipe visibility up. */
export const MIN_VIS = 0.6

export const LEG = {
  left: { shoulder: LM.L_SHOULDER, hip: LM.L_HIP, knee: LM.L_KNEE, ankle: LM.L_ANKLE, heel: LM.L_HEEL },
  right: { shoulder: LM.R_SHOULDER, hip: LM.R_HIP, knee: LM.R_KNEE, ankle: LM.R_ANKLE, heel: LM.R_HEEL },
} as const

/** What one frame says about the squat. `knee` is the signal reps are counted on, in degrees:
 *  about 180 standing, 90 at thighs level. From the side it is the knee's angle in the picture.
 *  From the front, where that angle hardly changes in the picture, it is the knees' true 3D angle
 *  off MediaPipe's world points (both knees averaged; about 155 standing), or, without world
 *  points, read off how far the hip has come down to the knee (frontKneeSignal). */
export interface SquatFrame {
  view: View
  side: Side | null
  knee: number
  /** Torso lean from vertical in degrees; side view only, null when the shoulder is unsure. */
  torsoLean: number | null
  /** Heights, y growing downward: in the picture, or in metres from the front with world points
   *  (the four below are always in the same units, so their ratios hold either way). */
  hipY: number
  kneeY: number
  heelY: number | null
  /** Hip to knee to ankle. */
  legLen: number
  /** Front view: knee spread over ankle spread. Under 1 the knees are inside the feet. */
  kneeRatio: number | null
}

interface P { x: number; y: number; v: number }

const vis = (p: Landmark | undefined): number => (p && typeof p.v === 'number' ? p.v : 0)
const dist = (a: P, b: P): number => Math.hypot(a.x - b.x, a.y - b.y)
const mid = (a: P, b: P): P => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, v: Math.min(a.v, b.v) })

/** Angle ABC at B, in degrees 0..180; null for a missing or coincident point. */
export function angleAt(a: P | null, b: P | null, c: P | null): number | null {
  if (!a || !b || !c) return null
  const ux = a.x - b.x, uy = a.y - b.y, vx = c.x - b.x, vy = c.y - b.y
  const nu = Math.hypot(ux, uy), nv = Math.hypot(vx, vy)
  if (nu === 0 || nv === 0) return null
  const cos = Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (nu * nv)))
  return Math.acos(cos) * 180 / Math.PI
}

/** How far the segment bottom→top leans from straight up, in degrees. */
export function leanFromVertical(top: P, bottom: P): number {
  return Math.atan2(Math.abs(top.x - bottom.x), bottom.y - top.y) * 180 / Math.PI
}

/** The leg the camera sees best: the side view reads that one. */
export function pickSide(lm: Landmark[]): Side {
  const score = (s: Side) => vis(lm[LEG[s].hip]) + vis(lm[LEG[s].knee]) + vis(lm[LEG[s].ankle])
  return score('right') > score('left') ? 'right' : 'left'
}

/** Shoulders and hips wide apart next to the torso's height: the camera faces the person. From
 *  the side both pairs fold onto each other. Null when the four points are not all seen. */
export function guessView(lm: Landmark[] | null, aspect = 1): View | null {
  if (!Array.isArray(lm) || lm.length < 33) return null
  const pts = [LM.L_SHOULDER, LM.R_SHOULDER, LM.L_HIP, LM.R_HIP].map(i => lm[i])
  if (pts.some(p => vis(p) < MIN_VIS)) return null
  const [ls, rs, lh, rh] = pts.map(p => ({ x: p!.x * aspect, y: p!.y, v: p!.v })) as [P, P, P, P]
  const torso = dist(mid(ls, rs), mid(lh, rh))
  if (!(torso > 0)) return null
  const spread = (Math.abs(ls.x - rs.x) + Math.abs(lh.x - rh.x)) / 2
  return spread / torso > 0.4 ? 'front' : 'side'
}

/** Front view: the hip's height over the knee against the shin's length, as a knee angle.
 *  Standing the thigh is about a shin long (ratio 1, 180°); at thighs level the hip is at the
 *  knee (ratio 0, 90°); below that it goes on down. */
export function frontKneeSignal(hipY: number, kneeY: number, ankleY: number): number | null {
  const shin = ankleY - kneeY
  if (!(shin > 0)) return null
  const r = Math.max(-0.5, Math.min(1, (kneeY - hipY) / shin))
  return 90 + 90 * r
}

const pointOf = (lm: Landmark[], i: number, aspect: number): P | null => {
  const p = lm[i]
  return p ? { x: p.x * aspect, y: p.y, v: vis(p) } : null
}

function sideMetrics(lm: Landmark[], aspect: number): SquatFrame | null {
  const near = pickSide(lm)
  // The leg nearer the camera, or the far one when the near leg misses a point.
  return sideLeg(lm, aspect, near) ?? sideLeg(lm, aspect, near === 'left' ? 'right' : 'left')
}

function sideLeg(lm: Landmark[], aspect: number, side: Side): SquatFrame | null {
  const at = (k: keyof typeof LEG.left) => pointOf(lm, LEG[side][k], aspect)
  const hip = at('hip'), knee = at('knee'), ankle = at('ankle'), shoulder = at('shoulder'), heel = at('heel')
  if (!hip || !knee || !ankle || hip.v < MIN_VIS || knee.v < MIN_VIS || ankle.v < MIN_VIS) return null
  const kneeAngle = angleAt(hip, knee, ankle)
  if (kneeAngle == null) return null
  return {
    view: 'side', side, knee: kneeAngle,
    torsoLean: shoulder && shoulder.v >= MIN_VIS ? leanFromVertical(shoulder, hip) : null,
    hipY: hip.y, kneeY: knee.y,
    heelY: heel && heel.v >= MIN_VIS ? heel.y : null,
    legLen: dist(hip, knee) + dist(knee, ankle),
    kneeRatio: null,
  }
}

/** The angle at b in 3D, degrees. */
function angle3(a: Landmark, b: Landmark, c: Landmark): number | null {
  const u = [a.x - b.x, a.y - b.y, a.z - b.z], w = [c.x - b.x, c.y - b.y, c.z - b.z]
  const nu = Math.hypot(u[0]!, u[1]!, u[2]!), nw = Math.hypot(w[0]!, w[1]!, w[2]!)
  if (!(nu > 0 && nw > 0)) return null
  const cos = (u[0]! * w[0]! + u[1]! * w[1]! + u[2]! * w[2]!) / (nu * nw)
  return Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI
}

function frontMetrics(lm: Landmark[], aspect: number, world: Landmark[] | null): SquatFrame | null {
  const legs = (['left', 'right'] as const).map(s => ({
    hip: pointOf(lm, LEG[s].hip, aspect), knee: pointOf(lm, LEG[s].knee, aspect),
    ankle: pointOf(lm, LEG[s].ankle, aspect), heel: pointOf(lm, LEG[s].heel, aspect),
  }))
  const ok = (p: P | null): p is P => !!p && p.v >= MIN_VIS
  const legOk = legs.map(l => ok(l.hip) && ok(l.knee) && ok(l.ankle))
  if (!legOk[0] && !legOk[1]) return null
  if (!legOk[0] || !legOk[1]) {
    // One leg out of sight (cut off by the frame, hidden behind the other): the count goes on with
    // the leg that is seen, on its 3D knee angle. Knees caving in needs both, so it waits.
    if (!world || world.length !== lm.length) return null
    const s: Side = legOk[0] ? 'left' : 'right'
    const w = (k: keyof typeof LEG.left) => world[LEG[s][k]]!
    const k1 = angle3(w('hip'), w('knee'), w('ankle'))
    if (k1 == null) return null
    const d3 = (a: Landmark, b: Landmark) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
    return {
      view: 'front', side: null, knee: k1, torsoLean: null, hipY: w('hip').y, kneeY: w('knee').y,
      heelY: null, legLen: d3(w('hip'), w('knee')) + d3(w('knee'), w('ankle')), kneeRatio: null,
    }
  }
  const [L, R] = legs as [{ hip: P; knee: P; ankle: P; heel: P | null }, { hip: P; knee: P; ankle: P; heel: P | null }]
  const hipY = (L.hip.y + R.hip.y) / 2, kneeY = (L.knee.y + R.knee.y) / 2, ankleY = (L.ankle.y + R.ankle.y) / 2
  const ankleSpread = Math.abs(L.ankle.x - R.ankle.x)
  const kneeRatio = ankleSpread > 0 ? Math.abs(L.knee.x - R.knee.x) / ankleSpread : null
  const heels = [L.heel, R.heel].filter(ok)
  // With world points the signal is the knees' 3D angle and the heights (depth, heel lift) are
  // read in metres, so the camera's tilt no longer shrinks the thigh. Tested on filmed squats
  // (scripts/calibration): a phone at chest height saw the hip barely drop toward the knee in the
  // picture while the 3D angle followed every rep.
  if (world && world.length === lm.length) {
    const w = (s: Side, k: keyof typeof LEG.left) => world[LEG[s][k]]!
    const kl = angle3(w('left', 'hip'), w('left', 'knee'), w('left', 'ankle'))
    const kr = angle3(w('right', 'hip'), w('right', 'knee'), w('right', 'ankle'))
    if (kl != null && kr != null) {
      const mid = (k: keyof typeof LEG.left) => (w('left', k).y + w('right', k).y) / 2
      const d3 = (a: Landmark, b: Landmark) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
      return {
        view: 'front', side: null, knee: (kl + kr) / 2, torsoLean: null, hipY: mid('hip'), kneeY: mid('knee'),
        // World heights are measured from the hips, which drop on every rep: no heel reading.
        heelY: null,
        legLen: (['left', 'right'] as const).reduce((sum, s) => sum + d3(w(s, 'hip'), w(s, 'knee')) + d3(w(s, 'knee'), w(s, 'ankle')), 0) / 2,
        kneeRatio,
      }
    }
  }
  const knee = frontKneeSignal(hipY, kneeY, ankleY)
  if (knee == null) return null
  return {
    view: 'front', side: null, knee, torsoLean: null, hipY, kneeY,
    heelY: heels.length ? heels.reduce((s, h) => s + h.y, 0) / heels.length : null,
    legLen: (dist(L.hip, L.knee) + dist(L.knee, L.ankle) + dist(R.hip, R.knee) + dist(R.knee, R.ankle)) / 2,
    kneeRatio,
  }
}

/** One frame read as `view`; null when the points it needs are not seen well enough. */
export function frameMetrics(lm: Landmark[] | null, view: View, aspect = 1, world: Landmark[] | null = null): SquatFrame | null {
  if (!Array.isArray(lm) || lm.length < 33) return null
  return view === 'front' ? frontMetrics(lm, aspect, world) : sideMetrics(lm, aspect)
}
