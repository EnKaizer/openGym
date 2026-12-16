// From jpodlasnisky/openGym, branch feat/camera-reps (AGPL-3.0-or-later), kept with its author's credit.
// MediaPipe's 33 body points by name, the lines drawn between them, and the reading of a Pose
// Landmarker result into a PoseFrame. Pure.
import type { Landmark, PoseFrame } from './types.ts'

export const LM = {
  NOSE: 0,
  L_SHOULDER: 11, R_SHOULDER: 12, L_ELBOW: 13, R_ELBOW: 14, L_WRIST: 15, R_WRIST: 16,
  L_HIP: 23, R_HIP: 24, L_KNEE: 25, R_KNEE: 26, L_ANKLE: 27, R_ANKLE: 28,
  L_HEEL: 29, R_HEEL: 30, L_FOOT: 31, R_FOOT: 32,
} as const

/** The body's lines: torso, arms, legs and feet. No face and no fingers, which only add noise here. */
export const SKELETON: ReadonlyArray<readonly [number, number]> = [
  [LM.L_SHOULDER, LM.R_SHOULDER], [LM.L_HIP, LM.R_HIP],
  [LM.L_SHOULDER, LM.L_HIP], [LM.R_SHOULDER, LM.R_HIP],
  [LM.L_SHOULDER, LM.L_ELBOW], [LM.L_ELBOW, LM.L_WRIST],
  [LM.R_SHOULDER, LM.R_ELBOW], [LM.R_ELBOW, LM.R_WRIST],
  [LM.L_HIP, LM.L_KNEE], [LM.L_KNEE, LM.L_ANKLE],
  [LM.R_HIP, LM.R_KNEE], [LM.R_KNEE, LM.R_ANKLE],
  [LM.L_ANKLE, LM.L_HEEL], [LM.L_HEEL, LM.L_FOOT], [LM.L_ANKLE, LM.L_FOOT],
  [LM.R_ANKLE, LM.R_HEEL], [LM.R_HEEL, LM.R_FOOT], [LM.R_ANKLE, LM.R_FOOT],
]

interface RawPoint { x: number; y: number; z: number; visibility?: number }

/** The first pose of a Pose Landmarker result as a PoseFrame at time t (ms). */
export function toPoseFrame(result: { landmarks?: RawPoint[][] }, t: number): PoseFrame {
  const pose = result.landmarks?.[0]
  if (!pose || !pose.length) return { t, lm: null }
  const lm: Landmark[] = pose.map(p => ({ x: p.x, y: p.y, z: p.z, v: p.visibility ?? 0 }))
  return { t, lm }
}
