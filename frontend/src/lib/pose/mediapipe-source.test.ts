// From jpodlasnisky/openGym, branch feat/camera-reps (AGPL-3.0-or-later), kept with its author's credit.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  const state = {
    options: [] as any[],
    failGpu: false,
    landmarker: { close: vi.fn(), detectForVideo: vi.fn((_v: unknown, _t: number) => ({ landmarks: [Array.from({ length: 33 }, () => ({ x: .5, y: .5, z: 0, visibility: 1 }))] })) },
  }
  return state
})
vi.mock('@mediapipe/tasks-vision', () => ({
  FilesetResolver: { forVisionTasks: vi.fn(async (p: string) => ({ wasmLoaderPath: p })) },
  PoseLandmarker: {
    createFromOptions: vi.fn(async (_f: unknown, o: any) => {
      h.options.push(o)
      if (h.failGpu && o.baseOptions.delegate === 'GPU') { h.failGpu = false; throw new Error('no WebGL') }
      return h.landmarker
    }),
  },
}))

import { FilesetResolver } from '@mediapipe/tasks-vision'
import { createMediaPipeSource } from './mediapipe-source.ts'

const lastOptions = () => h.options[h.options.length - 1]
const failNextCreate = () => { h.failGpu = true }
const landmarker = h.landmarker

// A <video> that hands out frames when the test says so.
const fakeVideo = () => {
  const cbs: ((now: number) => void)[] = []
  const video = {
    readyState: 4, currentTime: 0,
    requestVideoFrameCallback: (cb: (now: number) => void) => { cbs.push(cb); return cbs.length },
    cancelVideoFrameCallback: () => {},
  }
  const frame = (now: number) => { const cb = cbs.shift(); video.currentTime = now / 1000; cb?.(now) }
  return { video: video as unknown as HTMLVideoElement, frame, pending: () => cbs.length }
}

beforeEach(() => { h.options.length = 0; h.failGpu = false; vi.clearAllMocks() })

describe('MediaPipe pose source', () => {
  it('loads wasm and model from the app itself', async () => { await createMediaPipeSource({ model: 'lite', base: '/' }); expect(FilesetResolver.forVisionTasks).toHaveBeenCalledWith('/mediapipe/wasm'); expect(lastOptions().baseOptions.modelAssetPath).toBe('/mediapipe/models/pose_landmarker_lite.task') })
  it('asks for one pose in VIDEO mode on the GPU first', async () => { await createMediaPipeSource({ model: 'full' }); expect(lastOptions()).toMatchObject({ runningMode: 'VIDEO', numPoses: 1, baseOptions: { delegate: 'GPU' } }) })
  it('falls back to CPU when the GPU delegate fails', async () => { failNextCreate(); const s = await createMediaPipeSource({ model: 'lite' }); expect(s.info.delegate).toBe('CPU') })
  it('stop() closes the landmarker and stops calling back', async () => { const s = await createMediaPipeSource({ model: 'lite' }); s.stop(); expect(landmarker.close).toHaveBeenCalled() })

  it('reads each new video frame into a PoseFrame, with the time it took', async () => {
    const s = await createMediaPipeSource({ model: 'lite', base: '/' })
    const got: [number, number][] = []
    s.onFrame((f, ms) => got.push([f.lm!.length, ms]))
    const v = fakeVideo()
    await s.start(v.video)
    v.frame(100); v.frame(133)
    expect(got).toHaveLength(2)
    expect(got[0]![0]).toBe(33)
    expect(got[0]![1]).toBeGreaterThanOrEqual(0)
    expect(landmarker.detectForVideo).toHaveBeenCalledTimes(2)
  })

  it('after stop() a late frame is not read', async () => {
    const s = await createMediaPipeSource({ model: 'lite', base: '/' })
    const cb = vi.fn()
    s.onFrame(cb)
    const v = fakeVideo()
    await s.start(v.video)
    s.stop()
    v.frame(100)
    expect(cb).not.toHaveBeenCalled()
    expect(landmarker.detectForVideo).not.toHaveBeenCalled()
  })

  it('timestamps handed to MediaPipe only ever go up', async () => {
    const s = await createMediaPipeSource({ model: 'lite', base: '/' })
    const v = fakeVideo()
    await s.start(v.video)
    v.frame(100); v.frame(100); v.frame(90)
    const ts = landmarker.detectForVideo.mock.calls.map(c => c[1])
    for (let i = 1; i < ts.length; i++) expect(ts[i]!).toBeGreaterThan(ts[i - 1]!)
  })

  it('a GPU that fails on the first frame moves to the CPU and keeps reading', async () => {
    const s = await createMediaPipeSource({ model: 'lite', base: '/' })
    const got = vi.fn()
    s.onFrame(got)
    landmarker.detectForVideo.mockImplementationOnce(() => { throw new Error('WebGL context lost') })
    const v = fakeVideo()
    await s.start(v.video)
    v.frame(100)
    await new Promise(r => setTimeout(r, 0))
    expect(s.info.delegate).toBe('CPU')
    expect(lastOptions().baseOptions.delegate).toBe('CPU')
    v.frame(133)
    expect(got).toHaveBeenCalledTimes(1)
  })

  it('a reading that fails on the CPU is reported, not swallowed', async () => {
    failNextCreate()
    const onError = vi.fn()
    const s = await createMediaPipeSource({ model: 'lite', base: '/', onError })
    landmarker.detectForVideo.mockImplementationOnce(() => { throw new Error('boom') })
    const v = fakeVideo()
    await s.start(v.video)
    v.frame(100)
    expect(onError).toHaveBeenCalledTimes(1)
  })

  it('a listener that throws does not stop the loop', async () => {
    const s = await createMediaPipeSource({ model: 'lite', base: '/' })
    const ok = vi.fn()
    s.onFrame(() => { throw new Error('draw failed') })
    s.onFrame(ok)
    const v = fakeVideo()
    await s.start(v.video)
    v.frame(100); v.frame(133)
    expect(ok).toHaveBeenCalledTimes(2)
    expect(v.pending()).toBe(1)
  })
})
