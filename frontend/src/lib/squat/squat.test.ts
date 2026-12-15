import { describe, expect, it } from 'vitest'
import { angleAt, frameMetrics, frontKneeSignal, guessView, leanFromVertical } from './geometry.ts'
import { createRepCounter, type Rep } from './rep-counter.ts'
import { depthOf, grade, scoreRep, summarize } from './form.ts'
import { createSquatSession, type SessionEvent } from './session.ts'
import { frontPose, repThighs, sidePose } from './test-poses.ts'
import type { Landmark } from '../pose/types.ts'

const DT = 33
/** Feeds bodies at DT ms a frame from t0; returns every event and the time after the last frame. */
function play(s: ReturnType<typeof createSquatSession>, bodies: (Landmark[] | null)[], t0 = 0) {
  const events: SessionEvent[] = []
  let t = t0
  for (const b of bodies) { events.push(...s.push(b, t).events); t += DT }
  return { events, t }
}
const stand = (pose: (thigh: number) => Landmark[], ms = 2500) => Array.from({ length: Math.ceil(ms / DT) }, () => pose(0))
const reps = (events: SessionEvent[]) => events.flatMap(e => (e.type === 'rep' ? [e.result] : []))

describe('squat geometry', () => {
  it('measures the angle at the middle point', () => {
    expect(angleAt({ x: 0, y: 0, v: 1 }, { x: 0, y: 1, v: 1 }, { x: 1, y: 1, v: 1 })).toBeCloseTo(90)
    expect(angleAt({ x: 0, y: 0, v: 1 }, { x: 0, y: 0, v: 1 }, { x: 1, y: 1, v: 1 })).toBeNull()
  })
  it('measures a lean from vertical either way', () => {
    expect(leanFromVertical({ x: 1, y: 0, v: 1 }, { x: 0, y: 1, v: 1 })).toBeCloseTo(45)
    expect(leanFromVertical({ x: -1, y: 0, v: 1 }, { x: 0, y: 1, v: 1 })).toBeCloseTo(45)
  })
  it('tells a side view from a front view', () => {
    expect(guessView(sidePose({ thigh: 0 }))).toBe('side')
    expect(guessView(frontPose({ thigh: 0 }))).toBe('front')
    expect(guessView(null)).toBeNull()
  })
  it('reads standing as about 180 and thighs level as 90 from the front', () => {
    expect(frontKneeSignal(0.5, 0.7, 0.9)).toBeCloseTo(180)
    expect(frontKneeSignal(0.7, 0.7, 0.9)).toBeCloseTo(90)
    expect(frontKneeSignal(0.5, 0.9, 0.9)).toBeNull()
  })
  it('side view: knee angle shrinks with depth, the torso lean is read', () => {
    const up = frameMetrics(sidePose({ thigh: 0 }), 'side')!
    const down = frameMetrics(sidePose({ thigh: 90, lean: 40 }), 'side')!
    expect(up.knee).toBeGreaterThan(170)
    expect(down.knee).toBeLessThan(70)
    expect(down.torsoLean).toBeCloseTo(40)
    expect(down.side).toBe('left')
  })
  it('front view: the knee spread shrinks when the knees cave in', () => {
    expect(frameMetrics(frontPose({ thigh: 80 }), 'front')!.kneeRatio).toBeCloseTo(1)
    expect(frameMetrics(frontPose({ thigh: 80, kneesIn: 0.4 }), 'front')!.kneeRatio).toBeCloseTo(0.6)
  })
  it('gives nothing for a body it cannot see', () => {
    const lm = sidePose({ thigh: 0 }).map(p => ({ ...p, v: 0.2 }))
    expect(frameMetrics(lm, 'side')).toBeNull()
    expect(frameMetrics(lm, 'front')).toBeNull()
    expect(frameMetrics([], 'side')).toBeNull()
  })
})

describe('squat rep counter', () => {
  const sideFrame = (thigh: number) => frameMetrics(sidePose({ thigh }), 'side')
  const feed = (c: ReturnType<typeof createRepCounter>, thighs: number[], t0 = 0) => {
    const out = []
    let t = t0
    for (const th of thighs) { out.push(...c.push(sideFrame(th), t)); t += DT }
    return { out, t }
  }
  it('gets ready after two seconds standing, then counts each rep once', () => {
    const c = createRepCounter()
    const a = feed(c, Array(70).fill(0))
    expect(a.out.map(e => e.type)).toEqual(['ready'])
    const b = feed(c, [...repThighs(95), ...repThighs(95)], a.t)
    expect(b.out.filter(e => e.type === 'rep')).toHaveLength(2)
    expect(c.count).toBe(2)
  })
  it('ignores a quick dip and a shallow bend', () => {
    const c = createRepCounter()
    const a = feed(c, Array(70).fill(0))
    feed(c, [...repThighs(95, 150, 150), ...repThighs(30)], a.t)
    expect(c.count).toBe(0)
  })
  it('says lost when the body leaves, found when it is back', () => {
    const c = createRepCounter()
    const a = feed(c, Array(70).fill(0))
    const gone = []
    let t = a.t
    for (let i = 0; i < 40; i++) { gone.push(...c.push(null, t)); t += DT }
    expect(gone.map(e => e.type)).toEqual(['lost'])
    expect(c.push(sideFrame(0), t).map(e => e.type)).toEqual(['found'])
  })
})

