// Whether a workout row can be counted with the camera, and how (views/Workout.jsx). Pure.
import { isPerSide, modeOf } from '../history.ts'
import { canCountWithCamera } from '../squat/eligible.ts'
import { cameraMatch, type CameraKind, type ExerciseInfo } from './classify.ts'
import { kindInfo } from './camera.ts'

interface Entry { id?: string | null; target?: Record<string, unknown> }

export interface CameraPlan {
  kind: CameraKind
  /** A hold is timed and logs seconds; reps log the count. */
  hold: boolean
  /** One side at a time: per-side rows, one-arm and one-leg exercises. */
  oneSide: boolean
}

/** The camera plan for a workout row, or null when the camera cannot count it: an exercise no
 *  pattern judges, or a row set up for something the camera does not log (a rep exercise set up
 *  for time, a hold set up for reps, cardio, distance). */
export function cameraPlan(entry: Entry | null | undefined, ex: ExerciseInfo | null | undefined): CameraPlan | null {
  if (!entry) return null
  const m = cameraMatch({ ...(ex || {}), id: entry.id ?? ex?.id ?? null })
  if (!m) return null
  const cfg = { ...(entry.target || {}), id: entry.id }
  if (m.kind === 'squat') return canCountWithCamera(entry, ex?.n) ? { kind: 'squat', hold: false, oneSide: false } : null
  const hold = kindInfo(m.kind).kind === 'hold'
  const mode = modeOf(cfg)
  if (hold ? mode !== 'time' : mode !== 'reps') return null
  return { kind: m.kind, hold, oneSide: m.oneSide || isPerSide(cfg) }
}
