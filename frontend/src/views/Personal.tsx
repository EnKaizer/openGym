// The member's side of the online consultancy (docs/TRAINERS.md, "Consultancy"):
//
//   /personal          my consultancy (plan, this month's charge with its Pix code), my requests
//                      with the offers trainers sent, and the trainers on this server
//   /personal/t/:id    one trainer: bio, specialties, plans, "Ask for a workout"
//   /personal/ask      the request: goal, routine, health (PAR-Q), about me, what I share; to one
//                      trainer (?trainer=&plan=) or to the open board
//
// Only with TRAINERS=on (config.trainers). Nothing fetched here is stored.
import { useEffect, useMemo, useState, type JSX, type ReactNode } from 'react'
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { t, getLang } from '../lib/i18n.js'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { copyText } from '../lib/clipboard.js'
import { confirmSheet } from '../sheets.jsx'
import IconJs from '../components/Icon.jsx'
import QrCanvasJs from '../components/QrCanvas.jsx'
import { Avatar } from '../components/TrainerConsult.tsx'
import { TRAINER_DEFAULTS, CATEGORY_IDS } from '../lib/sharing-scopes.js'
import { categoryLabel, levelLabel as shareLevelLabel, levelsFor } from '../lib/sharing-api.js'
import {
  listTrainers, getTrainer, getMine, sendRequest, cancelRequest, chooseOffer, answerPlan, cancelPlan, claimCharge, consultError,
  money, priceLine, dayShort, monthLong, goalLabel, levelLabel, placeLabel, specialtyLabel, parqQuestion, chargeStateLabel, subStatusLabel,
  requestStatusLabel, formHeadline, consultConsentWords, GOALS, LEVELS, PLACES, PARQ,
  type TrainerCard, type IntakeForm, type Scopes, type Consent, type Charge, type Plan,
} from '../lib/consult.ts'
import './Consult.css'

const Icon = IconJs as unknown as (p: { name: string; className?: string }) => JSX.Element
const QrCanvas = QrCanvasJs as unknown as (p: { value: string; size?: number; className?: string }) => JSX.Element
type Toast = (msg: string) => void
type OpenSheet = (render: (close: () => void) => ReactNode, opts?: { kind?: string }) => void
const useToast = (): Toast => useUI((s: { toast: Toast }) => s.toast)
const useSheet = (): OpenSheet => useUI((s: { openSheet: OpenSheet }) => s.openSheet)

function Back({ to }: { to?: string }) {
  const nav = useNavigate()
  return <button className="cs-back" style={{ justifySelf: 'start', paddingInline: 0 }} onClick={() => (to ? nav(to) : nav(-1))}>‹ {t('Back')}</button>
}

export default function PersonalRoute() {
  const config = useStore((s: { config: { trainers?: { on?: boolean } } | null }) => s.config)
  const user = useStore((s: { user: unknown }) => s.user)
  const loc = useLocation()
  if (!config) return <p className="cs-sub">{t('Loading…')}</p>
  if (!user) return <div className="cs"><h1>{t('Personal trainer')}</h1><p className="cs-empty">{t('Sign in to a server to find a personal trainer.')}</p></div>
  if (!config.trainers?.on) return <div className="cs"><h1>{t('Personal trainer')}</h1><p className="cs-empty">{t('Trainers are off on this server.')}</p></div>
  if (loc.pathname.startsWith('/personal/ask')) return <Ask />
  if (loc.pathname.startsWith('/personal/t/')) return <TrainerPage />
  return <Hub />
}

/* ============================ the hub ============================ */

function TrainerRow({ c, onOpen }: { c: TrainerCard; onOpen: () => void }) {
  const pool = c.plans.some(p => p.kind === 'monthly') ? c.plans.filter(p => p.kind === 'monthly') : c.plans
  const from = pool.length ? pool.reduce((a, b) => (a.priceCents <= b.priceCents ? a : b)) : null
  return <button className="cs-card button" onClick={onOpen}>
    <div className="cs-row">
      <Avatar name={c.name} />
      <div className="grow">
        <span className="cs-t">{c.name}</span>
        <span className="cs-s">{[c.cref ? 'CREF ' + c.cref : '', c.city, c.online ? t('Online') : '', c.inPerson ? t('In person') : ''].filter(Boolean).join(' · ')}</span>
      </div>
      <Icon name="chevronRight" />
    </div>
    {c.specialties.length > 0 && <div className="cs-chips" style={{ gap: 6 }}>{c.specialties.slice(0, 4).map(s => <span key={s} className="cs-pill">{specialtyLabel(s)}</span>)}</div>}
    <div className="cs-row" style={{ justifyContent: 'space-between' }}>
      <span className="cs-s">{c.clients ? t('{0} clients', c.clients) : t('New on the app')}{c.accepting === false ? ' · ' + t('Not taking clients now') : ''}</span>
      {from && <b>{t('from {0}', priceLine(from))}</b>}
    </div>
  </button>
}

