// The camera form check: the live camera, all 33 body points MediaPipe reads drawn over it, the
// reps counted (or a hold timed) and a score out of 100 for each, with the one thing to fix said
// out loud (docs/dev/CAMERA_MOVEMENT.md). The camreps module: on its own (Home, Stats), where the
// person picks an exercise, films a few reps live or picks a video already filmed, and gets a
// score with tips at the end; and from an exercise's menu in the workout (MovementCamera with
// onSave), where Finish hands the count and the score to that set.
//
// The camera and pose loop come from the pose lab of jpodlasnisky/openGym (branch
// feat/camera-reps, views/PoseLab.tsx), the squat rules from iamtechnoana/openGym (branch kisisel),
// both AGPL-3.0-or-later, kept with their authors' credit. Nothing leaves the device: the picture,
// live or from a video file, is read in the page and dropped. The camera stops whenever the page is hidden or left.
import { useEffect, useMemo, useRef, useState, type JSX } from 'react'
import { useNavigate } from 'react-router-dom'
import { t } from '../lib/i18n.js'
import { useWakeLock } from '../lib/wakelock.js'
import { speak, voiceOpts } from '../lib/speech.js'
import { useStore } from '../store/useStore.js'
import IconJs from '../components/Icon.jsx'
import { containRect, drawPose } from '../lib/pose/draw.ts'
import { POSE_POINTS, pointsSeen } from '../lib/pose/landmarks.ts'
import { MIN_VIS } from '../lib/movement/body.ts'
import { KEY_NAME, keyPoints, keyPointsSeen, type KeyPoint } from '../lib/movement/keypoints.ts'
import { createPoseSmoother } from '../lib/pose/smooth.ts'
import type { PoseModel, PoseSource } from '../lib/pose/types.ts'
import { createCameraSession, kindInfo, type CameraSession } from '../lib/movement/camera.ts'
import { mainTip, summarizeMoves, type MoveFrame, type MoveResult, type ViewChoice } from '../lib/movement/session.ts'
import { PATTERN_IDS } from '../lib/movement/patterns.ts'
import type { CameraKind } from '../lib/movement/classify.ts'
import type { Side, View } from '../lib/movement/body.ts'
import { camT } from '../lib/movement/copy.ts'
import './MovementCheck.css'

// Icon.jsx is plain JavaScript whose props TypeScript reads as all required; here only the name is given.
const Icon = IconJs as unknown as (p: { name: string }) => JSX.Element

type Status = 'starting' | 'loading' | 'live' | 'denied' | 'unavailable' | 'failed'
type Facing = 'environment' | 'user'

/** Inference slower than this on the full model, on average, drops to the lite one. */
const SLOW_MS = 70

const tipOf = (r: MoveResult, hold: boolean): string => (r.worst ? camT(r.worst.tip) : camT(hold ? 'Good form.' : 'Clean rep.'))
const sideName = (s: Side): string => camT(s === 'L' ? 'Left' : 'Right')
const viewLabel = (v: ViewChoice): string => (v === 'auto' ? t('Auto') : v === 'side' ? t('From the side') : t('From the front'))
const scoreClass = (s: number): string => (s >= 85 ? 'good' : s >= 60 ? 'fair' : 'poor')
const secs = (ms: number): string => String(Math.floor(ms / 1000))

const cameraError = (e: unknown): Status => {
  const name = (e as { name?: string } | null)?.name
  return name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unavailable'
}

/** What a finished camera set hands to the workout. */
export interface CameraSet {
  reps: number
  average: number
  tip: string | null
  /** Reps by side, for one side at a time. */
  sides: Record<Side, number> | null
  /** Seconds held, for a hold. */
  secs: number | null
}

/** The movements the standalone check offers: the squat, then every pattern. */
const KINDS: CameraKind[] = ['squat', ...PATTERN_IDS]

/** Step one, pick the exercise; step two, film it (or pick a video) and get the score. */
export default function MovementCheck() {
  const [kind, setKind] = useState<CameraKind | null>(null)
  if (!kind) return <MovementPicker onPick={setKind} />
  return <MovementCamera key={kind} kind={kind} onPickAnother={() => setKind(null)} />
}

