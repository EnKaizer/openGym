// Replays pose tracks (extract_pose.py) through the app's own camera engine and reports, per
// exercise, view and form label, how the counts and every check came out (README.md beside this
// file). Nothing here judges anything itself: the numbers come from lib/movement and lib/squat,
// exactly as the phone would compute them.
//
//   node scripts/calibration/replay.ts TRACKS_DIR [--out report.md] [--json results.json]
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createCameraSession } from '../../src/lib/movement/camera.ts'
import { makeBody, type View } from '../../src/lib/movement/body.ts'
import { PATTERNS } from '../../src/lib/movement/patterns.ts'
import { createPoseSmoother } from '../../src/lib/pose/smooth.ts'
import { FORM_DEFAULTS } from '../../src/lib/squat/form.ts'
import type { CameraKind } from '../../src/lib/movement/classify.ts'
import type { Landmark } from '../../src/lib/pose/types.ts'
import { labelOf, type Label } from './labels.ts'

interface Track { src: string; w: number; h: number; fps: number; frames: [number, number[] | null, number[] | null][] }
export interface VideoResult {
  src: string; label: Label; kind: CameraKind; view: View | 'auto'; seen: number; frames: number
  reps: number; scores: number[]; checks: Record<string, number[]>; signal: { p5: number; p95: number } | null
}

const toLm = (a: number[] | null): Landmark[] | null => {
  if (!a) return null
  const out: Landmark[] = []
  for (let i = 0; i + 3 < a.length; i += 4) out.push({ x: a[i]!, y: a[i + 1]!, z: a[i + 2]!, v: a[i + 3]! })
  return out
}

const pct = (xs: number[], q: number) => {
  if (!xs.length) return NaN
  const s = [...xs].sort((a, b) => a - b)
  const i = (s.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i)
  return s[lo]! + (s[hi]! - s[lo]!) * (i - lo)
}

export function replay(t: Track, label: Label): VideoResult {
  const view = label.view === 'front' || label.view === 'side' ? label.view : 'auto'
  const s = createCameraSession(label.kind, { view, oneSide: label.oneSide })
  const aspect = t.w && t.h ? t.w / t.h : 1
  const sig: number[] = []
  // The same smoothing the camera screen puts between MediaPipe and the engine.
  const smooth = createPoseSmoother()
  let seen = 0, last = 0
  for (const [ms, a, w] of t.frames) {
    const f = smooth({ t: ms, lm: toLm(a), world: toLm(w) })
    const lm = f.lm, world = f.world ?? null
    if (lm) seen++
    s.push(lm, ms, aspect, world)
    last = ms
    if (label.kind !== 'squat' && lm) {
      const p = PATTERNS[label.kind]
      const b = makeBody(lm, { view: view === 'auto' ? p.views[0]! : view, aspect, world })
      // On a one-side or alternating pattern, the side further into the movement, as the engine reads it.
      const further = (xs: (number | null)[]) => xs.filter((x): x is number => x != null).sort((a, c) => (c - a) * Math.sign(p.peak - p.rest))[0] ?? null
      const v = b ? (p.alternating || label.oneSide ? further([p.signal(b, 'L'), p.signal(b, 'R')]) : p.signal(b)) : null
      if (v != null && Number.isFinite(v)) sig.push(v)
    }
  }
  s.finish(last + 1000)
  const checks: Record<string, number[]> = {}
  for (const r of s.results) for (const c of r.checks) (checks[c.id] ??= []).push(c.value)
  return {
    src: t.src, label, kind: label.kind, view, seen, frames: t.frames.length,
    reps: s.results.length, scores: s.results.map(r => r.score), checks,
    signal: sig.length ? { p5: pct(sig, 0.05), p95: pct(sig, 0.95) } : null,
  }
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap(f => {
    const p = join(dir, f)
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.json.gz') ? [p] : []
  })
}

/** How well a number tells good form from bad: the chance a random good rep scores better than a
 *  random bad one (0.5 = no better than a coin, 1 = perfect). Direction from the check. */
function auc(good: number[], bad: number[], higherIsBetter: boolean): number {
  if (!good.length || !bad.length) return NaN
  let wins = 0
  for (const g of good) for (const b of bad) wins += g === b ? 0.5 : (g > b) === higherIsBetter ? 1 : 0
  return wins / (good.length * bad.length)
}

