#!/usr/bin/env node
// From jpodlasnisky/openGym, branch feat/camera-reps (AGPL-3.0-or-later), kept with its author's credit.
/* The squat check (views/SquatCheck.tsx) runs MediaPipe's Pose Landmarker in the page. Its WASM runtime
 * and the pose models are served by the app itself, never from a CDN, so the camera works offline
 * and no request about it leaves the device. This puts them under public/mediapipe/ (git-ignored):
 * the WASM files come from the installed @mediapipe/tasks-vision, the models are downloaded once
 * from Google's model bucket when missing.
 *
 * Usage: node scripts/mediapipe-assets.mjs           copy the WASM, fetch missing models
 *        node scripts/mediapipe-assets.mjs --check   exit code 1 when any file is missing */
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const wasmSrc = join(root, 'node_modules/@mediapipe/tasks-vision/wasm')
const out = join(root, 'public/mediapipe')
const MODELS = ['lite', 'full']
const modelFile = m => `pose_landmarker_${m}.task`
const modelUrl = m => `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_${m}/float16/latest/${modelFile(m)}`

const wasmNames = () => existsSync(wasmSrc) ? readdirSync(wasmSrc).filter(n => /\.(js|wasm)$/.test(n)) : []
const has = p => existsSync(p) && statSync(p).size > 0

if (process.argv.includes('--check')) {
  const names = wasmNames()
  const missing = [
    ...(names.length ? [] : ['@mediapipe/tasks-vision (npm install)']),
    ...names.filter(n => !has(join(out, 'wasm', n))).map(n => `wasm/${n}`),
    ...MODELS.map(modelFile).filter(n => !has(join(out, 'models', n))).map(n => `models/${n}`),
  ]
  if (missing.length) { console.error('MediaPipe assets missing in public/mediapipe:\n  ' + missing.join('\n  ')); process.exit(1) }
  console.log('MediaPipe assets: all in public/mediapipe')
  process.exit(0)
}

const names = wasmNames()
if (!names.length) { console.error('No @mediapipe/tasks-vision in node_modules. Run npm install first.'); process.exit(1) }
mkdirSync(join(out, 'wasm'), { recursive: true })
for (const n of names) copyFileSync(join(wasmSrc, n), join(out, 'wasm', n))

mkdirSync(join(out, 'models'), { recursive: true })
for (const m of MODELS) {
  const dest = join(out, 'models', modelFile(m))
  if (has(dest)) continue
  console.log(`Downloading ${modelFile(m)}`)
  const res = await fetch(modelUrl(m))
  if (!res.ok) { console.error(`Could not download ${modelUrl(m)}: HTTP ${res.status}`); process.exit(1) }
  // Write next to it and rename, so a cut download never passes for a model.
  writeFileSync(dest + '.part', Buffer.from(await res.arrayBuffer()))
  renameSync(dest + '.part', dest)
}
console.log('MediaPipe assets ready in public/mediapipe')
