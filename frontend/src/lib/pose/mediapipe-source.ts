// From jpodlasnisky/openGym, branch feat/camera-reps (AGPL-3.0-or-later), kept with its author's credit.
// The pose source of phase 1: MediaPipe's Pose Landmarker in the page (WASM, GPU when it can).
// The WASM runtime and the models come from the app itself (scripts/mediapipe-assets.mjs), never a
// CDN, so it works offline and nothing about the camera leaves the device. If the GPU delegate
// cannot start (no WebGL in this WebView, a Safari quirk), it starts on the CPU and says so in info.
import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision'
import { toPoseFrame } from './landmarks.ts'
import type { PoseDelegate, PoseFrame, PoseModel, PoseSource } from './types.ts'

type VideoWithFrames = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: (now: number) => void) => number
  cancelVideoFrameCallback?: (id: number) => void
}

const appBase = (): string => (import.meta as ImportMeta & { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/'
const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now())

/**
 * `onError` hears a reading that failed for good (on the CPU, or the CPU retry itself failing):
 * the loop has stopped by then, and the screen should say so instead of freezing at 0 fps.
 */
export async function createMediaPipeSource(opts: { model: PoseModel; base?: string; onError?: (e: unknown) => void }): Promise<PoseSource> {
  const base = (opts.base ?? appBase()).replace(/\/*$/, '/')
  const fileset = await FilesetResolver.forVisionTasks(base + 'mediapipe/wasm')
  const options = (delegate: PoseDelegate) => ({
    baseOptions: { modelAssetPath: `${base}mediapipe/models/pose_landmarker_${opts.model}.task`, delegate },
    runningMode: 'VIDEO' as const,
    numPoses: 1,
  })

  let delegate: PoseDelegate = 'GPU'
  let landmarker: PoseLandmarker
  try {
    landmarker = await PoseLandmarker.createFromOptions(fileset, options('GPU'))
  } catch {
    delegate = 'CPU'
    landmarker = await PoseLandmarker.createFromOptions(fileset, options('CPU'))
  }

  const listeners = new Set<(f: PoseFrame, inferMs: number) => void>()
  let video: VideoWithFrames | null = null
  let running = false
  let closed = false
  let busy = false
  let handle: number | null = null
  let lastTs = -Infinity
  let lastVideoTime = -1

  const schedule = () => {
    if (!running || !video) return
    handle = video.requestVideoFrameCallback
      ? video.requestVideoFrameCallback(step)
      : requestAnimationFrame(step)
  }
  const cancel = () => {
    if (handle === null || !video) return
    if (video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(handle)
    else cancelAnimationFrame(handle)
    handle = null
  }

  // A GPU that started fine can still fail on its first frames (a lost WebGL context in a
  // WebView, a Safari quirk): start again on the CPU, once, and carry on from the next frame.
  const fallBackToCpu = async () => {
    busy = true
    try {
      try { landmarker.close() } catch { /* already broken */ }
      landmarker = await PoseLandmarker.createFromOptions(fileset, options('CPU'))
      delegate = 'CPU'
      if (closed) landmarker.close()
    } catch (e) {
      fail(e)
    } finally {
      busy = false
    }
  }
  const fail = (e: unknown) => {
    running = false
    cancel()
    opts.onError?.(e)
  }

  // One frame at a time: detectForVideo is synchronous, and `busy` keeps a re-entrant callback
  // (or one during the CPU restart) out.
  function step(): void {
    handle = null
    if (!running || !video || busy) return schedule()
    // Without requestVideoFrameCallback the loop runs per screen refresh: skip repeats of a frame.
    if (!video.requestVideoFrameCallback && video.currentTime === lastVideoTime) return schedule()
    lastVideoTime = video.currentTime
    // MediaPipe wants timestamps that only go up.
    const ts = Math.max(now(), lastTs + 1)
    lastTs = ts
    let frame: PoseFrame, inferMs: number
    try {
      const t0 = now()
      const result = landmarker.detectForVideo(video, ts)
      inferMs = now() - t0
      frame = toPoseFrame(result, ts)
    } catch (e) {
      if (delegate === 'GPU') { void fallBackToCpu().then(schedule); return }
      return fail(e)
    }
    // A listener that throws (a drawing error) must not stop the reading for the others.
    for (const cb of listeners) { try { cb(frame, inferMs) } catch { /* the next frame tries again */ } }
    schedule()
  }

  return {
    get info() { return { model: opts.model, delegate } },
    async start(v: HTMLVideoElement) {
      if (closed) throw new Error('This pose source was stopped. Make a new one.')
      cancel()
      video = v as VideoWithFrames
      running = true
      schedule()
    },
    stop() {
      running = false
      cancel()
      listeners.clear()
      if (!closed) { closed = true; try { landmarker.close() } catch { /* closed by the CPU restart */ } }
    },
    onFrame(cb) {
      listeners.add(cb)
      return () => { listeners.delete(cb) }
    },
  }
}
