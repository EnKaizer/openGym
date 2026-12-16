import { describe, expect, it } from 'vitest'
import { aboveLine, angle3, guessView, leanOf, makeBody } from './body.ts'
import { PATTERNS, type PatternId } from './patterns.ts'
import { createMovementSession, grade, mainTip, summarizeMoves, type MoveEvent, type MoveResult } from './session.ts'
import { figure, line, ramp, STAND, type FigureOpts, type Segs } from './test-bodies.ts'
import type { Landmark } from '../pose/types.ts'

const DT = 33
function play(id: PatternId, bodies: (Landmark[] | null)[], view: 'auto' | 'side' | 'front' = 'auto') {
  const s = createMovementSession(PATTERNS[id], { view })
  const events: MoveEvent[] = []
  let t = 0
  for (const b of bodies) { events.push(...s.push(b, t).events); t += DT }
  events.push(...s.finish(t))
  const reps = events.flatMap(e => (e.type === 'rep' ? [e.result] : []))
  return { s, events, reps }
}
const hold = (b: Landmark[], ms: number) => Array.from({ length: Math.round(ms / DT) }, () => b)
const worstIds = (rs: MoveResult[]) => rs.map(r => r.worst?.id ?? null)
/** Upper arm and forearm directions for an elbow angle E, the forearm `fwd` degrees ahead of straight down. */
const arm = (E: number, base = 0): Partial<Segs> => ({ upperArm: base - (180 - E) / 2, forearm: base + (180 - E) / 2 })

describe('body geometry', () => {
  it('measures angles in 2D or 3D, leans and heights over a line', () => {
    expect(angle3({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 1, y: 1, z: 0 })).toBeCloseTo(90)
    expect(angle3({ x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 })).toBeCloseTo(90)
    expect(leanOf({ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 })).toBeCloseTo(45)
    expect(aboveLine({ x: 0.5, y: -0.1, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 })).toBeCloseTo(0.1)
    expect(aboveLine({ x: 0.5, y: -0.1, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 0, y: 0, z: 0 })).toBeCloseTo(0.1)
  })
  it('tells a side view from a front view', () => {
    expect(guessView(figure({ view: 'side' }))).toBe('side')
    expect(guessView(figure({ view: 'front' }))).toBe('front')
  })
  it('reads joint angles off the world points when it has them', () => {
    const lm = figure({ L: { forearm: 90 } })
    const world = figure({ L: { forearm: 0 } })
    const pic = makeBody(lm, { view: 'side' })!, w3 = makeBody(lm, { view: 'side', world })!
    expect(pic.angle('shoulder', 'elbow', 'wrist', 'L')).toBeCloseTo(90)
    expect(w3.angle('shoulder', 'elbow', 'wrist', 'L')).toBeCloseTo(180)
    expect(w3.has3d).toBe(true)
  })
  it('is no body under 32 points', () => {
    expect(makeBody(figure().slice(0, 20), { view: 'side' })).toBeNull()
  })
})

describe('grading', () => {
  it('grades a straight line between ok and bad, either way round', () => {
    expect(grade(90, 90, 120)).toBe(1)
    expect(grade(105, 90, 120)).toBeCloseTo(0.5)
    expect(grade(130, 90, 120)).toBe(0)
    expect(grade(0.5, 1, 0)).toBeCloseTo(0.5)
  })
})

// Push-up from the side: the body level, facing +x; `sag` drops the hips by that many degrees.
const pushUp = (E: number, sag = 0) => figure({ hip: { x: 0.5, y: 0.6 }, L: { torso: 90 + sag, neck: 90 + sag, thigh: -90 - sag, shin: -90 - sag, foot: 0, ...arm(E) } })

describe('push-up', () => {
  const set = (bottoms: number[], sag = 0) => [...hold(pushUp(165), 1800), ...bottoms.flatMap(E => ramp(165, E).map(e => pushUp(e, sag)))]
  it('counts full reps and scores them clean', () => {
    const { reps } = play('pushUp', set([85, 85, 85]))
    expect(reps).toHaveLength(3)
    for (const r of reps) expect(r.score).toBeGreaterThanOrEqual(90)
  })
  it('a shallow rep is told to go lower', () => {
    const { reps } = play('pushUp', set([110]))
    expect(reps).toHaveLength(1)
    expect(reps[0]!.worst?.id).toBe('depth')
  })
  it('sagging hips are the fault, and drawn red', () => {
    const s = createMovementSession(PATTERNS.pushUp)
    let t = 0, red = false
    const reps: MoveResult[] = []
    for (const b of set([85], 22)) {
      const out = s.push(b, t); t += DT
      if (out.warn.size) red = true
      for (const e of out.events) if (e.type === 'rep') reps.push(e.result)
    }
    reps.push(...s.finish(t).flatMap(e => (e.type === 'rep' ? [e.result] : [])))
    expect(reps[0]!.worst?.id).toBe('sag')
    expect(red).toBe(true)
  })
  it('a wobble at the top is no rep', () => {
    expect(play('pushUp', set([150, 150])).reps).toHaveLength(0)
  })
})

