// Made-up bodies for the movement tests: all 33 points of a stick figure posed by the direction of
// each body segment. Not real recordings: those belong in fixtures.
//
// A direction is in degrees from straight down, turning toward the way the person faces (side
// view) or outward from the middle (front view): 0 points down, 90 forward (or out to the side),
// 180 straight up, -90 backward (or across the body).
import { LM } from '../pose/landmarks.ts'
import type { Landmark } from '../pose/types.ts'
import type { View } from './body.ts'

export interface Segs {
  torso: number; neck: number; thigh: number; shin: number; foot: number; upperArm: number; forearm: number
}
export interface FigureOpts {
  view?: View
  /** Where the hips are in the picture. */
  hip?: { x: number; y: number }
  /** Per-side directions; the left side's is used for both when the right is not given. */
  L?: Partial<Segs>
  R?: Partial<Segs>
  /** Front view: half the hips' and shoulders' width. */
  hipHalf?: number
  shoulderHalf?: number
  /** Visibility of the far side in a side view. */
  farVis?: number
}

const LEN: Segs = { torso: 0.3, neck: 0.1, thigh: 0.24, shin: 0.23, foot: 0.07, upperArm: 0.17, forearm: 0.15 }
export const STAND: Segs = { torso: 180, neck: 180, thigh: 0, shin: 0, foot: 90, upperArm: 0, forearm: 0 }
const rad = (d: number) => d * Math.PI / 180

export function figure(o: FigureOpts = {}): Landmark[] {
  const view = o.view ?? 'side'
  const lm: Landmark[] = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, v: 0 }))
  const hip = o.hip ?? { x: 0.5, y: 0.5 }
  const put = (i: number, p: { x: number; y: number }, v: number) => { lm[i] = { x: p.x, y: p.y, z: 0, v } }

  for (const side of ['L', 'R'] as const) {
    const d: Segs = { ...STAND, ...(o.L ?? {}), ...(side === 'R' ? (o.R ?? {}) : {}) }
    // Side view: facing +x, the far side drawn a hair away. Front view: L on the picture's left,
    // "outward" toward its own edge.
    const sx = view === 'front' ? (side === 'L' ? -1 : 1) : 1
    const off = view === 'front' ? 0 : (side === 'R' ? 0.01 : 0)
    const v = view === 'side' && side === 'R' ? (o.farVis ?? 0.7) : 0.95
    const go = (p: { x: number; y: number }, deg: number, len: number) => ({ x: p.x + sx * len * Math.sin(rad(deg)), y: p.y + len * Math.cos(rad(deg)) })
    const h = { x: hip.x + (view === 'front' ? sx * (o.hipHalf ?? 0.07) : off), y: hip.y }
    const sh0 = go({ x: hip.x + off, y: hip.y }, d.torso, LEN.torso)
    const sh = view === 'front' ? { x: sh0.x + sx * (o.shoulderHalf ?? 0.1), y: sh0.y } : sh0
    const k = go(h, d.thigh, LEN.thigh), a = go(k, d.shin, LEN.shin), f = go(a, d.foot, LEN.foot)
    const heel = go(a, d.foot + 180, LEN.foot * 0.4)
    const e = go(sh, d.upperArm, LEN.upperArm), w = go(e, d.forearm, LEN.forearm)
    const ear = go(sh0, d.neck, LEN.neck)
    const I = side === 'L'
      ? { sh: LM.L_SHOULDER, el: LM.L_ELBOW, wr: LM.L_WRIST, hip: LM.L_HIP, kn: LM.L_KNEE, an: LM.L_ANKLE, he: LM.L_HEEL, ft: LM.L_FOOT, ear: LM.L_EAR, pi: LM.L_PINKY, ix: LM.L_INDEX, th: LM.L_THUMB, eye: [LM.L_EYE_IN, LM.L_EYE, LM.L_EYE_OUT], mo: LM.MOUTH_L }
      : { sh: LM.R_SHOULDER, el: LM.R_ELBOW, wr: LM.R_WRIST, hip: LM.R_HIP, kn: LM.R_KNEE, an: LM.R_ANKLE, he: LM.R_HEEL, ft: LM.R_FOOT, ear: LM.R_EAR, pi: LM.R_PINKY, ix: LM.R_INDEX, th: LM.R_THUMB, eye: [LM.R_EYE_IN, LM.R_EYE, LM.R_EYE_OUT], mo: LM.MOUTH_R }
    put(I.sh, sh, v); put(I.el, e, v); put(I.wr, w, v); put(I.hip, h, v); put(I.kn, k, v); put(I.an, a, v)
    put(I.he, heel, v); put(I.ft, f, v)
    put(I.ear, view === 'front' ? { x: ear.x + sx * 0.03, y: ear.y } : ear, v)
    for (const i of [I.pi, I.ix, I.th]) put(i, go(w, d.forearm, 0.03), v)
    for (const i of I.eye) put(i, view === 'front' ? { x: ear.x + sx * 0.015, y: ear.y - 0.01 } : go(ear, d.neck - 60, 0.03), v)
    put(I.mo, view === 'front' ? { x: ear.x + sx * 0.01, y: ear.y + 0.02 } : go(ear, d.neck - 120, 0.03), v)
    if (side === 'L') put(LM.NOSE, view === 'front' ? { x: ear.x + 0.0, y: ear.y } : go(ear, d.neck - 90, 0.04), 0.95)
  }
  if (view === 'front') {
    // The nose between the ears.
    const l = lm[LM.L_EAR]!, r = lm[LM.R_EAR]!
    lm[LM.NOSE] = { x: (l.x + r.x) / 2, y: (l.y + r.y) / 2, z: 0, v: 0.95 }
  }
  return lm
}

/** Values for one rep: from `a` to `b` in outMs, back in backMs, then a pause, at dt ms a frame. */
export function ramp(a: number, b: number, outMs = 700, backMs = 700, dt = 33, pauseMs = 500): number[] {
  return [...line(a, b, outMs, dt), ...line(b, a, backMs, dt), ...Array(Math.round(pauseMs / dt)).fill(a)]
}

/** Values from `a` to `b` over ms, at dt ms a frame. */
export function line(a: number, b: number, ms: number, dt = 33): number[] {
  const n = Math.max(1, Math.round(ms / dt))
  return Array.from({ length: n }, (_, i) => a + (b - a) * (i + 1) / n)
}
