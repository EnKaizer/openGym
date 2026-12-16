// From jpodlasnisky/openGym, branch feat/camera-reps (AGPL-3.0-or-later), kept with its author's credit.
// The camera rep counter's view of a body (docs/dev/CAMERA_SQUAT.md).
// Whatever reads the pose (MediaPipe in the page today, maybe a native plugin later) hands over
// these shapes, so the rest never knows which one is running.

/** One body point. x and y are 0..1 of the video frame, z is MediaPipe's depth, v its visibility 0..1. */
export interface Landmark { x: number; y: number; z: number; v: number }

/** The body in one video frame. t is the video clock in ms; lm is null when nobody is in the frame.
 *  `world` is the same 33 points in metres around the hips (MediaPipe's world landmarks), when the
 *  reader gives them: joint angles read off these are true 3D angles, the same whichever way the
 *  camera looks, where angles in the picture shrink as a limb points at the lens. */
export interface PoseFrame { t: number; lm: Landmark[] | null; world?: Landmark[] | null }

export type PoseModel = 'lite' | 'full'
export type PoseDelegate = 'GPU' | 'CPU'

/** Reads poses off a playing <video>. One frame at a time, never two at once. */
export interface PoseSource {
  start(video: HTMLVideoElement): Promise<void>
  stop(): void
  /** Called for each frame read, with how long the reading took. Returns the unsubscribe. */
  onFrame(cb: (f: PoseFrame, inferMs: number) => void): () => void
  readonly info: { model: PoseModel; delegate: PoseDelegate }
}
