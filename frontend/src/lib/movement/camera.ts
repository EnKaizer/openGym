// One face for every camera set, whatever judges it: the squat's own tuned engine (lib/squat) or
// the movement engine with a pattern (session.ts). The screen (views/MovementCheck.tsx) talks to
// this only. Pure.
import { createSquatSession } from '../squat/session.ts'
import type { CheckId, RepResult } from '../squat/form.ts'
import type { Landmark } from '../pose/types.ts'
import { PATTERNS } from './patterns.ts'
import { createMovementSession, type CheckResult, type MoveEvent, type MoveFrame, type MoveResult, type ViewChoice } from './session.ts'
import type { View } from './body.ts'
import type { CameraKind } from './classify.ts'

export interface CameraSession {
  push(lm: Landmark[] | null, t: number, aspect?: number, world?: Landmark[] | null): MoveFrame
  finish(t: number): MoveEvent[]
  readonly results: readonly MoveResult[]
}

export interface KindInfo {
  kind: 'reps' | 'hold'
  views: readonly View[]
  /** English, the copy key. */
  name: string
  setup: string
}

const SQUAT_COPY: Record<CheckId, { label: string; tip: string }> = {
  depth: { label: 'Depth', tip: 'Go lower: hips down to your knees.' },
  knees: { label: 'Knees', tip: 'Push your knees out over your toes.' },
  torso: { label: 'Chest', tip: 'Keep your chest up.' },
  heels: { label: 'Heels', tip: 'Keep your heels down.' },
  lockout: { label: 'Standing tall', tip: 'Stand all the way up between reps.' },
}

export function kindInfo(kind: CameraKind): KindInfo {
  if (kind === 'squat') return { kind: 'reps', views: ['side', 'front'], name: 'Squat', setup: 'Phone at hip height, side on or facing you, whole body in the picture.' }
  const p = PATTERNS[kind]
  return { kind: p.kind, views: p.views, name: p.name, setup: p.setup }
}

/** A squat rep as a movement result: the same checks, named for the screen. */
export function fromSquat(r: RepResult): MoveResult {
  const checks: CheckResult[] = r.checks.map(c => ({ id: c.id, ...SQUAT_COPY[c.id], grade: c.grade, ok: c.ok, value: c.value, weight: c.weight }))
  const worst = r.worst ? checks.find(c => c.id === r.worst) ?? null : null
  return { n: r.n, score: r.score, checks, worst }
}

function squatSession(view: ViewChoice): CameraSession {
  const s = createSquatSession({ view })
  const results: MoveResult[] = []
  return {
    push(lm, t, aspect = 1, world = null) {
      const out = s.push(lm, t, aspect, world)
      const events: MoveEvent[] = out.events.map(e => {
        if (e.type !== 'rep') return e
        const r = fromSquat(e.result)
        results.push(r)
        return { type: 'rep', result: r }
      })
      const phase = out.phase === 'up' ? 'rest' : out.phase === 'down' ? 'out' : out.phase
      return { events, count: out.count, phase, view: out.view, guessing: out.guessing, warn: out.warn, holdMs: 0 }
    },
    finish: () => [],
    get results() { return results },
  }
}

export function createCameraSession(kind: CameraKind, { view = 'auto', oneSide = false }: { view?: ViewChoice; oneSide?: boolean } = {}): CameraSession {
  if (kind === 'squat') return squatSession(view)
  const s = createMovementSession(PATTERNS[kind], { view, oneSide })
  return { push: s.push, finish: s.finish, get results() { return s.results } }
}
