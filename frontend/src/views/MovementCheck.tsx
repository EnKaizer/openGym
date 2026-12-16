// The camera form check: the live camera, all 33 body points MediaPipe reads drawn over it, the
// reps counted (or a hold timed) and a score out of 100 for each, with the one thing to fix said
// out loud (docs/dev/CAMERA_MOVEMENT.md). Behind the experimental camreps module: on its own from
// Stats, to practise any movement, and from an exercise's menu in the workout (MovementCamera with
// onSave), where Finish hands the count and the score to that set.
//
// The camera and pose loop come from the pose lab of jpodlasnisky/openGym (branch
// feat/camera-reps, views/PoseLab.tsx), the squat rules from iamtechnoana/openGym (branch kisisel),
// both AGPL-3.0-or-later, kept with their authors' credit. Nothing leaves the device: the picture
// is read in the page and dropped. The camera stops whenever the page is hidden or left.
import { useEffect, useMemo, useRef, useState, type JSX } from 'react'
import { useNavigate } from 'react-router-dom'
import { t } from '../lib/i18n.js'
import { useWakeLock } from '../lib/wakelock.js'
import { speak, voiceOpts } from '../lib/speech.js'
import { useStore } from '../store/useStore.js'
import IconJs from '../components/Icon.jsx'
import { containRect, drawPose } from '../lib/pose/draw.ts'
import { MIN_POSE_POINTS, pointsSeen } from '../lib/pose/landmarks.ts'
import { createPoseSmoother } from '../lib/pose/smooth.ts'
import type { PoseModel, PoseSource } from '../lib/pose/types.ts'
import { createCameraSession, kindInfo } from '../lib/movement/camera.ts'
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

export default function MovementCheck() {
  const [kind, setKind] = useState<CameraKind>('squat')
  return <MovementCamera key={kind} kind={kind} onKind={setKind} />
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
  /** Standalone: pick another movement. */
  onKind?: (k: CameraKind) => void
}

