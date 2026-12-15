// From jpodlasnisky/openGym, branch feat/camera-reps (AGPL-3.0-or-later), kept with its author's credit.
import { describe, expect, it } from 'vitest'
import { containRect, drawPose } from './draw.ts'
import { LM, SKELETON } from './landmarks.ts'
import type { Landmark, PoseFrame } from './types.ts'

// A 2D context that only counts what was drawn.
const fakeCtx = () => {
  const calls = { lineTo: 0, moveTo: 0, arc: 0, stroke: 0, fill: 0 }
  const ctx = {
    calls, lineWidth: 0, strokeStyle: '', fillStyle: '', lineCap: '',
    beginPath() {}, closePath() {},
    moveTo() { calls.moveTo++ }, lineTo() { calls.lineTo++ }, arc() { calls.arc++ },
    stroke() { calls.stroke++ }, fill() { calls.fill++ }, save() {}, restore() {},
  }
  return ctx as unknown as CanvasRenderingContext2D & { calls: typeof calls }
}
const box = { x: 0, y: 0, w: 640, h: 480 }
const body = (v = 1): Landmark[] => Array.from({ length: 33 }, (_, i) => ({ x: i / 33, y: i / 33, z: 0, v }))

describe('drawPose', () => {
  it('draws one line per SKELETON edge when every point is visible', () => { const c = fakeCtx(); drawPose(c, { t: 0, lm: body() }, box); expect(c.calls.lineTo).toBe(SKELETON.length) })
  it('skips edges with a point under minV', () => { const lm = body(); lm[LM.L_KNEE] = { ...lm[LM.L_KNEE]!, v: .2 }; const c = fakeCtx(); drawPose(c, { t: 0, lm }, box); expect(c.calls.lineTo).toBeLessThan(SKELETON.length) })
  it('draws nothing for lm null', () => { const c = fakeCtx(); drawPose(c, { t: 0, lm: null } as PoseFrame, box); expect(c.calls.lineTo + c.calls.arc + c.calls.moveTo).toBe(0) })
  it('places points inside the box', () => {
    const xs: number[] = []
    const c = fakeCtx(); (c as any).moveTo = (x: number) => xs.push(x); (c as any).lineTo = (x: number) => xs.push(x)
    drawPose(c, { t: 0, lm: body() }, { x: 100, y: 0, w: 200, h: 100 })
    for (const x of xs) { expect(x).toBeGreaterThanOrEqual(100); expect(x).toBeLessThanOrEqual(300) }
  })
})

describe('containRect', () => {
  it('letterboxes a 4:3 frame in a tall box', () => { expect(containRect(640, 480, 300, 400)).toEqual({ x: 0, y: 87.5, w: 300, h: 225 }) })
  it('gives the whole box for an unknown frame size', () => { expect(containRect(0, 0, 300, 400)).toEqual({ x: 0, y: 0, w: 300, h: 400 }) })
})
