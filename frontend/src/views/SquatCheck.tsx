// The squat check: the live camera, the skeleton MediaPipe reads over it, the reps counted and a
// score out of 100 for each, with the one thing to fix said out loud (docs/dev/CAMERA_SQUAT.md).
// Behind the experimental camreps module: on its own from Stats, and from a squat's menu in the
// workout (SquatCamera with onSave), where Finish hands the count and the score to that set.
//
// The camera and pose loop come from the pose lab of jpodlasnisky/openGym (branch
// feat/camera-reps, views/PoseLab.tsx), the squat rules from iamtechnoana/openGym (branch kisisel),
// both AGPL-3.0-or-later, kept with their authors' credit. Nothing leaves the device: the picture
// is read in the page and dropped. The camera stops whenever the page is hidden or left.
import { useEffect, useRef, useState, type JSX } from 'react'
import { useNavigate } from 'react-router-dom'
import { t } from '../lib/i18n.js'
import { useWakeLock } from '../lib/wakelock.js'
import { speak, voiceOpts } from '../lib/speech.js'
import { useStore } from '../store/useStore.js'
import IconJs from '../components/Icon.jsx'
import { containRect, drawPose } from '../lib/pose/draw.ts'
import type { PoseSource } from '../lib/pose/types.ts'
import { createSquatSession, type SessionFrame, type ViewChoice } from '../lib/squat/session.ts'
import { summarize, CHECK_ORDER, type CheckId, type RepResult } from '../lib/squat/form.ts'
import type { View } from '../lib/squat/geometry.ts'
import './SquatCheck.css'

// Icon.jsx is plain JavaScript whose props TypeScript reads as all required; here only the name is given.
const Icon = IconJs as unknown as (p: { name: string }) => JSX.Element

type Status = 'starting' | 'loading' | 'live' | 'denied' | 'unavailable' | 'failed'
type Facing = 'environment' | 'user'

const TIPS: Record<CheckId, () => string> = {
  depth: () => t('Go lower: hips down to your knees.'),
  knees: () => t('Push your knees out over your toes.'),
  torso: () => t('Keep your chest up.'),
  heels: () => t('Keep your heels down.'),
  lockout: () => t('Stand all the way up between reps.'),
}
const CHECK_LABEL: Record<CheckId, () => string> = {
  depth: () => t('Depth'),
  knees: () => t('Knees'),
  torso: () => t('Chest'),
  heels: () => t('Heels'),
  lockout: () => t('Standing tall'),
}
export const tipOf = (r: RepResult): string => (r.worst ? TIPS[r.worst]() : t('Clean rep.'))
const viewLabel = (v: ViewChoice): string => (v === 'auto' ? t('Auto') : v === 'side' ? t('From the side') : t('From the front'))
const viewHint = (v: View): string => (v === 'side'
  ? t('From the side: depth, chest and heels are checked.')
  : t('From the front: depth, knees and heels are checked.'))
const scoreClass = (s: number): string => (s >= 85 ? 'good' : s >= 60 ? 'fair' : 'poor')

const cameraError = (e: unknown): Status => {
  const name = (e as { name?: string } | null)?.name
  return name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unavailable'
}

/** What a finished camera set hands to the workout. */
export interface CameraSet { reps: number; average: number; tip: string | null }

/** The fault most reps missed, as the tip to keep; null when no rep missed anything. */
export function setTip(results: readonly RepResult[]): string | null {
  const f = summarize(results).faults
  let best: CheckId | null = null
  for (const id of CHECK_ORDER) if (f[id] > 0 && (best == null || f[id] > f[best])) best = id
  return best ? TIPS[best]() : null
}

export default function SquatCheck() {
  return <SquatCamera />
}

interface Props {
  /** In a workout: Save hands the set over. Without it the screen is the standalone check. */
  onSave?: (r: CameraSet) => void
  onCancel?: () => void
}