function PixCard({ c, onClaim }: { c: Charge; onClaim: () => void }) {
  const toast = useToast()
  const [qr, setQr] = useState(false)
  return <div className={'cs-card' + (c.state === 'late' ? ' warn' : '')}>
    <div className="cs-row">
      <div className="grow"><span className="cs-eyebrow">{c.state === 'late' ? t('Late') : c.state === 'claimed' ? t('Waiting for {0} to confirm', c.trainer?.name || '') : t('To pay')}</span>
        <span className="cs-mid">{money(c.amountCents)}</span>
        <span className="cs-s">{c.name} · {monthLong(c.period)} · {t('due {0}', dayShort(c.dueDate))}</span></div>
    </div>
    {c.pix ? <>
      {qr && <div className="cs-pix"><QrCanvas value={c.pix} size={200} /></div>}
      <div className="cs-code" aria-label={t('Pix copy and paste code')}>{c.pix}</div>
      <div className="cs-two">
        <button className="cs-cta" onClick={() => copyText(c.pix || '').then(() => toast(t('Pix code copied. Paste it in your bank app.'))).catch(() => toast(t('Could not copy.')))}><Icon name="copy" />{t('Copy Pix code')}</button>
        <button className="cs-cta ghost" onClick={() => setQr(q => !q)}><Icon name="qr" />{qr ? t('Hide QR') : t('Show QR')}</button>
      </div>
    </> : <p className="cs-sub">{t('Your trainer has not added a Pix key yet. Ask them how to pay.')}</p>}
    {c.state !== 'claimed' && <button className="cs-cta ghost" onClick={onClaim}>{t('I already paid')}</button>}
  </div>
}

