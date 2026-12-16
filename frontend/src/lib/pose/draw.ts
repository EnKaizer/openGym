// From jpodlasnisky/openGym, branch feat/camera-reps (AGPL-3.0-or-later), kept with its author's credit.
// The skeleton over the live camera: all 33 points, one line per SKELETON edge and a dot per joint, scaled into
// the box where the video frame is shown (containRect below gives it). A point
// MediaPipe is unsure of (visibility under minV) is left out with its lines, so a guess is never
// drawn as if it were seen.
import { SKELETON } from './landmarks.ts'
import type { PoseFrame } from './types.ts'

export interface Box { x: number; y: number; w: number; h: number }

const LINE = 'rgba(255, 255, 255, 0.9)'
const JOINT = 'rgba(52, 199, 89, 1)'

const WARN = 'rgba(255, 69, 58, 1)'

/** Where a srcW x srcH picture sits when shown whole (object-fit: contain) in a boxW x boxH box. */
export function containRect(srcW: number, srcH: number, boxW: number, boxH: number): Box {
  if (!(srcW > 0 && srcH > 0 && boxW > 0 && boxH > 0)) return { x: 0, y: 0, w: Math.max(0, boxW || 0), h: Math.max(0, boxH || 0) }
  const s = Math.min(boxW / srcW, boxH / srcH)
  const w = srcW * s, h = srcH * s
  return { x: (boxW - w) / 2, y: (boxH - h) / 2, w, h }
}

/** `warn` lists joints drawn in red, with their lines: the ones a form check is unhappy with. */
export function drawPose(ctx: CanvasRenderingContext2D, f: PoseFrame, box: Box, minV = 0.5, warn: ReadonlySet<number> = new Set()): void {
  const lm = f.lm
  if (!lm) return
  const seen = (i: number) => (lm[i]?.v ?? 0) >= minV
  const px = (i: number) => box.x + lm[i]!.x * box.w
  const py = (i: number) => box.y + lm[i]!.y * box.h
  const r = Math.max(2, Math.min(box.w, box.h) / 120)

  ctx.save()
  ctx.lineWidth = Math.max(2, r * 0.8)
  ctx.lineCap = 'round'
  ctx.strokeStyle = LINE
  const joints = new Set<number>()
  for (const [a, b] of SKELETON) {
    if (!seen(a) || !seen(b)) continue
    ctx.strokeStyle = warn.has(a) && warn.has(b) ? WARN : LINE
    ctx.beginPath()
    ctx.moveTo(px(a), py(a))
    ctx.lineTo(px(b), py(b))
    ctx.stroke()
    joints.add(a).add(b)
  }
  for (const i of joints) {
    ctx.fillStyle = warn.has(i) ? WARN : JOINT
    ctx.beginPath()
    ctx.arc(px(i), py(i), r, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}
