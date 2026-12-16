import { describe, expect, it } from 'vitest'
import { canCountWithCamera, isCameraSquat } from './eligible.ts'
import { pickSetToLog, withCameraLine } from './log-set.ts'

describe('which exercises the camera counts', () => {
  it('takes listed catalogue squats and leaves other catalogue ids out', () => {
    expect(isCameraSquat('0043')).toBe(true)
    expect(isCameraSquat('3948')).toBe(true)
    expect(isCameraSquat('0025', 'barbell bench press')).toBe(false)
  })
  it('takes a custom squat by name, not its one-legged or jumping cousins', () => {
    expect(isCameraSquat('c123', 'Goblet squat')).toBe(true)
    expect(isCameraSquat('c124', 'Agachamento livre')).toBe(true)
    expect(isCameraSquat('c125', 'Bulgarian split squat')).toBe(false)
    expect(isCameraSquat('c126', 'Jump squat')).toBe(false)
    expect(isCameraSquat('c127', 'Leg press')).toBe(false)
  })
  it('only for plain reps, never per side or timed', () => {
    expect(canCountWithCamera({ id: '0043', target: {} })).toBe(true)
    expect(canCountWithCamera({ id: '0043', target: { mode: 'time' } })).toBe(false)
    expect(canCountWithCamera(null)).toBe(false)
  })
})

describe('logging a camera set', () => {
  it('picks the first working set not done, skipping warm-ups', () => {
    expect(pickSetToLog([{ warmup: true }, { done: true }, { done: false }, {}])).toBe(2)
    expect(pickSetToLog([{ warmup: true }, { done: true }])).toBe(-1)
    expect(pickSetToLog([])).toBe(-1)
  })
  it('puts the camera line in front of a note already there, within the note length', () => {
    expect(withCameraLine(undefined, 'Camera: 90/100.')).toBe('Camera: 90/100.')
    expect(withCameraLine('felt easy', 'Camera: 90/100.')).toBe('Camera: 90/100. · felt easy')
    expect(withCameraLine('x'.repeat(200), 'Camera: 90/100.')).toHaveLength(140)
  })
})
