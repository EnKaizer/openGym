// Made-up bodies for the squat tests: the 33 points of someone squatting, seen from the side or
// from the front, at a chosen depth. `thigh` is the thigh's angle from vertical in degrees: 0
// standing, 90 thighs level with the floor. Not real recordings: those belong in fixtures.
import { LM } from '../pose/landmarks.ts'
import type { Landmark } from '../pose/types.ts'

const empty = (): Landmark[] => Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, v: 0 }))
const rad = (d: number) => d * Math.PI / 180
const THIGH = 0.2, SHIN = 0.2, TORSO = 0.3

export interface SidePose { thigh: number; lean?: number; heelLift?: number }

export function sidePose({ thigh, lean = 20, heelLift = 0 }: SidePose): Landmark[] {
  const lm = empty()
  const shinTilt = rad(thigh * 0.4), th = rad(thigh)
  const ankle = { x: 0.5, y: 0.9 - heelLift }
  const knee = { x: ankle.x + SHIN * Math.sin(shinTilt), y: ankle.y - SHIN * Math.cos(shinTilt) }
  const hip = { x: knee.x - THIGH * Math.sin(th), y: knee.y - THIGH * Math.cos(th) }
  const sh = { x: hip.x + TORSO * Math.sin(rad(lean)), y: hip.y - TORSO * Math.cos(rad(lean)) }
  const put = (i: number, p: { x: number; y: number }, v = 0.95) => { lm[i] = { x: p.x, y: p.y, z: 0, v } }
  put(LM.L_ANKLE, ankle); put(LM.L_KNEE, knee); put(LM.L_HIP, hip); put(LM.L_SHOULDER, sh)
  put(LM.L_HEEL, { x: ankle.x - 0.03, y: 0.91 - heelLift * 2 })
  // The far side, nearly on top of the near one and seen less well.
  const far = (p: { x: number; y: number }) => ({ x: p.x + 0.01, y: p.y })
  put(LM.R_ANKLE, far(ankle), 0.7); put(LM.R_KNEE, far(knee), 0.7); put(LM.R_HIP, far(hip), 0.7); put(LM.R_SHOULDER, far(sh), 0.7)
  return lm
}

export interface FrontPose { thigh: number; kneesIn?: number }

/** kneesIn: how far each knee moves toward the middle, as a share of the half-stance (0..1). */
export function frontPose({ thigh, kneesIn = 0 }: FrontPose): Landmark[] {
  const lm = empty()
  const shinTilt = rad(thigh * 0.4), th = rad(thigh)
  const put = (i: number, x: number, y: number) => { lm[i] = { x, y, z: 0, v: 0.95 } }
  for (const s of [-1, 1]) {
    const ankleX = 0.5 + s * 0.09, hipX = 0.5 + s * 0.06
    const kneeY = 0.9 - SHIN * Math.cos(shinTilt)
    const hipY = kneeY - THIGH * Math.cos(th)
    const kneeX = 0.5 + s * 0.09 * (1 - kneesIn)
    const L = s < 0
    put(L ? LM.L_ANKLE : LM.R_ANKLE, ankleX, 0.9)
    put(L ? LM.L_HEEL : LM.R_HEEL, ankleX, 0.91)
    put(L ? LM.L_KNEE : LM.R_KNEE, kneeX, kneeY)
    put(L ? LM.L_HIP : LM.R_HIP, hipX, hipY)
    put(L ? LM.L_SHOULDER : LM.R_SHOULDER, 0.5 + s * 0.1, hipY - TORSO)
  }
  return lm
}

/** Thigh angles for one rep: down to `depth` in downMs, back up in upMs, at dt ms a frame. */
export function repThighs(depth: number, downMs = 700, upMs = 700, dt = 33): number[] {
  const ramp = (a: number, b: number, ms: number) => {
    const n = Math.max(1, Math.round(ms / dt))
    return Array.from({ length: n }, (_, i) => a + (b - a) * (i + 1) / n)
  }
  return [...ramp(0, depth, downMs), ...ramp(depth, 0, upMs), ...Array(10).fill(0)]
}