function Hub() {
  const nav = useNavigate()
  const toast = useToast()
  const openSheet = useSheet()
  const [mine, setMine] = useState<Awaited<ReturnType<typeof getMine>> | null>(null)
  const [list, setList] = useState<TrainerCard[] | null>(null)
  const [q, setQ] = useState('')
  const [spec, setSpec] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const load = () => getMine().then(m => { setMine(m); setErr(null) }).catch(e => setErr(consultError(e)))
  useEffect(() => { load() }, [])
  useEffect(() => {
    const h = setTimeout(() => listTrainers(q, spec).then(d => setList(d.trainers)).catch(e => setErr(consultError(e))), q ? 250 : 0)
    return () => clearTimeout(h)
  }, [q, spec])
  const plans = (mine?.plans || []).filter(p => p.status === 'active' || p.status === 'paused')
  const offered = (mine?.plans || []).filter(p => p.status === 'proposed')
  const toPay = (mine?.charges || []).filter(c => c.status === 'open' || c.status === 'claimed')
  const reqs = (mine?.requests || []).filter(r => r.status === 'open')
  const claim = (c: Charge) => confirmSheet({ title: t('You paid {0}?', money(c.amountCents)), message: t('{0} gets a note to check and confirm.', c.trainer?.name || ''), confirmText: t('Yes, I paid'),
    onConfirm: () => claimCharge(c.id).then(() => { toast(t('Sent. Your trainer confirms it.')); load() }).catch(e => toast(consultError(e))) })
  const choose = (rid: string, o: { id: string; name: string; priceCents: number; kind: 'monthly' | 'once'; trainer?: TrainerCard }) => confirmSheet({
    title: t('Train with {0}?', o.trainer?.name || ''), message: t('{0}. You connect with them now, and the first charge is due today.', `${o.name} · ${priceLine(o)}`), confirmText: t('Yes, start'),
    onConfirm: () => chooseOffer(rid, o.id).then(r => { toast(t('{0} is your trainer now', r.trainer.name)); load() }).catch(e => toast(consultError(e))) })
  const specs = ['hypertrophy', 'weight-loss', 'strength', 'conditioning', 'running', 'functional', 'rehab', 'seniors', 'women', 'mobility']
  return <div className="cs">
    <h1>{t('Personal trainer')}</h1>
    {err && <p className="cs-empty" role="alert">{err}</p>}

    {plans.map(p => <div key={p.id} className="cs-card hero">
      <span className="cs-eyebrow">{t('My consultancy')} · {subStatusLabel(p.status)}</span>
      <div className="cs-row"><Avatar name={p.trainer?.name || '?'} /><div className="grow"><span className="cs-mid">{p.trainer?.name}</span><span className="cs-s">{p.name} · {priceLine(p)}</span></div></div>
      <div className="cs-two">
        <button className="cs-cta ghost" onClick={() => nav('/settings/trainer')}>{t('What they see')}</button>
        <button className="cs-cta ghost" onClick={() => confirmSheet({ title: t('End your plan with {0}?', p.trainer?.name || ''), message: t('No more charges after today. To stop them seeing your training too, disconnect under Trainer & gym.'), confirmText: t('End plan'), danger: true, onConfirm: () => cancelPlan(p.id).then(() => { toast(t('Plan ended')); load() }).catch(e => toast(consultError(e))) })}>{t('End plan')}</button>
      </div>
    </div>)}

    {toPay.map(c => <PixCard key={c.id} c={c} onClaim={() => claim(c)} />)}

    {offered.map(p => <div key={p.id} className="cs-card">
      <span className="cs-eyebrow">{t('Plan offered')}</span>
      <span className="cs-t">{p.trainer?.name}: {p.name} · {priceLine(p)}</span>
      <div className="cs-two">
        <button className="cs-cta" onClick={() => answerPlan(p.id, true).then(() => { toast(t('Plan started')); load() }).catch(e => toast(consultError(e)))}>{t('Accept')}</button>
        <button className="cs-cta ghost" onClick={() => answerPlan(p.id, false).then(load).catch(e => toast(consultError(e)))}>{t('Not now')}</button>
      </div>
    </div>)}

    {reqs.length > 0 && <div className="cs-sec"><h2>{t('My requests')}</h2>
      {reqs.map(r => <div key={r.id} className="cs-card">
        <div className="cs-row"><div className="grow"><span className="cs-t">{r.trainer ? t('To {0}', r.trainer.name) : t('On the open board')}</span><span className="cs-s">{formHeadline(r.form)} · {requestStatusLabel(r.status)}</span></div>
          <button className="cs-back" onClick={() => confirmSheet({ title: t('Cancel this request?'), confirmText: t('Cancel request'), danger: true, onConfirm: () => cancelRequest(r.id).then(load).catch(e => toast(consultError(e))) })}>{t('Cancel')}</button></div>
        {r.offers.filter(o => o.status === 'open').length === 0 && <p className="cs-sub">{r.trainer ? t('Waiting for {0} to answer.', r.trainer.name) : t('Waiting for offers from trainers.')}</p>}
        {r.offers.filter(o => o.status === 'open').map(o => <div key={o.id} className="cs-card" style={{ background: 'color-mix(in srgb, var(--label) 5%, transparent)' }}>
          <div className="cs-row"><Avatar name={o.trainer?.name || '?'} /><div className="grow"><span className="cs-t">{o.trainer?.name}</span><span className="cs-s">{o.name} · {priceLine(o)}</span></div></div>
          {o.message && <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{o.message}</p>}
          <div className="cs-two">
            <button className="cs-cta ghost" onClick={() => o.trainer && nav('/personal/t/' + encodeURIComponent(o.trainer.id))}>{t('See profile')}</button>
            <button className="cs-cta" onClick={() => choose(r.id, o)}>{t('Choose')}</button>
          </div>
        </div>)}
      </div>)}
    </div>}

    {!plans.length && !reqs.some(r => r.board) && <button className="cs-card hero button" onClick={() => nav('/personal/ask')}>
      <span className="cs-eyebrow">{t('Open board')}</span>
      <span className="cs-mid">{t('Not sure who to pick?')}</span>
      <span className="cs-sub">{t('Fill in your form once and trainers send you offers. You choose; your name stays hidden until then.')}</span>
      <span className="cs-cta" role="presentation">{t('Ask for offers')}</span>
    </button>}

    <div className="cs-sec">
      <h2>{t('Find a trainer')}</h2>
      <label className="cs-field"><span className="vh">{t('Search')}</span><input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder={t('Name, city, CREF…')} /></label>
      <div className="cs-chips scroll">
        <button className={'cs-chip' + (!spec ? ' on' : '')} onClick={() => setSpec('')}>{t('All')}</button>
        {specs.map(s => <button key={s} className={'cs-chip' + (spec === s ? ' on' : '')} onClick={() => setSpec(spec === s ? '' : s)}>{specialtyLabel(s)}</button>)}
      </div>
      {list == null ? <p className="cs-sub">{t('Loading…')}</p>
        : list.length ? list.map(c => <TrainerRow key={c.id} c={c} onOpen={() => nav('/personal/t/' + encodeURIComponent(c.id))} />)
          : <p className="cs-empty">{q || spec ? t('No trainer with that. Try another search.') : t('No trainers on this server yet.')}</p>}
    </div>

    {(mine?.charges || []).some(c => c.status === 'paid') && <div className="cs-sec"><h2>{t('Payments')}</h2>
      <div className="cs-list">{(mine?.charges || []).filter(c => c.status === 'paid' || c.status === 'waived').slice(0, 12).map(c => <div key={c.id} className="cs-li">
        <span className="grow"><span className="cs-t">{c.trainer?.name}</span><span className="cs-s">{c.name} · {monthLong(c.period)}</span></span>
        <span style={{ display: 'grid', justifyItems: 'end', gap: 4 }}><span className="amt">{money(c.amountCents)}</span><span className="cs-pill good">{chargeStateLabel(c.state)}</span></span>
      </div>)}</div></div>}

    <button className="cs-back" onClick={() => openSheet(close => <BecomeSheet close={close} />)}>{t('Are you a personal trainer?')}</button>
  </div>
}

