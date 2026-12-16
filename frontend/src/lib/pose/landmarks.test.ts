// From jpodlasnisky/openGym, branch feat/camera-reps (AGPL-3.0-or-later), kept with its author's credit.
import { describe, expect, it } from 'vitest'
import { SKELETON, toPoseFrame } from './landmarks.ts'

describe('pose landmarks', () => {
  it('SKELETON only joins the 33 MediaPipe points', () => { for (const [a, b] of SKELETON) { expect(a).toBeGreaterThanOrEqual(0); expect(b).toBeLessThan(33) } })
  it('toPoseFrame keeps the first pose and maps visibility to v', () => { const f = toPoseFrame({ landmarks: [Array(33).fill({ x: .5, y: .5, z: 0, visibility: .9 })] }, 100); expect(f.lm).toHaveLength(33); expect(f.lm![0]!.v).toBe(.9); expect(f.t).toBe(100) })
  it('toPoseFrame with no pose is lm null', () => { expect(toPoseFrame({ landmarks: [] }, 5).lm).toBeNull() })
  it('toPoseFrame without a visibility reads it as 0', () => { expect(toPoseFrame({ landmarks: [[{ x: 0, y: 0, z: 0 }]] }, 1).lm![0]!.v).toBe(0) })
})