describe('squat form score', () => {
  const base = (over: Partial<Rep> = {}, bottom = {}): Rep => ({
    n: 1, minKnee: 60, topKnee: 178, heelRise: 0, legRef: 0.4, minKneeRatio: null, startT: 0, endT: 1400,
    bottom: { view: 'side', side: 'left', knee: 60, torsoLean: 30, hipY: 0.72, kneeY: 0.72, heelY: 0.91, legLen: 0.4, kneeRatio: null, ...bottom },
    ...over,
  })
  it('grades in a straight line between ok and bad, either direction', () => {
    expect(grade(0.03, 0.03, 0.25)).toBe(1)
    expect(grade(0.14, 0.03, 0.25)).toBeCloseTo(0.5)
    expect(grade(0.5, 0.03, 0.25)).toBe(0)
    expect(grade(0.775, 0.9, 0.65)).toBeCloseTo(0.5)
  })
  it('a clean side rep scores 100 and has nothing to fix', () => {
    const r = scoreRep(base())
    expect(r.score).toBe(100)
    expect(r.worst).toBeNull()
    expect(r.checks.map(c => c.id)).toEqual(['depth', 'torso', 'heels', 'lockout'])
  })
  it('a shallow rep loses the depth points and is told so first', () => {
    const r = scoreRep(base({}, { hipY: 0.62 }))
    expect(depthOf(base({}, { hipY: 0.62 }))).toBeCloseTo(0.25)
    expect(r.score).toBe(Math.round(100 * 4 / 7))
    expect(r.worst).toBe('depth')
  })
  it('the side view never judges the knees, the front view never the torso', () => {
    const front = scoreRep(base({ minKneeRatio: 0.65 }, { view: 'front', side: null, torsoLean: null }))
    expect(front.checks.map(c => c.id)).toEqual(['depth', 'knees', 'heels', 'lockout'])
    expect(front.worst).toBe('knees')
    expect(front.score).toBe(Math.round(100 * 5 / 8))
  })
  it('sums up a set', () => {
    const s = summarize([scoreRep(base()), scoreRep(base({}, { hipY: 0.62 }))])
    expect(s).toMatchObject({ reps: 2, best: 100, worst: 57, faults: { depth: 1, torso: 0 } })
    expect(s.average).toBe(79)
  })
})

describe('squat session', () => {
  it('side view: counts, scores and flags a forward lean', () => {
    const s = createSquatSession()
    const a = play(s, stand(th => sidePose({ thigh: th })))
    expect(a.events).toContainEqual({ type: 'ready', view: 'side' })
    const good = repThighs(95).map(th => sidePose({ thigh: th }))
    const leaning = repThighs(95).map(th => sidePose({ thigh: th, lean: 20 + th * 0.6 }))
    const shallow = repThighs(60).map(th => sidePose({ thigh: th }))
    const out = reps(play(s, [...good, ...leaning, ...shallow], a.t).events)
    expect(out.map(r => r.n)).toEqual([1, 2, 3])
    expect(out[0]!.score).toBe(100)
    expect(out[1]!.worst).toBe('torso')
    expect(out[2]!.worst).toBe('depth')
    expect(s.summary().reps).toBe(3)
  })
  it('front view on auto: finds the view, flags knees caving in', () => {
    const s = createSquatSession({ view: 'auto' })
    const a = play(s, stand(th => frontPose({ thigh: th })))
    expect(a.events).toContainEqual({ type: 'ready', view: 'front' })
    const good = repThighs(95).map(th => frontPose({ thigh: th }))
    const caving = repThighs(95).map(th => frontPose({ thigh: th, kneesIn: th > 60 ? 0.35 : 0 }))
    const out = reps(play(s, [...good, ...caving], a.t).events)
    expect(out).toHaveLength(2)
    expect(out[0]!.score).toBe(100)
    expect(out[1]!.worst).toBe('knees')
    expect(out[1]!.score).toBeLessThan(80)
  })
  it('marks the knees in red while they cave, mid-rep', () => {
    const s = createSquatSession({ view: 'front' })
    const a = play(s, stand(th => frontPose({ thigh: th })))
    const r = play(s, repThighs(95, 700, 700).slice(0, 18).map(th => frontPose({ thigh: th, kneesIn: 0.35 })), a.t)
    const f = s.push(frontPose({ thigh: 90, kneesIn: 0.35 }), r.t)
    expect(f.phase).toBe('down')
    expect(f.warn.size).toBeGreaterThan(0)
  })
  it('keeps the view it was given', () => {
    const s = createSquatSession({ view: 'side' })
    expect(s.push(frontPose({ thigh: 0 }), 0).view).toBe('side')
  })
})