// Curl from the side, standing: the forearm comes up, the upper arm should stay down.
const curl = (E: number, drift = 0, lean = 0) => figure({ L: { torso: 180 - lean, neck: 180 - lean, upperArm: drift, forearm: drift + (180 - E) } })

describe('curl', () => {
  it('counts and passes strict curls', () => {
    const bodies = [...hold(curl(170), 1800), ...[0, 1, 2].flatMap(() => ramp(170, 50, 700, 1200).map(e => curl(e)))]
    const { reps } = play('curl', bodies)
    expect(reps).toHaveLength(3)
    expect(worstIds(reps)).toEqual([null, null, null])
  })
  it('elbows swinging forward is the fault', () => {
    const bodies = [...hold(curl(170), 1800), ...ramp(0, 1, 700, 900).map(k => curl(170 - 120 * k, 45 * k))]
    const { reps } = play('curl', bodies)
    expect(reps[0]!.worst?.id).toBe('drift')
  })
  it('a dropped weight is told to slow down', () => {
    const bodies = [...hold(curl(170), 1800), ...ramp(170, 50, 900, 100).map(e => curl(e))]
    const { reps } = play('curl', bodies)
    expect(reps[0]!.checks.find(c => c.id === 'tempo')!.ok).toBe(false)
  })
})

// Lateral raise from the front: both arms straight, raised out to the side.
const raise = (deg: number, degR = deg) => figure({ view: 'front', L: { upperArm: deg, forearm: deg }, R: { upperArm: degR, forearm: degR } })

describe('lateral raise', () => {
  const set = (tops: [number, number][]) => [...hold(raise(10), 1800), ...tops.flatMap(([l, r]) => ramp(0, 1).map(k => raise(10 + (l - 10) * k, 10 + (r - 10) * k)))]
  it('raises to shoulder height pass', () => {
    const { reps } = play('lateralRaise', set([[88, 88], [88, 88]]))
    expect(reps).toHaveLength(2)
    expect(reps.every(r => r.score >= 90)).toBe(true)
  })
  it('a low raise is told to go higher, uneven arms are seen', () => {
    const { reps } = play('lateralRaise', set([[62, 62], [90, 60]]))
    expect(reps[0]!.worst?.id).toBe('height')
    expect(reps[1]!.checks.find(c => c.id === 'even')!.ok).toBe(false)
  })
})

// Pull-up from the front: hanging (arms up), pulling until the elbows close.
const pull = (E: number) => figure({ view: 'front', L: { upperArm: 180 - (180 - E) * 0.8, forearm: 180 + (180 - E) * 0.2 } })

describe('pull-up', () => {
  it('chin over the bar is a clean rep; half a pull-up is told to pull higher', () => {
    const good = play('pullUp', [...hold(pull(172), 1800), ...ramp(172, 40, 800, 1000).map(pull)])
    expect(good.reps).toHaveLength(1)
    expect(good.reps[0]!.checks.find(c => c.id === 'height')!.ok).toBe(true)
    const half = play('pullUp', [...hold(pull(172), 1800), ...ramp(172, 100, 800, 1000).map(pull)])
    expect(half.reps).toHaveLength(1)
    expect(half.reps[0]!.worst?.id).toBe('height')
  })
})

// Lunge from the side: alternating legs, each knee bends in turn.
const lunge = (front: 'L' | 'R', k: number) => {
  const bent = { thigh: 80 * k, shin: -10 * k }, back = { thigh: -30 * k, shin: -110 * k }
  return figure({ L: front === 'L' ? bent : back, R: front === 'L' ? back : bent, farVis: 0.9 })
}