function BecomeSheet({ close }: { close: () => void }) {
  const nav = useNavigate()
  return <div className="cs-sheet">
    <h3>{t('Train people in the app')}</h3>
    <p className="cs-sub">{t('Get workout requests with the full intake form, send your plans, charge monthly by Pix and see what you earn.')}</p>
    <button className="cs-cta" onClick={() => { close(); nav('/trainer') }}>{t('Open the trainer area')}</button>
  </div>
}

/* ============================ one trainer ============================ */

function TrainerPage() {
  const { id = '' } = useParams()
  const nav = useNavigate()
  const [d, setD] = useState<TrainerCard | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { getTrainer(id).then(r => setD(r.trainer)).catch(e => setErr(consultError(e))) }, [id])
  if (err) return <div className="cs"><Back to="/personal" /><p className="cs-empty" role="alert">{err}</p></div>
  if (!d) return <div className="cs"><Back to="/personal" /><p className="cs-sub">{t('Loading…')}</p></div>
  const ask = (p?: Plan) => nav(`/personal/ask?trainer=${encodeURIComponent(d.id)}${p ? '&plan=' + encodeURIComponent(p.id) : ''}`)
  return <div className="cs">
    <Back to="/personal" />
    <div className="cs-card hero" style={{ justifyItems: 'center', textAlign: 'center' }}>
      <Avatar name={d.name} size="lg" />
      <span className="cs-mid">{d.name}</span>
      <span className="cs-s">{[d.cref ? 'CREF ' + d.cref : '', d.city, d.online ? t('Online') : '', d.inPerson ? t('In person') : ''].filter(Boolean).join(' · ')}</span>
      {d.specialties.length > 0 && <div className="cs-chips" style={{ justifyContent: 'center', gap: 6 }}>{d.specialties.map(s => <span key={s} className="cs-pill acc">{specialtyLabel(s)}</span>)}</div>}
      <span className="cs-s">{d.clients ? t('{0} clients', d.clients) : t('New on the app')}</span>
    </div>
    {d.bio && <div className="cs-card"><h2>{t('About')}</h2><p style={{ margin: 0, whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{d.bio}</p></div>}
    <div className="cs-sec"><h2>{t('Plans')}</h2>
      {d.plans.length ? d.plans.map(p => <div key={p.id} className="cs-card">
        <div className="cs-row"><div className="grow"><span className="cs-t">{p.name}</span>{p.desc && <span className="cs-s">{p.desc}</span>}</div><b style={{ whiteSpace: 'nowrap' }}>{priceLine(p)}</b></div>
        <button className="cs-cta small" disabled={d.accepting === false} onClick={() => ask(p)}>{t('Ask for this plan')}</button>
      </div>) : <p className="cs-empty">{t('No plans listed. Ask and they send you an offer.')}</p>}
    </div>
    {d.accepting === false ? <p className="cs-note"><Icon name="info" />{t('This trainer is not taking new clients right now.')}</p>
      : <button className="cs-cta" onClick={() => ask()}>{t('Ask for a workout')}</button>}
  </div>
}

/* ============================ the request ============================ */

type Step = 0 | 1 | 2 | 3
function lastWeightKg(S: { bodyweight?: { d?: string; w?: number }[]; unit?: string }): number | undefined {
  const bw = (S.bodyweight || []).filter(e => e && Number(e.w) > 0 && typeof e.d === 'string').sort((a, b) => ((a.d || '') < (b.d || '') ? -1 : 1))
  const last = bw[bw.length - 1]
  if (!last) return undefined
  const w = Number(last.w)
  return Math.round((S.unit === 'lb' ? w * 0.45359237 : w) * 10) / 10
}

function Opt({ on, title, sub, onClick }: { on: boolean; title: string; sub?: string; onClick: () => void }) {
  return <button className={'cs-opt' + (on ? ' on' : '')} aria-pressed={on} onClick={onClick}>
    <span className="grow"><span className="cs-t">{title}</span>{sub && <span className="cs-s">{sub}</span>}</span>
    {on && <Icon name="checkCircle" className="tick" />}
  </button>
}
function Chips<T extends string | number>({ value, options, onChange }: { value: T | undefined; options: [T, string][]; onChange: (v: T | undefined) => void }) {
  return <div className="cs-chips">{options.map(([v, l]) => <button key={String(v)} className={'cs-chip' + (value === v ? ' on' : '')} aria-pressed={value === v} onClick={() => onChange(value === v ? undefined : v)}>{l}</button>)}</div>
}
function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="cs-field"><span>{label}</span>{children}</label>
}
const num = (s: string) => { const n = Number(String(s).replace(',', '.')); return s.trim() && Number.isFinite(n) ? n : undefined }