export function SquatCamera({ onSave, onCancel }: Props) {
  const nav = useNavigate()
  const inWorkout = !!onSave
  const leave = () => (onCancel ? onCancel() : nav('/stats'))
  const [finished, setFinished] = useState(false)
  const S = useStore(s => s.S)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  const [facing, setFacing] = useState<Facing>('environment')
  const [viewChoice, setViewChoice] = useState<ViewChoice>('auto')
  const [voice, setVoice] = useState(true)
  const [setNo, setSetNo] = useState(0)
  const [hidden, setHidden] = useState(() => typeof document !== 'undefined' && document.visibilityState === 'hidden')
  const [status, setStatus] = useState<Status>('starting')
  const [live, setLive] = useState<Pick<SessionFrame, 'count' | 'phase' | 'view' | 'guessing'>>({ count: 0, phase: 'setup', view: 'side', guessing: true })
  const [results, setResults] = useState<RepResult[]>([])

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

  // The camera and the pose reader, started again on a camera flip, a new set, a change of view or
  // a return to the page. A new session each time: the count starts over.
  useEffect(() => {
    if (hidden || finished) return undefined
    let stream: MediaStream | null = null
    let source: PoseSource | null = null
    let done = false
    let lastUi = -Infinity
    const session = createSquatSession({ view: viewChoice })
    if (!inWorkout) setResults([])
    setLive({ count: 0, phase: 'setup', view: viewChoice === 'auto' ? 'side' : viewChoice, guessing: viewChoice === 'auto' })
    setStatus('starting')
    ;(async () => {
      const md = globalThis.navigator?.mediaDevices
      if (!md || typeof md.getUserMedia !== 'function') { setStatus('unavailable'); return }
      try {
        stream = await md.getUserMedia({ video: { facingMode: { ideal: facing }, width: { ideal: 640 }, height: { ideal: 480 } }, audio: false })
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
        s = await createMediaPipeSource({ model: 'lite', onError: giveUp })
      } catch { giveUp(); return }
      if (done) { s.stop(); return }
      source = s
      s.onFrame(f => {
        const vid = videoRef.current
        const aspect = vid && vid.videoHeight > 0 ? vid.videoWidth / vid.videoHeight : 4 / 3
        const out = session.push(f.lm, f.t, aspect)
        for (const ev of out.events) {
          if (ev.type === 'ready') say.current(t('Ready. Squat when you want.'))
          else if (ev.type === 'lost') say.current(t('Step back into the picture.'))
          else if (ev.type === 'rep') {
            const r = ev.result
            setResults(rs => [...rs, r])
            say.current(r.worst ? `${r.n}. ${tipOf(r)}` : String(r.n))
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
          setLive({ count: out.count, phase: out.phase, view: out.view, guessing: out.guessing })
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
  }, [facing, viewChoice, hidden, setNo, finished])

  const failed = status === 'denied' || status === 'unavailable' || status === 'failed'
  const mirror = facing === 'user' ? ' mirror' : ''
  const last = results[results.length - 1]
  const average = results.length ? Math.round(results.reduce((a, r) => a + r.score, 0) / results.length) : null
  const prompt = live.phase === 'setup'
    ? t('Stand still, whole body in the picture, to start.')
    : live.phase === 'lost' ? t('Step back into the picture.') : viewHint(live.view)

  const save = () => {
    if (!onSave || !results.length) return
    onSave({ reps: results.length, average: average ?? 0, tip: setTip(results) })
  }

  return <div className={'sq' + (inWorkout ? ' sq-viewer' : '')}>
    <div className="hdr">
      <button className="iconbtn" data-back={inWorkout ? undefined : '/stats'} onClick={leave} aria-label={t('Back')}><Icon name="chevronLeft" /></button>
      <div style={{ flex: 1, marginInlineStart: 12 }}><h1>{t('Squat check')}</h1>
        <div className="sub">{t('Film your squats: each rep is counted and gets a score.')}</div></div>
      {!failed && !finished && <button type="button" className="iconbtn" aria-label={t('Switch camera')}
        onClick={() => setFacing(f => (f === 'user' ? 'environment' : 'user'))}><Icon name="repeat" /></button>}
    </div>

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
              <div className="sq-count" aria-live="polite"><b>{results.length}</b><span>{t('Reps')}</span></div>
              {last && <div className={'sq-score ' + scoreClass(last.score)} aria-live="polite">
                <b>{last.score}</b><span>{tipOf(last)}</span></div>}
              <div className="sq-prompt">{prompt}</div>
            </>}
          </>}
    </div>}

    {finished && <div className="sq-done">
      <div className="sq-done-head">{t('{0} reps, average score {1}', results.length, average ?? 0)}</div>
      {setTip(results) && <div className="small dim">{setTip(results)}</div>}
      <button type="button" className="btn primary" disabled={!results.length} onClick={save}><span>{t('Save to set')}</span></button>
      <button type="button" className="btn tinted" onClick={leave}><span>{t('Discard')}</span></button>
    </div>}

    {!failed && !finished && <div className="sq-controls">
      <div className="sq-row" role="group" aria-label={t('Camera angle')}>
        {(['auto', 'side', 'front'] as const).map(v => <button key={v} type="button" className={'sq-chip' + (viewChoice === v ? ' on' : '')}
          aria-pressed={viewChoice === v} onClick={() => setViewChoice(v)}>
          {viewLabel(v)}{v === 'auto' && viewChoice === 'auto' && !live.guessing ? ` · ${viewLabel(live.view)}` : ''}</button>)}
        <button type="button" className={'sq-chip' + (voice ? ' on' : '')} aria-pressed={voice} onClick={() => setVoice(x => !x)}>
          <Icon name="speaker" /> {t('Voice')}</button>
      </div>
      {inWorkout
        ? <button type="button" className="btn primary" onClick={() => setFinished(true)}><span>{t('Finish set')}</span></button>
        : <button type="button" className="btn tinted" disabled={status !== 'live'} onClick={() => setSetNo(n => n + 1)}><span>{t('New set')}</span></button>}
    </div>}
    {failed && <div className="sq-controls">
      <button type="button" className="btn tinted" onClick={leave}><span>{t('Back')}</span></button>
    </div>}

    {results.length > 0 && <div className="sq-reps">
      <div className="sq-sum">{t('Average')} <b>{average}</b> · {t('Reps')} <b>{results.length}</b></div>
      <ol>
        {results.map((r, i) => ({ r, n: i + 1 })).reverse().map(({ r, n }) => <li key={n} className="sq-rep">
          <span className="sq-n">{n}</span>
          <span className={'sq-pts ' + scoreClass(r.score)}>{r.score}</span>
          <span className="sq-tip">{tipOf(r)}
            <span className="sq-checks small dim">{r.checks.map(c => `${CHECK_LABEL[c.id]()} ${Math.round(c.grade * 100)}`).join(' · ')}</span>
          </span>
        </li>)}
      </ol>
    </div>}
    <div className="sq-note small dim">{t('Nothing leaves your device: the picture is read here and never saved.')}</div>
  </div>
}