describe('lunge', () => {
  it('counts each leg and says which one worked', () => {
    const bodies = [...hold(lunge('L', 0), 1800), ...ramp(0, 1).map(k => lunge('L', k)), ...ramp(0, 1).map(k => lunge('R', k))]
    const { reps } = play('lunge', bodies, 'side')
    expect(reps).toHaveLength(2)
    expect(reps.map(r => r.side)).toEqual(['L', 'R'])
    expect(summarizeMoves(reps).sides).toEqual({ L: 1, R: 1 })
  })
})

// Deadlift from the side, starting at the floor: the first pull counts.
const dl = (h: number) => figure({ L: { torso: 180 - (180 - h) * 0.8, neck: 180 - (180 - h) * 0.8, thigh: (180 - h) * 0.3, upperArm: -(180 - h) * 0.05 } })

describe('deadlift', () => {
  it('a set started on the floor counts every pull, and the lockout is read at the top', () => {
    const bodies = [...hold(dl(95), 1800), ...ramp(95, 175, 800, 1200).map(dl), ...ramp(95, 175, 800, 1200).map(dl)]
    const { reps } = play('deadlift', bodies)
    expect(reps).toHaveLength(2)
    expect(reps[0]!.checks.find(c => c.id === 'lockout')!.ok).toBe(true)
  })
  it('a pull that never finishes tall is told to lock out', () => {
    const bodies = [...hold(dl(95), 1800), ...line(95, 152, 800).map(dl), ...hold(dl(152), 500), ...line(152, 95, 1200).map(dl)]
    const { reps } = play('deadlift', bodies)
    expect(reps).toHaveLength(1)
    expect(reps[0]!.worst?.id).toBe('lockout')
  })
})

// Plank from the side: held in a line, then the hips drop.
const plank = (sag: number) => figure({ hip: { x: 0.5, y: 0.6 }, L: { torso: 90 + sag, neck: 90 + sag, thigh: -90 - sag, shin: -90 - sag, foot: 0, upperArm: 0, forearm: 90 } })

describe('plank', () => {
  it('times the hold and scores it; sagging hips are said while holding', () => {
    const { reps, events } = play('plank', [...hold(STANDING, 1800), ...hold(plank(0), 4000), ...hold(plank(22), 4000), ...hold(STANDING, 1500)])
    expect(reps).toHaveLength(1)
    expect(reps[0]!.secs).toBeGreaterThanOrEqual(8)
    expect(reps[0]!.score).toBeLessThan(90)
    expect(events.some(e => e.type === 'tip' && e.check.id === 'sag')).toBe(true)
  })
  it('a hold still going when the set ends is kept', () => {
    const { reps } = play('plank', [...hold(STANDING, 1800), ...hold(plank(0), 3000)])
    expect(reps).toHaveLength(1)
    expect(reps[0]!.score).toBeGreaterThanOrEqual(90)
    expect(mainTip(reps)).toBeNull()
  })
})
const STANDING = figure()

// Jumping jacks from the front.
const jack = (k: number) => figure({ view: 'front', L: { upperArm: 20 + 140 * k, forearm: 20 + 140 * k, thigh: 14 * k, shin: 14 * k } })

describe('jumping jacks', () => {
  it('counts quick reps', () => {
    const { reps } = play('jumpingJack', [...hold(jack(0), 1800), ...[0, 1, 2, 3].flatMap(() => ramp(0, 1, 300, 300, DT, 100).map(jack))])
    expect(reps).toHaveLength(4)
  })
})

describe('every pattern', () => {
  it('has checks with a tip and a label, weights and a view to film from', () => {
    for (const p of Object.values(PATTERNS)) {
      expect(p.views.length).toBeGreaterThan(0)
      expect(p.checks.length).toBeGreaterThan(0)
      for (const c of p.checks) { expect(c.tip).toMatch(/\.$/); expect(c.label.length).toBeGreaterThan(0); expect(c.weight).toBeGreaterThan(0) }
      if (p.kind === 'hold') expect(p.inPose).toBeTypeOf('function')
    }
  })
  it('never counts a body standing still', () => {
    for (const p of Object.values(PATTERNS)) {
      const s = createMovementSession(p, { view: p.views[0] })
      let t = 0
      for (const b of hold(figure({ view: p.views[0] }), 4000)) { s.push(b, t); t += DT }
      expect(s.finish(t).filter(e => e.type === 'rep'), p.id).toHaveLength(0)
      expect(s.count, p.id).toBe(0)
    }
  })
})
