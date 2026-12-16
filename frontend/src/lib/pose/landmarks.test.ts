// From jpodlasnisky/openGym, branch feat/camera-reps (AGPL-3.0-or-later), kept with its author's credit.
import { describe, expect, it } from 'vitest'
import { MIN_POSE_POINTS, POSE_POINTS, SKELETON, pointsSeen, toPoseFrame } from './landmarks.ts'

const raw = (n: number, v = 0.9) => Array.from({ length: n }, (_, i) => ({ x: i / n, y: 0.5, z: 0, visibility: v }))

describe('pose landmarks', () => {
  it('SKELETON only joins the 33 MediaPipe points', () => { for (const [a, b] of SKELETON) { expect(a).toBeGreaterThanOrEqual(0); expect(b).toBeLessThan(33) } })
  it('SKELETON covers every one of the 33 points, never fewer than 32', () => {
    const used = new Set(SKELETON.flat())
    expect(POSE_POINTS).toBe(33)
    expect(MIN_POSE_POINTS).toBeGreaterThanOrEqual(32)
    expect(used.size).toBe(POSE_POINTS)
  })
  it('toPoseFrame keeps the first pose and maps visibility to v', () => { const f = toPoseFrame({ landmarks: [Array(33).fill({ x: .5, y: .5, z: 0, visibility: .9 })] }, 100); expect(f.lm).toHaveLength(33); expect(f.lm![0]!.v).toBe(.9); expect(f.t).toBe(100) })
  it('toPoseFrame with no pose is lm null', () => { expect(toPoseFrame({ landmarks: [] }, 5).lm).toBeNull() })
  it('toPoseFrame without a visibility reads it as 0', () => { expect(toPoseFrame({ landmarks: [raw(33).map(({ visibility: _v, ...p }) => p)] }, 1).lm![0]!.v).toBe(0) })
  it('a pose with fewer than 32 points is no body', () => { expect(toPoseFrame({ landmarks: [raw(17)] }, 1).lm).toBeNull() })
  it('keeps the world points, with the picture visibility', () => {
    const f = toPoseFrame({ landmarks: [raw(33, 0.8)], worldLandmarks: [raw(33, 0)] }, 1)
    expect(f.world).toHaveLength(33)
    expect(f.world![5]!.v).toBe(0.8)
  })
  it('counts the points seen', () => {
    const f = toPoseFrame({ landmarks: [raw(33)] }, 1)
    expect(pointsSeen(f.lm)).toBe(33)
    expect(pointsSeen(null)).toBe(0)
  })
})
