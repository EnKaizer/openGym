// Where a set counted by the camera goes, and the note it carries. Pure. pickSetToLog is ported
// from iamtechnoana/openGym, branch kisisel, lib/squat/log-reps.js (AGPL-3.0-or-later).
import { isWarmupRow } from '../workout-model.ts'
import { SET_NOTE_MAX } from '../set-notes.js'

/** The first working set not done yet; -1 when every working set is done (the caller adds one,
 *  so a count is never dropped). */
export function pickSetToLog(sets: readonly unknown[] = []): number {
  return sets.findIndex(s => !isWarmupRow(s) && !(s as { done?: boolean } | null)?.done)
}

/** The set's note with the camera's line in front ("Camera: 82/100. Keep your chest up."), the
 *  note that was there kept after it, all within the set note's length. */
export function withCameraLine(existing: unknown, line: string): string {
  const old = typeof existing === 'string' ? existing.trim() : ''
  return (old ? `${line} · ${old}` : line).slice(0, SET_NOTE_MAX)
}