export function MovementCamera({ kind, oneSide = false, title, onSave, onCancel, onKind }: Props) {
  const nav = useNavigate()
  const inWorkout = !!onSave
  const info = useMemo(() => kindInfo(kind), [kind])
  const hold = info.kind === 'hold'
  const leave = () => (onCancel ? onCancel() : nav('/stats'))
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
  const [live, setLive] = useState<Pick<MoveFrame, 'count' | 'phase' | 'view' | 'guessing' | 'holdMs'> & { seen: number }>({ count: 0, phase: 'setup', view: info.views[0]!, guessing: true, holdMs: 0, seen: 0 })
  const [results, setResults] = useState<MoveResult[]>([])
  const finishRef = useRef<(() => void) | null>(null)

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
    const session = createCameraSession(kind, { view: viewChoice, oneSide })
    const smooth = createPoseSmoother()
    const infer: number[] = []
    const take = (evs: ReturnType<typeof session.finish>) => {
      for (const ev of evs) if (ev.type === 'rep') { const r = ev.result; setResults(rs => [...rs, r]) }
    }
    finishRef.current = () => take(session.finish(lastT))
    if (!inWorkout) setResults([])
    setLive({ count: 0, phase: 'setup', view: viewChoice === 'auto' ? info.views[0]! : viewChoice, guessing: viewChoice === 'auto', holdMs: 0, seen: 0 })
    setStatus('starting')
    ;(async () => {
      const md = globalThis.navigator?.mediaDevices
      if (!md || typeof md.getUserMedia !== 'function') { setStatus('unavailable'); return }
      try {
        stream = await md.getUserMedia({ video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
      } catch (e) { if (!done) setStatus(cameraError(e)); return }
      if (done) { stream.getTracks().forEach(tr => tr.stop()); return }
      const v = videoRef.current
      if (!v) return
      v.srcObject = stream
      try { await v.play() } catch { /* autoplay rules: it runs once the page lets it */ }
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
          setLive({ count: out.count, phase: out.phase, view: out.view, guessing: out.guessing, holdMs: out.holdMs, seen: pointsSeen(f.lm) })
        }
      })
      try { await s.start(v) } catch { giveUp(); return }
      if (!done) setStatus('live')
    })()
    return () => {
      done = true
      if (source) source.stop()
      if (stream) stream.getTracks().forEach(tr => tr.stop())
      const v = videoRef.current
      if (v) v.srcObject = null
    }
  }, [facing, viewChoice, hidden, setNo, finished, model, kind, oneSide])

  const failed = status === 'denied' || status === 'unavailable' || status === 'failed'
  const mirror = facing === 'user' ? ' mirror' : ''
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
      <div style={{ flex: 1, marginInlineStart: 12 }}><h1>{title || camT('Camera check')}</h1>
        <div className="sub">{inWorkout
          ? camT(hold ? 'Film your hold: the time and your form are checked.' : 'Film your set: each rep is counted and gets a score.')
          : camT('Pick a movement, film it, and get each rep scored.')}</div></div>
      {!failed && !finished && <button type="button" className="iconbtn" aria-label={t('Switch camera')}
        onClick={() => setFacing(f => (f === 'user' ? 'environment' : 'user'))}><Icon name="repeat" /></button>}
    </div>

    {onKind && !finished && <div className="sq-kinds" role="group" aria-label={camT('Movement')}>
      {KINDS.map(k => <button key={k} type="button" className={'sq-chip' + (k === kind ? ' on' : '')} aria-pressed={k === kind}
        onClick={() => onKind(k)}>{camT(kindInfo(k).name)}</button>)}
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
              {status === 'loading' ? t('Loading the pose model…') : t('Waking up the camera…')}</div>}
            {status === 'live' && <>
              <div className="sq-count" aria-live="polite">
                {hold
                  ? <><b>{secs(live.holdMs)}</b><span>{camT('Seconds')}</span></>
                  : <><b>{results.length}</b><span>{t('Reps')}</span></>}
              </div>
              {last && <div className={'sq-score ' + scoreClass(last.score)} aria-live="polite">
                <b>{last.score}</b><span>{tipOf(last, hold)}</span></div>}
              <div className={'sq-pts-seen' + (live.seen < MIN_POSE_POINTS ? ' low' : '')}>{camT('{0} of 33 body points seen', live.seen)}</div>
              <div className="sq-prompt">{prompt}</div>
            </>}
          </>}
    </div>}

    {finished && <div className="sq-done">
      <div className="sq-done-head">{hold
        ? camT('{0} s held, score {1}', sum.secs, average ?? 0)
        : camT('{0} reps, average score {1}', results.length, average ?? 0)}</div>
      {showSides && !hold && <div className="small dim">{camT('Left {0} · Right {1}', sum.sides.L, sum.sides.R)}</div>}
      {mainTip(results) && <div className="small dim">{camT(mainTip(results)!)}</div>}
      <button type="button" className="btn primary" disabled={!results.length} onClick={save}><span>{t('Save to set')}</span></button>
      <button type="button" className="btn tinted" onClick={leave}><span>{t('Discard')}</span></button>
    </div>}

    {!failed && !finished && <div className="sq-controls">
      <div className="sq-setup small dim">{camT(info.setup)} {bestView}</div>
      <div className="sq-row" role="group" aria-label={t('Camera angle')}>
        {(['auto', 'side', 'front'] as const).map(v => <button key={v} type="button" className={'sq-chip' + (viewChoice === v ? ' on' : '')}
          aria-pressed={viewChoice === v} onClick={() => setViewChoice(v)}>
          {viewLabel(v)}{v === 'auto' && viewChoice === 'auto' && !live.guessing ? ` · ${viewLabel(live.view as View)}` : ''}</button>)}
        <button type="button" className={'sq-chip' + (voice ? ' on' : '')} aria-pressed={voice} onClick={() => setVoice(x => !x)}>
          <Icon name="speaker" /> {t('Voice')}</button>
      </div>
      {inWorkout
        ? <button type="button" className="btn primary" onClick={finish}><span>{t('Finish set')}</span></button>
        : <button type="button" className="btn tinted" disabled={status !== 'live'} onClick={() => setSetNo(n => n + 1)}><span>{t('New set')}</span></button>}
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
    {!inWorkout && <div className="sq-note small dim">{camT('Not judged by the camera: stretches, yoga, mobility, cardio machines, jumps, throws and Olympic lifts.')}</div>}
    <div className="sq-note small dim">{t('Nothing leaves your device: the picture is read here and never saved.')}</div>
  </div>
}