function Ask() {
  const nav = useNavigate()
  const loc = useLocation()
  const toast = useToast()
  const S = useStore((s: { bodyweight?: { d?: string; w?: number }[]; unit?: string }) => s)
  const params = new URLSearchParams(loc.search)
  const trainerId = params.get('trainer')
  const planId = params.get('plan')
  const [trainer, setTrainer] = useState<TrainerCard | null>(null)
  const [consent, setConsent] = useState<Consent | null>(null)
  const [scopes, setScopes] = useState<Scopes>(TRAINER_DEFAULTS as Scopes)
  const [step, setStep] = useState<Step>(0)
  const [f, setF] = useState<IntakeForm>(() => ({ weightKg: lastWeightKg(S), parq: {} }))
  const [withHistory, setWithHistory] = useState(true)
  const [agree, setAgree] = useState(false)
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  useEffect(() => {
    if (trainerId) getTrainer(trainerId).then(r => { setTrainer(r.trainer); setConsent(r.consent); setScopes(r.defaults) }).catch(e => toast(consultError(e)))
    else getMine().then(r => { setConsent(r.consent); setScopes(r.defaults) }).catch(e => toast(consultError(e)))
  }, [trainerId])
  const plan = useMemo(() => trainer?.plans.find(p => p.id === planId) || null, [trainer, planId])
  const set = <K extends keyof IntakeForm>(k: K, v: IntakeForm[K]) => setF(x => ({ ...x, [k]: v }))
  const parqDone = PARQ.every(q => typeof f.parq?.[q] === 'boolean')
  const steps = [t('Your goal'), t('Your routine'), t('Your health'), t('About you')]
  const canNext = step === 0 ? !!f.goal : step === 2 ? parqDone : true
  const send = () => {
    if (!consent) return
    setBusy(true)
    sendRequest({ trainerId, planId: plan?.id || null, form: f, scopes, withHistory, consent: { v: consent.v, hash: consent.hash }, lang: getLang() })
      .then(() => setSent(true)).catch(e => toast(consultError(e))).finally(() => setBusy(false))
  }
  if (sent) return <div className="cs">
    <div className="cs-card hero" style={{ justifyItems: 'center', textAlign: 'center' }}>
      <Icon name="checkCircle" />
      <span className="cs-mid">{t('Request sent')}</span>
      <span className="cs-sub">{trainer ? t('{0} gets your form now. You see the answer on the Personal page.', trainer.name) : t('Trainers can send you offers now. You see them on the Personal page and choose.')}</span>
    </div>
    <button className="cs-cta" onClick={() => nav('/personal', { replace: true })}>{t('Done')}</button>
  </div>
  if (trainerId && trainer && trainer.accepting === false) return <Navigate to={'/personal/t/' + encodeURIComponent(trainerId)} replace />
  return <div className="cs">
    <Back to={trainerId ? '/personal/t/' + encodeURIComponent(trainerId) : '/personal'} />
    <div className="cs-steps"><b>{trainer ? t('Request to {0}', trainer.name) : t('Ask for offers')}</b><span>{step + 1}/{steps.length}</span></div>
    {plan && <div className="cs-card"><span className="cs-eyebrow">{t('Plan')}</span><span className="cs-t">{plan.name} · {priceLine(plan)}</span></div>}
    <h2>{steps[step]}</h2>

    {step === 0 && <div className="cs-sec">
      <span className="cs-q">{t('What do you want most?')}</span>
      {GOALS.map(g => <Opt key={g} on={f.goal === g} title={goalLabel(g)} onClick={() => set('goal', g)} />)}
      <Field label={t('In your own words (optional)')}><textarea value={f.goalText || ''} onChange={e => set('goalText', e.target.value)} placeholder={t('Lose 8 kg by the summer, run 10 km, get back to football…')} /></Field>
      <span className="cs-q">{t('How long have you been training?')}</span>
      <Chips value={f.level} options={LEVELS.map(l => [l, levelLabel(l)] as [string, string])} onChange={v => set('level', v)} />
      <Field label={t('A sport you play (optional)')}><input value={f.sport || ''} onChange={e => set('sport', e.target.value)} /></Field>
    </div>}

    {step === 1 && <div className="cs-sec">
      <span className="cs-q">{t('Days a week you can train')}</span>
      <Chips value={f.days} options={[1, 2, 3, 4, 5, 6, 7].map(n => [n, String(n)] as [number, string])} onChange={v => set('days', v)} />
      <span className="cs-q">{t('Minutes a session')}</span>
      <Chips value={f.minutes} options={[30, 45, 60, 75, 90].map(n => [n, `${n} min`] as [number, string])} onChange={v => set('minutes', v)} />
      <span className="cs-q">{t('Where do you train?')}</span>
      {PLACES.map(p => <Opt key={p} on={f.place === p} title={placeLabel(p)} onClick={() => set('place', p)} />)}
      <Field label={t('Equipment you have')}><textarea value={f.equipment || ''} onChange={e => set('equipment', e.target.value)} placeholder={t('Full gym, a pair of dumbbells, resistance bands…')} /></Field>
      <div className="cs-two">
        <Field label={t('Sleep (hours a night)')}><input inputMode="numeric" value={f.sleep ?? ''} onChange={e => set('sleep', num(e.target.value))} /></Field>
        <Field label={t('Stress (1 to 5)')}><input inputMode="numeric" value={f.stress ?? ''} onChange={e => set('stress', num(e.target.value))} /></Field>
      </div>
    </div>}

    {step === 2 && <div className="cs-sec">
      <p className="cs-sub">{t('The PAR-Q: seven questions trainers ask before anyone starts. A yes does not stop you, it means a check with a doctor first.')}</p>
      <div className="cs-card" style={{ gap: 0 }}>{PARQ.map(q => <div key={q} className="cs-yn">
        <p>{parqQuestion(q)}</p>
        <span className="seg2">
          <button className={'cs-chip' + (f.parq?.[q] === false ? ' on' : '')} aria-pressed={f.parq?.[q] === false} onClick={() => set('parq', { ...f.parq, [q]: false })}>{t('No')}</button>
          <button className={'cs-chip' + (f.parq?.[q] === true ? ' on' : '')} aria-pressed={f.parq?.[q] === true} onClick={() => set('parq', { ...f.parq, [q]: true })}>{t('Yes')}</button>
        </span>
      </div>)}</div>
      {!parqDone && <p className="cs-sub">{t('Answer all seven to go on.')}</p>}
      <Field label={t('Injuries or pain')}><textarea value={f.injuries || ''} onChange={e => set('injuries', e.target.value)} placeholder={t('Right shoulder hurts on presses, knee surgery in 2022…')} /></Field>
      <Field label={t('Health conditions')}><input value={f.conditions || ''} onChange={e => set('conditions', e.target.value)} placeholder={t('Asthma, high blood pressure, diabetes…')} /></Field>
      <Field label={t('Medication')}><input value={f.meds || ''} onChange={e => set('meds', e.target.value)} /></Field>
    </div>}

    {step === 3 && <div className="cs-sec">
      <div className="cs-two">
        <Field label={t('Age')}><input inputMode="numeric" value={f.age ?? ''} onChange={e => set('age', num(e.target.value))} /></Field>
        <Field label={t('Sex')}><select value={f.sex || ''} onChange={e => set('sex', e.target.value || undefined)}><option value="">—</option><option value="f">{t('Female')}</option><option value="m">{t('Male')}</option><option value="x">{t('Other')}</option></select></Field>
      </div>
      <div className="cs-two">
        <Field label={t('Height (cm)')}><input inputMode="numeric" value={f.heightCm ?? ''} onChange={e => set('heightCm', num(e.target.value))} /></Field>
        <Field label={t('Weight (kg)')}><input inputMode="decimal" value={f.weightKg ?? ''} onChange={e => set('weightKg', num(e.target.value))} /></Field>
      </div>
      <Field label={t('Exercises you like')}><input value={f.likes || ''} onChange={e => set('likes', e.target.value)} /></Field>
      <Field label={t('Exercises you do not like')}><input value={f.dislikes || ''} onChange={e => set('dislikes', e.target.value)} /></Field>
      <Field label={trainer ? t('Message to {0}', trainer.name) : t('Message to trainers')}><textarea value={f.message || ''} onChange={e => set('message', e.target.value)} /></Field>
      <label className="cs-check"><input type="checkbox" checked={withHistory} onChange={e => setWithHistory(e.target.checked)} /><span>{t('Send a summary of my training in the app (workouts, body weight, best lifts)')}</span></label>
      <div className="cs-card">
        <h2>{t('When you start, they see')}</h2>
        {CATEGORY_IDS.map((cat: string) => {
          const opts = levelsFor(cat, 'apply') as string[]
          return <div key={cat} className="cs-row" style={{ justifyContent: 'space-between' }}>
            <span className="cs-s" style={{ color: 'var(--label)' }}>{categoryLabel(cat)}</span>
            <select aria-label={categoryLabel(cat)} value={scopes[cat] || 'off'} onChange={e => setScopes(s => ({ ...s, [cat]: e.target.value }))} style={{ background: 'none', color: 'var(--acc-ink)', border: 0, font: 'inherit', fontWeight: 600 }}>
              {opts.map(lv => <option key={lv} value={lv}>{shareLevelLabel(lv)}</option>)}
            </select>
          </div>
        })}
        <p className="cs-sub">{t('You can change this or disconnect any time under Trainer & gym.')}</p>
      </div>
      {consent && <p className="cs-consent">{consultConsentWords(consent)}</p>}
      <label className="cs-check"><input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} /><span>{t('I agree')}</span></label>
    </div>}

    <div className="cs-nav">
      {step > 0 ? <button className="cs-back" onClick={() => setStep((step - 1) as Step)}>{t('Back')}</button> : <span />}
      {step < 3 ? <button className="cs-cta" disabled={!canNext} onClick={() => setStep((step + 1) as Step)}>{t('Next')}</button>
        : <button className="cs-cta" disabled={busy || !agree || !consent} onClick={send}>{trainer ? t('Send request') : t('Publish on the board')}</button>}
    </div>
  </div>
}
