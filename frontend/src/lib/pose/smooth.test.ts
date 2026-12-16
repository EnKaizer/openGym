import { describe, expect, it } from 'vitest'
import { createPoseSmoother, oneEuro } from './smooth.ts'
import type { Landmark } from './types.ts'

const body = (x: number): Landmark[] => Array.from({ length: 33 }, () => ({ x, y: 0.5, z: 0, v: 0.9 }))

describe('pose smoothing', () => {
  it('steadies a shaking still point', () => {
    const f = oneEuro()
    const out: number[] = []
    for (let i = 0; i < 60; i++) out.push(f(0.5 + (i % 2 ? 0.01 : -0.01), i * 33))
    const tail = out.slice(30)
    expect(Math.max(...tail) - Math.min(...tail)).toBeLessThan(0.01)
  })
  it('follows a fast move without lagging far behind', () => {
    const f = oneEuro()
    let last = 0
    for (let i = 0; i <= 15; i++) last = f(i / 15, i * 33)
    expect(last).toBeGreaterThan(0.85)
  })
  it('keeps visibility, the world points and starts over after a gap', () => {
    const s = createPoseSmoother()
    s({ t: 0, lm: body(0.2), world: body(0.1) })
    const next = s({ t: 33, lm: body(0.3), world: body(0.1) })
    expect(next.lm![0]!.v).toBe(0.9)
    expect(next.world).toHaveLength(33)
    expect(s({ t: 5000, lm: body(0.9) }).lm![0]!.x).toBe(0.9)
    expect(s({ t: 5033, lm: null }).lm).toBeNull()
  })
})