/** Lower case without accents, for the search. */
const fold = (x: string): string => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

export function MovementPicker({ onPick }: { onPick: (k: CameraKind) => void }) {
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const list = useMemo(() => KINDS
    .map(k => ({ k, name: camT(kindInfo(k).name), side: kindInfo(k).views[0] === 'side' }))
    .sort((a, b) => a.name.localeCompare(b.name)), [])
  const shown = q.trim() ? list.filter(x => fold(x.name).includes(fold(q.trim()))) : list
  return <div className="sq sq-picker">
    <div className="hdr">
      <button className="iconbtn" data-back="/home" onClick={() => nav('/home')} aria-label={t('Back')}><Icon name="chevronLeft" /></button>
      <div style={{ flex: 1, marginInlineStart: 12 }}><h1>{camT('Camera check')}</h1>
        <div className="sub">{camT('Which exercise will you do? Film a few reps and get a score with tips.')}</div></div>
    </div>
    <input className="sq-search" type="search" value={q} onChange={e => setQ(e.target.value)}
      placeholder={camT('Search exercise')} aria-label={camT('Search exercise')} />
    <ul className="sq-pick-list">
      {shown.map(({ k, name, side }) => <li key={k}>
        <button type="button" className="sq-pick" onClick={() => onPick(k)}>
          <span className="sq-pick-name">{name}</span>
          <span className="small dim">{camT(side ? 'Best filmed from the side.' : 'Best filmed from the front.')}</span>
        </button>
      </li>)}
    </ul>
    {!shown.length && <div className="small dim">{camT('No exercise with that name.')}</div>}
    <div className="sq-note small dim">{camT('Not judged by the camera: stretches, yoga, mobility, cardio machines, jumps, throws and Olympic lifts.')}</div>
  </div>
}

/** How each check went over the set: its average grade, the weakest first. */
function checkAverages(results: readonly MoveResult[]): { label: string; tip: string; grade: number }[] {
  const by = new Map<string, { label: string; tip: string; sum: number; n: number }>()
  for (const r of results) for (const c of r.checks) {
    const x = by.get(c.id) ?? { label: c.label, tip: c.tip, sum: 0, n: 0 }
    x.sum += c.grade; x.n++
    by.set(c.id, x)
  }
  return [...by.values()].map(x => ({ label: x.label, tip: x.tip, grade: x.sum / x.n })).sort((a, b) => a.grade - b.grade)
}

interface Props {
  kind: CameraKind
  /** One arm or one leg at a time. */
  oneSide?: boolean
  /** The exercise's name in the workout, shown as the title. */
  title?: string
  /** In a workout: Save hands the set over. Without it the screen is the standalone check. */
  onSave?: (r: CameraSet) => void
  onCancel?: () => void
  /** Standalone: back to the list of exercises. */
  onPickAnother?: () => void
}

