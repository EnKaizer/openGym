import { describe, expect, it } from 'vitest'
import { labelOf } from './labels.ts'
import { replay, report } from './replay.ts'
import { figure, ramp } from '../../src/lib/movement/test-bodies.ts'
import type { Landmark } from '../../src/lib/pose/types.ts'

const flat = (lm: Landmark[]) => lm.flatMap(p => [p.x, p.y, p.z, p.v])

describe('calibration labels', () => {
  it('reads exercise, form and view from a dataset path', () => {
    expect(labelOf('Squat/Good/S03_squat_good_front.mp4')).toMatchObject({ kind: 'squat', quality: 'good', view: 'front', subject: '03' })
    expect(labelOf('subject_12/bicep_curl_bad_side.mp4')).toMatchObject({ kind: 'curl', quality: 'bad', view: 'side', subject: '12' })
    expect(labelOf('x/Overhead Dumbbell Triceps Extension_good_diagonal.mp4')).toMatchObject({ kind: 'tricepsOverhead', view: 'diagonal' })
    expect(labelOf('x/standing dumbbell shoulder press bad front.mp4')).toMatchObject({ kind: 'overheadPress', quality: 'bad' })
    expect(labelOf('x/bent over dumbbell row good side.mp4')).toMatchObject({ kind: 'row', view: 'side' })
    expect(labelOf('x/push-up good side.mp4')).toMatchObject({ kind: 'pushUp' })
  })
  it('leaves out what the camera does not judge', () => {
    expect(labelOf('x/dumbbell side bend good side.mp4')).toBeNull()
    expect(labelOf('x/unknown.mp4')).toBeNull()
  })
})

describe('calibration replay', () => {
  it('runs a track through the app engine and reports per check', () => {
    const curl = (E: number) => figure({ L: { forearm: 180 - E } })
    const bodies = [...Array(60).fill(170), ...[0, 1, 2].flatMap(() => ramp(170, 50, 700, 1200))].map(curl)
    const frames = bodies.map((b, i) => [i * 33, flat(b), null] as [number, number[], null])
    const label = labelOf('curl_good_side.mp4')!
    const r = replay({ src: 'curl_good_side.mp4', w: 1, h: 1, fps: 30, frames }, label)
    expect(r.reps).toBe(3)
    expect(Object.values(r.checks).every(v => v.length === 3)).toBe(true)
    expect(r.signal!.p95).toBeGreaterThan(160)
    expect(report([r])).toContain('## curl, side view')
  })
})