const f1 = (x: number) => (!Number.isFinite(x) ? '-' : Number.isInteger(x) || Math.abs(x) >= 3 ? x.toFixed(0) : x.toFixed(2))

export function report(results: VideoResult[]): string {
  const out: string[] = ['# Camera calibration report', '', `${results.length} videos.`, '']
  const groups = new Map<string, VideoResult[]>()
  for (const r of results) {
    const k = `${r.kind}|${r.label.view}`
    groups.set(k, [...(groups.get(k) ?? []), r])
  }
  for (const [k, rs] of [...groups].sort()) {
    const [kind, view] = k.split('|') as [CameraKind, string]
    const good = rs.filter(r => r.label.quality === 'good'), bad = rs.filter(r => r.label.quality === 'bad')
    const sc = (xs: VideoResult[]) => xs.flatMap(r => r.scores)
    out.push(`## ${kind}, ${view} view`, '')
    out.push(`Videos: ${good.length} good, ${bad.length} bad. Reps counted (median per video): good ${f1(pct(good.map(r => r.reps), 0.5))}, bad ${f1(pct(bad.map(r => r.reps), 0.5))}. Videos with no rep: ${rs.filter(r => !r.reps).length}.`, '')
    out.push(`Score: good median ${f1(pct(sc(good), 0.5))}, bad median ${f1(pct(sc(bad), 0.5))}, AUC ${f1(auc(sc(good), sc(bad), true))}.`, '')
    const sigs = rs.map(r => r.signal).filter((x): x is { p5: number; p95: number } => !!x)
    if (sigs.length && kind !== 'squat') {
      const p = PATTERNS[kind as Exclude<CameraKind, 'squat'>]
      out.push(`Signal (pattern rest ${p.rest}, peak ${p.peak}${p.relative ? ', relative' : ''}): per-video 5th pct median ${f1(pct(sigs.map(s => s.p5), 0.5))}, 95th pct median ${f1(pct(sigs.map(s => s.p95), 0.5))}.`, '')
    }
    const F = FORM_DEFAULTS
    const squatDefs = [
      { id: 'depth', ok: F.depthOk, bad: F.depthBad }, { id: 'knees', ok: F.kneesOk, bad: F.kneesBad },
      { id: 'torso', ok: F.leanOk, bad: F.leanBad }, { id: 'heels', ok: F.heelOk, bad: F.heelBad },
      { id: 'lockout', ok: F.lockOk, bad: F.lockBad },
    ]
    const defs = kind === 'squat' ? squatDefs : PATTERNS[kind as Exclude<CameraKind, 'squat'>].checks
    const ids = [...new Set(rs.flatMap(r => Object.keys(r.checks)))]
    out.push('| check | ok / bad now | good p25 / p50 / p75 | bad p25 / p50 / p75 | AUC |', '|---|---|---|---|---|')
    for (const id of ids) {
      const d = defs?.find(c => c.id === id)
      const gv = good.flatMap(r => r.checks[id] ?? []), bv = bad.flatMap(r => r.checks[id] ?? [])
      const hib = d ? d.ok > d.bad : true
      out.push(`| ${id} | ${d ? `${d.ok} / ${d.bad}` : '-'} | ${[0.25, 0.5, 0.75].map(q => f1(pct(gv, q))).join(' / ')} | ${[0.25, 0.5, 0.75].map(q => f1(pct(bv, q))).join(' / ')} | ${f1(auc(gv, bv, hib))} |`)
    }
    out.push('')
  }
  return out.join('\n')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [dir, ...rest] = process.argv.slice(2)
  if (!dir) { console.error('usage: replay.ts TRACKS_DIR [--out report.md] [--json results.json]'); process.exit(1) }
  const opt = (n: string) => { const i = rest.indexOf(n); return i >= 0 ? rest[i + 1] : undefined }
  const results: VideoResult[] = []
  let skipped = 0
  for (const file of walk(dir)) {
    const t = JSON.parse(gunzipSync(readFileSync(file)).toString('utf8')) as Track
    const label = labelOf(t.src ?? relative(dir, file))
    if (!label) { skipped++; continue }
    results.push(replay(t, label))
  }
  const md = report(results) + `\n${skipped} tracks skipped (exercise the camera does not judge, or a name not understood).\n`
  if (opt('--json')) writeFileSync(opt('--json')!, JSON.stringify(results))
  if (opt('--out')) writeFileSync(opt('--out')!, md)
  else console.log(md)
}
