import { describe, expect, it } from 'vitest'
import { KEY_NAME, keyPoints, keyPointsSeen } from './keypoints.ts'
import { PATTERNS } from './patterns.ts'
import { makeBody, sided } from './body.ts'
import { createMovementSession } from './session.ts'
import { figure, ramp } from './test-bodies.ts'
import { createPoseSmoother } from '../pose/smooth.ts'
import { createSquatSession } from '../squat/session.ts'
import { LM, POSE_POINTS } from '../pose/landmarks.ts'
import type { Landmark } from '../pose/types.ts'
import pt from '../../movement-locales/pt.ts'

const DT = 33
const curl = (E: number) => figure({ L: { upperArm: 0, forearm: 180 - E } })
const curlSet = () => [...Array.from({ length: 55 }, () => curl(170)), ...[0, 1, 2].flatMap(() => ramp(170, 50, 700, 1200).map(e => curl(e)))]
const reps = (bodies: (Landmark[] | null)[]) => {
  const s = createMovementSession(PATTERNS.curl, { view: 'side' })
  let t = 0
  for (const b of bodies) { s.push(b, t); t += DT }
  s.finish(t)
  return s.results.length
}
/** A copy with these points' visibility set to v. */
const hide = (lm: Landmark[], idx: number[], v = 0.1) => lm.map((p, i) => (idx.includes(i) ? { ...p, v } : p))

describe('the fewest points a movement needs', () => {
  it('is the joints its count is measured on, one side of the body', () => {
    expect(keyPoints('curl', 'side')).toEqual(['shoulder', 'elbow', 'wrist'])
    expect(keyPoints('squat', 'front')).toEqual(['hip', 'knee', 'ankle'])
    expect(keyPoints('deadlift', 'side')).toEqual(['shoulder', 'hip', 'knee'])
  })
  it('every pattern needs a few points, never more than the 33', () => {
    for (const id of Object.keys(PATTERNS) as (keyof typeof PATTERNS)[]) {
      for (const v of PATTERNS[id].views) {
        const k = keyPoints(id, v)
        expect(k.length, id).toBeGreaterThanOrEqual(2)
        expect(k.length * 2, id).toBeLessThanOrEqual(POSE_POINTS)
      }
    }
  })
  it('says which key points are not seen, on either side', () => {
    const lm = hide(curl(170), [LM.L_WRIST, LM.R_WRIST])
    expect(keyPointsSeen(lm, ['shoulder', 'elbow', 'wrist'])).toEqual({ seen: ['shoulder', 'elbow'], missing: ['wrist'] })
    expect(keyPointsSeen(hide(curl(170), [LM.L_WRIST]), ['wrist']).missing).toEqual([])
  })
  it('has Portuguese for every point name', () => {
    for (const n of Object.values(KEY_NAME)) expect(pt[n], n).toBeTruthy()
  })
})

describe('counting with points missing', () => {
  it('counts the rest of the body without the legs and the face', () => {
    const legsAndFace = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 25, 26, 27, 28, 29, 30, 31, 32]
    expect(reps(curlSet().map(b => hide(b, legsAndFace)))).toBe(3)
  })
  it('a point flickering out for a frame no longer stops the set from starting', () => {
    const smooth = createPoseSmoother()
    // Every fourth frame MediaPipe loses the wrist for a moment, as it does in a dim room.
    const bodies = curlSet().map((b, i) => smooth({ t: i * DT, lm: i % 4 === 3 ? hide(b, [LM.L_WRIST, LM.R_WRIST], 0.3) : b }).lm)
    expect(reps(bodies)).toBe(3)
  })
  it('a short gap while getting ready keeps the clock', () => {
    const bodies = curlSet().map((b, i) => (i % 6 === 5 ? null : b))
    expect(reps(bodies)).toBe(3)
  })
  it('from the side, reads the far arm when the near one is hidden', () => {
    const lm = hide(curl(90), [LM.L_WRIST], 0.1)
    const b = makeBody(lm, { view: 'side' })!
    expect(sided(b, undefined, s => b.angle('shoulder', 'elbow', 'wrist', s))).not.toBeNull()
  })
  it('a front squat goes on counting on one leg when the other is cut off', () => {
    const s = createSquatSession({ view: 'front' })
    const leg = (K: number) => {
      const lm = figure({ view: 'front', L: { thigh: (180 - K) / 2, shin: -(180 - K) / 2 } })
      return hide(lm, [LM.R_KNEE, LM.R_ANKLE, LM.R_HEEL, LM.R_FOOT])
    }
    // World points in metres, the picture's points will do as a stand-in for a test.
    const frames = [...Array.from({ length: 80 }, () => leg(178)), ...[0, 1].flatMap(() => ramp(178, 80, 800, 800).map(k => leg(k)))]
    let t = 0, count = 0
    for (const lm of frames) { count = s.push(lm, t, 1, lm).count; t += DT }
    expect(count).toBe(2)
  })
})
