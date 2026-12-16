// The points each movement needs, and which of them the camera sees now
// (docs/dev/CAMERA_MOVEMENT.md, "Fewest and most points"). Pure.
//
// MediaPipe always reads the whole body, 33 points, and all 33 are drawn: that is the most. To
// count and judge a movement only the joints its count is measured on have to be seen, on one side
// of the body (from the side, the near or the far side; from the front, either): the shoulder,
// elbow and wrist of a curl, the hip, knee and ankle of a squat. That is the fewest. Joints the
// checks use beyond those (the ankle of a push-up's body line, the ear of the neck) make the score
// fuller when seen; a check whose joints are missing is left out of the score, never passed.
//
// The key joints are not written by hand for each of the 36 patterns: they are read off the
// pattern's own count signal, by running it on a body that notes every joint asked for, so they
// can never drift from what the count really reads.
import { JOINT, MIN_VIS, SIDES, type Body, type Joint, type Side, type View } from './body.ts'
import { LM } from '../pose/landmarks.ts'
import { PATTERNS } from './patterns.ts'
import type { CameraKind } from './classify.ts'
import type { Landmark } from '../pose/types.ts'

/** A key point: a joint, or the nose (the chin-over-the-bar and head heights). */
export type KeyPoint = Joint | 'nose'

const ORDER: readonly KeyPoint[] = ['nose', 'ear', 'shoulder', 'elbow', 'wrist', 'hip', 'knee', 'ankle', 'heel', 'foot']

/** A body that answers every question with a plausible number and notes the joints asked for. */
function recorder(view: View, noted: Set<KeyPoint>): Body {
  const P = { x: 0.5, y: 0.5, z: 0 }
  const note = (...js: Joint[]) => { for (const j of js) noted.add(j) }
  return {
    view, near: 'L', has3d: true,
    seen: j => { note(j); return true },
    pt: j => { note(j); return { ...P } },
    nose: () => { noted.add('nose'); return { ...P } },
    angle: (a, m, c) => { note(a, m, c); return 120 },
    lean: (t, b) => { note(t, b); return 10 },
    above: (p, a, c) => { note(p, a, c); return 0 },
    len: (a, b) => { note(a, b); return 1 },
    dir: (a, b) => { note(a, b); return { x: 0, y: 1, z: 0 } },
  }
}

/** The joints a movement's count is measured on, from the view it is filmed from. */
export function keyPoints(kind: CameraKind, view: View): KeyPoint[] {
  if (kind === 'squat') return ['hip', 'knee', 'ankle']
  const p = PATTERNS[kind]
  const noted = new Set<KeyPoint>()
  if (p.kind === 'hold') p.inPose?.(recorder(view, noted))
  else p.signal(recorder(view, noted))
  return ORDER.filter(k => noted.has(k))
}

const indexOf = (k: KeyPoint, s: Side) => (k === 'nose' ? LM.NOSE : JOINT[s][k])

/** Which key points the camera sees in this frame, on either side of the body. */
export function keyPointsSeen(lm: Landmark[] | null | undefined, keys: readonly KeyPoint[]): { seen: KeyPoint[]; missing: KeyPoint[] } {
  const seen: KeyPoint[] = [], missing: KeyPoint[] = []
  for (const k of keys) {
    const ok = Array.isArray(lm) && SIDES.some(s => (lm[indexOf(k, s)]?.v ?? 0) >= MIN_VIS)
    ;(ok ? seen : missing).push(k)
  }
  return { seen, missing }
}

/** English names for the screen (the copy keys). */
export const KEY_NAME: Readonly<Record<KeyPoint, string>> = {
  nose: 'head', ear: 'ear', shoulder: 'shoulder', elbow: 'elbow', wrist: 'wrist',
  hip: 'hip', knee: 'knee', ankle: 'ankle', heel: 'heel', foot: 'foot',
}
