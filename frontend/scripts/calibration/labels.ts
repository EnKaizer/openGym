// What a video of the calibration dataset shows, read from its file name and folders: the exercise
// (as the camera kind that judges it), the form label and the camera view. Written for the
// Mendeley "Multi-View Raw Video Dataset of Seven Fitness Exercises with Good/Bad Form Labels"
// (README.md); a name it cannot read gives null.
import type { CameraKind } from '../../src/lib/movement/classify.ts'

export interface Label { kind: CameraKind; oneSide: boolean; quality: 'good' | 'bad' | 'unknown'; view: 'front' | 'side' | 'diagonal' | 'unknown'; subject: string | null }

// Order matters: the first match wins.
const EXERCISES: [RegExp, CameraKind, boolean][] = [
  [/tricep|overhead[ _-]?ext/, 'tricepsOverhead', false],
  [/shoulder|overhead[ _-]?press|\bohp\b/, 'overheadPress', false],
  [/curl|bicep/, 'curl', false],
  [/row|(^|\/)back\//, 'row', false],
  [/push[ _-]?up|pushup/, 'pushUp', false],
  [/squat/, 'squat', false],
]

export function labelOf(path: string): Label | null {
  const s = path.toLowerCase().replace(/\\/g, '/')
  // The side bend (the dataset's "abs") is not judged by the camera.
  if (/side[ _-]?bend|(^|\/)abs\//.test(s)) return null
  const hit = EXERCISES.find(([re]) => re.test(s))
  if (!hit) return null
  const quality = /(^|[^a-z])(good|correct|proper)([^a-z]|$)/.test(s) ? 'good' : /(^|[^a-z])(bad|wrong|incorrect|improper)([^a-z]|$)/.test(s) ? 'bad' : 'unknown'
  const file = s.split('/').pop() ?? s
  const view = /diag/.test(file) ? 'diagonal' : /front/.test(file) ? 'front' : /(^|[^a-z])side([^a-z]|$)/.test(file.replace(/side[ _-]?bend/, '')) ? 'side' : 'unknown'
  const subject = /(?:^|[^a-z0-9])(?:s|sub|subject)[ _-]?(\d+)/.exec(s)?.[1] ?? null
  return { kind: hit[1], oneSide: hit[2], quality, view, subject }
}