export function MovementCamera({ kind, oneSide = false, title, onSave, onCancel, onPickAnother }: Props) {
  const nav = useNavigate()
  const inWorkout = !!onSave
  const info = useMemo(() => kindInfo(kind), [kind])
  // The fewest points this movement needs seen to count (lib/movement/keypoints.ts); the most is all 33.
  const keys = useMemo(() => keyPoints(kind, info.views[0]!), [kind, info])
  const hold = info.kind === 'hold'
  const leave = () => (onCancel ? onCancel() : onPickAnother ? onPickAnother() : nav('/home'))
  const [finished, setFinished] = useState(false)
  const S = useStore(s => s.S)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  const [facing, setFacing] = useState<Facing>('environment')
  const [viewChoice, setViewChoice] = useState<ViewChoice>('auto')
  const [voice, setVoice] = useState(true)
  const [model, setModel] = useState<PoseModel>('full')
  const [setNo, setSetNo] = useState(0)
  const [hidden, setHidden] = useState(() => typeof document !== 'undefined' && document.visibilityState === 'hidden')
  const [status, setStatus] = useState<Status>('starting')
  const [live, setLive] = useState<Pick<MoveFrame, 'count' | 'phase' | 'view' | 'guessing' | 'holdMs'> & { seen: number; missing: KeyPoint[] | null }>({ count: 0, phase: 'setup', view: info.views[0]!, guessing: true, holdMs: 0, seen: 0, missing: null })
  const [results, setResults] = useState<MoveResult[]>([])
  const finishRef = useRef<(() => void) | null>(null)
  /** A video already filmed, read in place of the live camera (standalone only). */
  const [clip, setClip] = useState<File | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)
  // Fitting the whole body in a small room: the cameras the device has (a phone's ultra wide lens
  // shows the most) and the zoom of the one in use, where the browser lets a page set it. Zoom
  // changes the lens's field of view, not a crop, so the 33 points stay right.
  const [cams, setCams] = useState<{ id: string; label: string }[]>([])
  const [deviceId, setDeviceId] = useState<string | null>(null)
  const [zoomCaps, setZoomCaps] = useState<{ min: number; max: number; step: number } | null>(null)
  const [zoom, setZoom] = useState<number | null>(null)
  const trackRef = useRef<MediaStreamTrack | null>(null)
  const zoomWant = useRef<number | null>(null)
  const sessionRef = useRef<{ key: string; s: CameraSession } | null>(null)

  const say = useRef<(text: string) => void>(() => {})
  say.current = text => { if (voice) void speak(text, { ...voiceOpts(S), queue: false }) }

  useWakeLock(status === 'live')

  useEffect(() => {
    const on = () => setHidden(document.visibilityState === 'hidden')
    document.addEventListener('visibilitychange', on)
    return () => document.removeEventListener('visibilitychange', on)
  }, [])
  // In a workout, the app going to the background ends the set and keeps its count.
  useEffect(() => { if (hidden && inWorkout) setFinished(true) }, [hidden, inWorkout])

  // The camera and the pose reader, started again on a camera flip, a new set, a change of view,
  // a slow phone dropping to the lighter model, or a return to the page. A new session each time.
  useEffect(() => {
    if (hidden || finished) return undefined
    let stream: MediaStream | null = null
    let source: PoseSource | null = null
    let done = false
    let lastUi = -Infinity
    let lastT = 0
    // A slow phone dropping to the lighter model restarts the camera, not the set: the same session
    // carries on, so the reps already counted stay. A video is read again from its start, so it
    // starts a new session.
    const key = [kind, viewChoice, oneSide, setNo, facing, deviceId].join('|')
    const keep = !clip && sessionRef.current?.key === key
    const session = keep ? sessionRef.current!.s : createCameraSession(kind, { view: viewChoice, oneSide })
    sessionRef.current = { key, s: session }
    const smooth = createPoseSmoother()
    const infer: number[] = []
    const take = (evs: ReturnType<typeof session.finish>) => {
      for (const ev of evs) if (ev.type === 'rep') { const r = ev.result; setResults(rs => [...rs, r]) }
    }
    finishRef.current = () => take(session.finish(lastT))
    if (!keep && !inWorkout) setResults([])
    if (!keep) setLive({ count: 0, phase: 'setup', view: viewChoice === 'auto' ? info.views[0]! : viewChoice, guessing: viewChoice === 'auto', holdMs: 0, seen: 0, missing: null })
    setStatus('starting')
    let url: string | null = null
    ;(async () => {
      const v = videoRef.current
      if (!v) return
      if (clip) {
        // A video file: played once at normal speed and read like the camera; its end ends the set.
        url = URL.createObjectURL(clip)
        v.srcObject = null
        v.loop = false
        v.src = url
        v.onended = () => { if (!done) { finishRef.current?.(); setFinished(true) } }
      } else {
        const md = globalThis.navigator?.mediaDevices
        if (!md || typeof md.getUserMedia !== 'function') { setStatus('unavailable'); return }
        try {
          stream = await md.getUserMedia({
            video: { ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: facing } }), width: { ideal: 1280 }, height: { ideal: 720 } },
            audio: false,
          })
        } catch (e) { if (!done) setStatus(cameraError(e)); return }
        if (done) { stream.getTracks().forEach(tr => tr.stop()); return }
        const track = stream.getVideoTracks()[0] ?? null
        trackRef.current = track
        readZoom(track)
        // Labels are only given once the camera is allowed, so the list is read now.
        try {
          const all = await md.enumerateDevices()
          if (!done) setCams(all.filter(d => d.kind === 'videoinput' && d.deviceId).map((d, i) => ({ id: d.deviceId, label: d.label || camT('Camera {0}', i + 1) })))
        } catch { /* no list: the switch button still flips front and back */ }
        v.srcObject = stream
        try { await v.play() } catch { /* autoplay rules: it runs once the page lets it */ }
      }
      if (done) return
      setStatus('loading')
      const giveUp = () => {
        if (done) return
        if (stream) stream.getTracks().forEach(tr => tr.stop())
        stream = null
        setStatus('failed')
      }
      let s: PoseSource
      try {
        // Loaded on first use, so MediaPipe never weighs on the rest of the app.
        const { createMediaPipeSource } = await import('../lib/pose/mediapipe-source.ts')
        s = await createMediaPipeSource({ model, onError: giveUp })
      } catch { giveUp(); return }
      if (done) { s.stop(); return }
      source = s
      s.onFrame((raw, inferMs) => {
        // The full model reads joints more precisely; a phone too slow for it drops to lite, since
        // a rep missed between frames costs more than a slightly rougher point.
        if (model === 'full') {
          infer.push(inferMs)
          if (infer.length === 30 && infer.reduce((a, b) => a + b, 0) / infer.length > SLOW_MS) { setModel('lite'); return }
        }
        const f = smooth(raw)
        lastT = f.t
        const vid = videoRef.current
        const aspect = vid && vid.videoHeight > 0 ? vid.videoWidth / vid.videoHeight : 4 / 3
        const out = session.push(f.lm, f.t, aspect, f.world ?? null)
        for (const ev of out.events) {
          if (ev.type === 'ready') say.current(camT(hold ? 'Ready. Get into position.' : 'Ready. Go when you want.'))
          else if (ev.type === 'lost') say.current(camT('Step back into the picture.'))
          else if (ev.type === 'tip') say.current(camT(ev.check.tip))
          else if (ev.type === 'rep') {
            const r = ev.result
            setResults(rs => [...rs, r])
            if (hold) say.current(`${r.secs ?? 0} ${camT('Seconds').toLowerCase()}. ${tipOf(r, true)}`)
            else say.current(r.worst ? `${r.n}. ${camT(r.worst.tip)}` : String(r.n))
          }
        }
        const c = canvasRef.current
        const ctx = c?.getContext?.('2d')
        if (c && vid && ctx) {
          const w = c.clientWidth, h = c.clientHeight, dpr = globalThis.devicePixelRatio || 1
          if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr) }
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
          ctx.clearRect(0, 0, w, h)
          drawPose(ctx, f, containRect(vid.videoWidth, vid.videoHeight, w, h), 0.5, out.warn)
        }
        // The numbers on screen a few times a second, not at the camera's rate; a rep at once.
        if (out.events.length || f.t - lastUi >= 200) {
          lastUi = f.t
          setLive({ count: out.count, phase: out.phase, view: out.view, guessing: out.guessing, holdMs: out.holdMs, seen: pointsSeen(f.lm, MIN_VIS), missing: keyPointsSeen(f.lm, keys).missing })
        }
      })
      try { await s.start(v) } catch { giveUp(); return }
      if (clip) {
        // The model is ready: the clip starts from its first frame now, so no rep is missed.
        try { v.currentTime = 0; await v.play() } catch { giveUp(); return }
      }
      if (!done) setStatus('live')
    })()
    return () => {
      done = true
      if (source) source.stop()
      if (stream) stream.getTracks().forEach(tr => tr.stop())
      const v = videoRef.current
      if (v) { v.onended = null; v.pause(); v.srcObject = null; if (url) v.removeAttribute('src') }
      if (url) URL.revokeObjectURL(url)
      trackRef.current = null
    }
  }, [facing, deviceId, viewChoice, hidden, setNo, finished, model, kind, oneSide, clip])

  /** The zoom range of the camera in use, where the browser tells (Chrome on Android, some webcams). */
  function readZoom(track: MediaStreamTrack | null) {
    type ZoomCaps = { zoom?: { min?: number; max?: number; step?: number } }
    const caps = (track?.getCapabilities?.() ?? {}) as ZoomCaps
    const z = caps.zoom
    if (z && typeof z.min === 'number' && typeof z.max === 'number' && z.max > z.min) {
      setZoomCaps({ min: z.min, max: z.max, step: z.step || 0.1 })
      // A zoom the person picked is kept when the camera restarts (a new set, the lighter model).
      const want = zoomWant.current
      if (want != null && want >= z.min && want <= z.max) { applyZoom(want); return }
      const now = (track?.getSettings?.() as { zoom?: number } | undefined)?.zoom
      setZoom(typeof now === 'number' ? now : Math.min(z.max, Math.max(z.min, 1)))
    } else { setZoomCaps(null); setZoom(null) }
  }
  function applyZoom(z: number) {
    zoomWant.current = z
    setZoom(z)
    const tr = trackRef.current
    if (tr) void tr.applyConstraints({ advanced: [{ zoom: z } as MediaTrackConstraintSet] }).catch(() => {})
  }

  const failed = status === 'denied' || status === 'unavailable' || status === 'failed'
  const mirror = facing === 'user' && !clip ? ' mirror' : ''
  const last = results[results.length - 1]
  const sum = summarizeMoves(results)
  const average = results.length ? sum.average : null
  const showSides = oneSide || kind === 'lunge' || kind === 'mountainClimber' || (kind === 'curl' && (sum.sides.L > 0 || sum.sides.R > 0))
  const bestView = info.views[0] === 'side' ? camT('Best filmed from the side.') : camT('Best filmed from the front.')
  const prompt = live.phase === 'setup'
    ? camT('Hold still in the starting position, whole body in the picture.')
    : live.phase === 'lost' ? camT('Step back into the picture.')
      : hold ? (live.phase === 'hold' ? camT('In position') : camT('Get into position')) : camT(info.setup)

  const finish = () => { finishRef.current?.(); setFinished(true) }
  const again = () => { setResults([]); setFinished(false); setSetNo(n => n + 1) }
  const pickClip = (f: File | null | undefined) => { if (f) { setResults([]); setFinished(false); setClip(f) } }
  const checks = checkAverages(results)
  const strong = checks.filter(c => c.grade >= 0.9)
  const faults = Object.values(sum.faults).sort((a, b) => b.n - a.n).slice(0, 3)
  const save = () => {
    if (!onSave || !results.length) return
    onSave({
      reps: results.length, average: average ?? 0, tip: mainTip(results) ? camT(mainTip(results)!) : null,
      sides: showSides ? sum.sides : null, secs: hold ? sum.secs : null,
    })
  }

  return <div className={'sq' + (inWorkout ? ' sq-viewer' : '')}>
    <div className="hdr">
      <button className="iconbtn" data-back={inWorkout ? undefined : '/stats'} onClick={leave} aria-label={t('Back')}><Icon name="chevronLeft" /></button>
      <div style={{ flex: 1, marginInlineStart: 12 }}><h1>{title || camT(info.name)}</h1>
        <div className="sub">{camT(hold ? 'Film your hold: the time and your form are checked.' : 'Film your set: each rep is counted and gets a score.')}</div></div>
      {!failed && !finished && !clip && <button type="button" className="iconbtn" aria-label={t('Switch camera')}
        onClick={() => { zoomWant.current = null; setDeviceId(null); setFacing(f => (f === 'user' ? 'environment' : 'user')) }}><Icon name="repeat" /></button>}
    </div>

    {!inWorkout && !finished && <div className="sq-row" role="group" aria-label={camT('Video source')}>
      <button type="button" className={'sq-chip' + (!clip ? ' on' : '')} aria-pressed={!clip}
        onClick={() => { setClip(null); setResults([]) }}><Icon name="camera" /> {camT('Live camera')}</button>
      <button type="button" className={'sq-chip' + (clip ? ' on' : '')} aria-pressed={!!clip}
        onClick={() => fileRef.current?.click()}><Icon name="folder" /> {clip ? camT('Another video') : camT('Send a video')}</button>
      <input ref={fileRef} type="file" accept="video/*" hidden onChange={e => { pickClip(e.target.files?.[0]); e.target.value = '' }} />
    </div>}

    {!finished && <div className="sq-stage" data-swipe-ignore>
      {failed
        ? <div className="sq-msg" role="alert">
            <Icon name="camera" />
            <p>{status === 'denied'
              ? t('The camera is switched off for openGym. Allow it in your settings, then come back.')
              : status === 'unavailable'
                ? t('No live camera here (a browser only offers one on HTTPS).')
                : t('The pose reader could not start on this device.')}</p>
          </div>
        : <>
            <video ref={videoRef} className={'sq-video' + mirror} playsInline muted autoPlay />
            <canvas ref={canvasRef} className={'sq-canvas' + mirror} aria-hidden="true" />
            {status !== 'live' && <div className="sq-wait" aria-live="polite">
              {status === 'loading' ? t('Loading the pose model…') : clip ? camT('Opening the video…') : t('Waking up the camera…')}</div>}
            {status === 'live' && <>
              <div className="sq-count" aria-live="polite">
                {hold
                  ? <><b>{secs(live.holdMs)}</b><span>{camT('Seconds')}</span></>
                  : <><b>{results.length}</b><span>{t('Reps')}</span></>}
              </div>
              {last && <div className={'sq-score ' + scoreClass(last.score)} aria-live="polite">
                <b>{last.score}</b><span>{tipOf(last, hold)}</span></div>}
              <div className={'sq-pts-seen' + (live.missing?.length ? ' low' : ' ok')}>
                {live.missing?.length
                  ? camT('Not seen: {0} · {1} of {2} on the body', live.missing.map(k => camT(KEY_NAME[k])).join(', '), live.seen, POSE_POINTS)
                  : camT('Key points seen ({0} of {1}) · {2} of {3} on the body', keys.length, keys.length, live.seen, POSE_POINTS)}</div>
              <div className="sq-prompt">{prompt}</div>
            </>}
          </>}
    </div>}

    {finished && <div className="sq-done">
      {results.length > 0 && !inWorkout && <div className="sq-grade">
        <b className={'sq-pts ' + scoreClass(average ?? 0)}>{average}</b>
        <span>{camT('Overall score')}</span>
      </div>}
      <div className="sq-done-head">{hold
        ? camT('{0} s held, score {1}', sum.secs, average ?? 0)
        : camT('{0} reps, average score {1}', results.length, average ?? 0)}</div>
      {!results.length && <div className="small dim">{camT('No rep was counted. Check that your whole body is in the picture, start still for two seconds, and try again.')}</div>}
      {showSides && !hold && <div className="small dim">{camT('Left {0} · Right {1}', sum.sides.L, sum.sides.R)}</div>}
      {inWorkout && mainTip(results) && <div className="small dim">{camT(mainTip(results)!)}</div>}
      {!inWorkout && faults.length > 0 && <div className="sq-fb">
        <div className="sq-fb-t">{camT('To improve')}</div>
        <ul>{faults.map(f => <li key={f.tip}>{camT(f.tip)} <span className="dim">{camT('({0} of {1} reps)', f.n, results.length)}</span></li>)}</ul>
      </div>}
      {!inWorkout && strong.length > 0 && <div className="sq-fb">
        <div className="sq-fb-t">{camT('Done well')}</div>
        <div className="small">{strong.map(c => camT(c.label)).join(' · ')}</div>
      </div>}
      {!inWorkout && results.length > 0 && !faults.length && <div className="small">{camT('Clean set: nothing to fix.')}</div>}
      {inWorkout ? <>
        <button type="button" className="btn primary" disabled={!results.length} onClick={save}><span>{t('Save to set')}</span></button>
        <button type="button" className="btn tinted" onClick={leave}><span>{t('Discard')}</span></button>
      </> : <>
        <button type="button" className="btn primary" onClick={again}><span>{camT(clip ? 'Watch the video again' : 'Film again')}</span></button>
        <button type="button" className="btn tinted" onClick={leave}><span>{camT('Another exercise')}</span></button>
      </>}
    </div>}

    {!failed && !finished && <div className="sq-controls">
      <div className="sq-setup small dim">{camT(info.setup)} {bestView} {camT('To count, it needs to see: {0}.', keys.map(k => camT(KEY_NAME[k])).join(', '))}</div>
      {!clip && status === 'live' && <div className="sq-fit">
        {zoomCaps && zoom != null && <label className="sq-zoom">
          <span>{camT('Zoom')} <b>{zoom.toFixed(1)}×</b></span>
          <input type="range" min={zoomCaps.min} max={zoomCaps.max} step={zoomCaps.step} value={zoom}
            aria-label={camT('Zoom')} onChange={e => applyZoom(Number(e.target.value))} />
        </label>}
        {cams.length > 1 && <div className="sq-row" role="group" aria-label={camT('Lens')}>
          {cams.map(c => <button key={c.id} type="button" className={'sq-chip' + (trackRef.current?.getSettings?.().deviceId === c.id ? ' on' : '')}
            onClick={() => { zoomWant.current = null; setDeviceId(c.id) }}>{c.label}</button>)}
        </div>}
        <div className="small dim">{zoomCaps
          ? camT('Body cut off? Zoom out, pick the wide lens, or step back.')
          : camT('Body cut off? Pick the wide lens if there is one, turn the phone sideways, or step back.')}</div>
      </div>}
      <div className="sq-row" role="group" aria-label={t('Camera angle')}>
        {(['auto', 'side', 'front'] as const).map(v => <button key={v} type="button" className={'sq-chip' + (viewChoice === v ? ' on' : '')}
          aria-pressed={viewChoice === v} onClick={() => setViewChoice(v)}>
          {viewLabel(v)}{v === 'auto' && viewChoice === 'auto' && !live.guessing ? ` · ${viewLabel(live.view as View)}` : ''}</button>)}
        <button type="button" className={'sq-chip' + (voice ? ' on' : '')} aria-pressed={voice} onClick={() => setVoice(x => !x)}>
          <Icon name="speaker" /> {t('Voice')}</button>
      </div>
      {inWorkout
        ? <button type="button" className="btn primary" onClick={finish}><span>{t('Finish set')}</span></button>
        : <button type="button" className="btn primary" disabled={status !== 'live'} onClick={finish}><span>{camT('See my score')}</span></button>}
    </div>}
    {failed && <div className="sq-controls">
      <button type="button" className="btn tinted" onClick={leave}><span>{t('Back')}</span></button>
    </div>}

    {results.length > 0 && <div className="sq-reps">
      <div className="sq-sum">{t('Average')} <b>{average}</b> · {hold ? <>{camT('Seconds')} <b>{sum.secs}</b></> : <>{t('Reps')} <b>{results.length}</b></>}</div>
      <ol>
        {results.map((r, i) => ({ r, n: i + 1 })).reverse().map(({ r, n }) => <li key={n} className="sq-rep">
          <span className="sq-n">{n}</span>
          <span className={'sq-pts ' + scoreClass(r.score)}>{r.score}</span>
          <span className="sq-tip">{tipOf(r, hold)}{r.side ? ` · ${sideName(r.side)}` : ''}{r.secs != null ? ` · ${r.secs} s` : ''}
            <span className="sq-checks small dim">{r.checks.map(c => `${camT(c.label)} ${Math.round(c.grade * 100)}`).join(' · ')}</span>
          </span>
        </li>)}
      </ol>
    </div>}
    <div className="sq-note small dim">{t('Nothing leaves your device: the picture is read here and never saved.')}</div>
  </div>
}
