// From jpodlasnisky/openGym, branch feat/camera-reps (AGPL-3.0-or-later), kept with its author's credit.
// MediaPipe's 33 body points by name, the lines drawn between them, and the reading of a Pose
// Landmarker result into a PoseFrame. Pure.
//
// The skeleton is always the full body model (docs/dev/CAMERA_MOVEMENT.md, "Fewest and most
// points"): MediaPipe gives 33, the most, and all 33 are read and drawn. A result with fewer is not
// a whole body model and is not taken. How many of them must be *seen* is per movement
// (lib/movement/keypoints.ts).
import type { Landmark, PoseFrame } from './types.ts'

/** How many points MediaPipe's pose model gives, and the fewest a pose result must carry to be read. */
export const POSE_POINTS = 33
export const MIN_POSE_POINTS = 32

export const LM = {
  NOSE: 0,
  L_EYE_IN: 1, L_EYE: 2, L_EYE_OUT: 3, R_EYE_IN: 4, R_EYE: 5, R_EYE_OUT: 6,
  L_EAR: 7, R_EAR: 8, MOUTH_L: 9, MOUTH_R: 10,
  L_SHOULDER: 11, R_SHOULDER: 12, L_ELBOW: 13, R_ELBOW: 14, L_WRIST: 15, R_WRIST: 16,
  L_PINKY: 17, R_PINKY: 18, L_INDEX: 19, R_INDEX: 20, L_THUMB: 21, R_THUMB: 22,
  L_HIP: 23, R_HIP: 24, L_KNEE: 25, R_KNEE: 26, L_ANKLE: 27, R_ANKLE: 28,
  L_HEEL: 29, R_HEEL: 30, L_FOOT: 31, R_FOOT: 32,
} as const

/** The whole body's lines over all 33 points: face, torso, arms, hands, legs and feet (MediaPipe's
 *  own pose connections). Every point is on at least one line. */
export const SKELETON: ReadonlyArray<readonly [number, number]> = [
  // face
  [LM.NOSE, LM.L_EYE_IN], [LM.L_EYE_IN, LM.L_EYE], [LM.L_EYE, LM.L_EYE_OUT], [LM.L_EYE_OUT, LM.L_EAR],
  [LM.NOSE, LM.R_EYE_IN], [LM.R_EYE_IN, LM.R_EYE], [LM.R_EYE, LM.R_EYE_OUT], [LM.R_EYE_OUT, LM.R_EAR],
  [LM.MOUTH_L, LM.MOUTH_R],
  // torso
  [LM.L_SHOULDER, LM.R_SHOULDER], [LM.L_HIP, LM.R_HIP],
  [LM.L_SHOULDER, LM.L_HIP], [LM.R_SHOULDER, LM.R_HIP],
  // arms and hands
  [LM.L_SHOULDER, LM.L_ELBOW], [LM.L_ELBOW, LM.L_WRIST],
  [LM.L_WRIST, LM.L_PINKY], [LM.L_WRIST, LM.L_INDEX], [LM.L_WRIST, LM.L_THUMB], [LM.L_PINKY, LM.L_INDEX],
  [LM.R_SHOULDER, LM.R_ELBOW], [LM.R_ELBOW, LM.R_WRIST],
  [LM.R_WRIST, LM.R_PINKY], [LM.R_WRIST, LM.R_INDEX], [LM.R_WRIST, LM.R_THUMB], [LM.R_PINKY, LM.R_INDEX],
  // legs and feet
  [LM.L_HIP, LM.L_KNEE], [LM.L_KNEE, LM.L_ANKLE],
  [LM.R_HIP, LM.R_KNEE], [LM.R_KNEE, LM.R_ANKLE],
  [LM.L_ANKLE, LM.L_HEEL], [LM.L_HEEL, LM.L_FOOT], [LM.L_ANKLE, LM.L_FOOT],
  [LM.R_ANKLE, LM.R_HEEL], [LM.R_HEEL, LM.R_FOOT], [LM.R_ANKLE, LM.R_FOOT],
]

interface RawPoint { x: number; y: number; z: number; visibility?: number }

const toPoints = (pose: RawPoint[] | undefined): Landmark[] | null => (pose && pose.length >= MIN_POSE_POINTS
  ? pose.map(p => ({ x: p.x, y: p.y, z: p.z, v: p.visibility ?? 0 }))
  : null)

/** The first pose of a Pose Landmarker result as a PoseFrame at time t (ms). A pose of fewer than
 *  32 points is no body (MIN_POSE_POINTS). The world points carry the picture's visibility. */
export function toPoseFrame(result: { landmarks?: RawPoint[][]; worldLandmarks?: RawPoint[][] }, t: number): PoseFrame {
  const lm = toPoints(result.landmarks?.[0])
  if (!lm) return { t, lm: null }
  const world = toPoints(result.worldLandmarks?.[0])
  if (world && world.length === lm.length) {
    world.forEach((p, i) => { p.v = lm[i]!.v })
    return { t, lm, world }
  }
  return { t, lm }
}

/** How many of the body's points are seen at visibility `minV` or better: shown as "33/33". */
export function pointsSeen(lm: Landmark[] | null | undefined, minV = 0.5): number {
  if (!Array.isArray(lm)) return 0
  let n = 0
  for (const p of lm) if (p && p.v >= minV) n++
  return n
}
