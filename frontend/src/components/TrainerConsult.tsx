// The trainer's side of the online consultancy (docs/TRAINERS.md, "Consultancy"), as tabs of the
// trainer dashboard (views/Trainer.jsx): requests with the member's whole intake form, offers,
// the money (month, late, recurring, six months, plans per client, expenses), and the public
// profile with plans and the Pix key. ProfileTab also serves as the sign-up for someone who is not
// a trainer yet. Everything fetched here is held in component state only.
import { useEffect, useMemo, useState, type CSSProperties, type JSX, type ReactNode } from 'react'
import { t } from '../lib/i18n.js'
import { useUI } from '../store/useUI.js'
import { useStore } from '../store/useStore.js'
import { fmtDaysAgo, todayISO } from '../lib/format.ts'
import { MOBILE, shareExport } from '../lib/mobile.js'
import { confirmSheet } from '../sheets.jsx'
import IconJs from './Icon.jsx'
import { exName } from '../lib/trainer-api.js'
import {
  getRequests, propose, withdrawOffer, acceptRequest, declineRequest, getClients, offerPlan, updatePlan, markCharge,
  getFinance, addEntry, removeEntry, getMe, saveMe, consultError, money, parseMoney, changePct, priceLine, monthShort, monthLong,
  dayShort, barHeights, financeCsv, goalLabel, levelLabel, placeLabel, sexLabel, specialtyLabel, parqQuestion, chargeStateLabel,
  subStatusLabel, formHeadline, initials, PARQ,
  type TrainerRequest, type Plan, type PlanKind, type Charge, type Entry, type FinanceSummary, type MyProfile, type Sub, type IntakeForm, type History,
} from '../lib/consult.ts'
import '../views/Consult.css'

const Icon = IconJs as unknown as (p: { name: string; className?: string }) => JSX.Element
type Toast = (msg: string) => void
type OpenSheet = (render: (close: () => void) => ReactNode, opts?: { kind?: string }) => void
const useToast = (): Toast => useUI((s: { toast: Toast }) => s.toast)
const useSheet = (): OpenSheet => useUI((s: { openSheet: OpenSheet }) => s.openSheet)

export function Avatar({ name, size }: { name: string; size?: 'lg' }) {
  return <span className={'cs-av' + (size ? ' ' + size : '')} aria-hidden="true">{initials(name)}</span>
}

/* ============================ requests ============================ */

function RequestRow({ r, onOpen }: { r: TrainerRequest; onOpen: () => void }) {
  const who = r.member?.name || t('Anonymous member')
  return <button className="cs-li" onClick={onOpen}>
    <Avatar name={r.member?.name || '?'} />
    <span className="grow">
      <span className="cs-t">{who}</span>
      <span className="cs-s">{formHeadline(r.form) || t('No details given')}</span>
      <span className="cs-chips" style={{ gap: 6 }}>
        {r.status === 'open' && <span className="cs-pill acc">{t('New')}</span>}
        {r.status !== 'open' && <span className={'cs-pill' + (r.won ? ' good' : '')}>{r.won ? t('Your client') : r.status === 'accepted' ? t('Chose someone else') : t('Closed')}</span>}
        {r.parq && <span className="cs-pill warn">{t('PAR-Q: ask for a doctor’s note')}</span>}
        {r.plan && <span className="cs-pill">{r.plan.name} · {priceLine(r.plan)}</span>}
        {r.mine && r.mine.status === 'open' && <span className="cs-pill info">{t('Your offer: {0}', priceLine(r.mine))}</span>}
        {r.board && r.offers > 0 && <span className="cs-pill">{t('{0} offers', r.offers)}</span>}
      </span>
    </span>
    <span className="cs-s">{fmtDaysAgo(new Date(r.created).toISOString().slice(0, 10), todayISO())}</span>
  </button>
}

export function RequestsTab({ onCount }: { onCount?: (n: number) => void }) {
  const toast = useToast()
  const openSheet = useSheet()
  const [data, setData] = useState<Awaited<ReturnType<typeof getRequests>> | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [tab, setTab] = useState<'direct' | 'board' | 'closed'>('direct')
  const load = () => getRequests().then(d => { setData(d); setErr(null); onCount?.(d.direct.filter(r => r.status === 'open').length) }).catch(e => setErr(consultError(e)))
  useEffect(() => { load() }, [])
  if (err) return <p className="cs-empty" role="alert">{err}</p>
  if (!data) return <p className="cs-sub">{t('Loading…')}</p>
  const list = data[tab]
  const open = (r: TrainerRequest) => openSheet(close => <RequestSheet r={r} plans={data.plans} close={close} done={() => { close(); load() }} toast={toast} />)
  return <div className="cs">
    <div className="cs-chips" role="tablist">
      {([['direct', t('For me'), data.direct.filter(r => r.status === 'open').length], ['board', t('Open board'), data.board.length], ['closed', t('Closed'), 0]] as const).map(([k, label, n]) =>
        <button key={k} role="tab" aria-selected={tab === k} className={'cs-chip' + (tab === k ? ' on' : '')} onClick={() => setTab(k)}>{label}{n > 0 && <span className="badge">{n}</span>}</button>)}
    </div>
    {tab === 'board' && <p className="cs-sub">{t('People who did not pick a trainer yet. You see their form without their name. Send an offer; if they choose you, you are connected.')}</p>}
    {list.length ? <div className="cs-list">{list.map(r => <RequestRow key={r.id} r={r} onOpen={() => open(r)} />)}</div>
      : <p className="cs-empty">{tab === 'direct' ? t('No requests yet. Fill in your profile and plans so people find you.') : tab === 'board' ? t('Nobody on the board right now.') : t('Nothing here yet.')}</p>}
  </div>
}

function Kv({ rows }: { rows: [string, ReactNode][] }) {
  const shown = rows.filter(([, v]) => v !== '' && v != null && v !== false)
  if (!shown.length) return null
  return <dl className="cs-kv">{shown.map(([k, v]) => [<dt key={k + 'k'}>{k}</dt>, <dd key={k + 'v'}>{v}</dd>])}</dl>
}

/** The intake form and the training summary, read-only: what a trainer needs before saying yes. */
export function FormView({ form: f, history: h }: { form: IntakeForm; history: History | null }) {
  const yes = PARQ.filter(q => f.parq?.[q] === true)
  return <>
    {yes.length > 0 && <div className="cs-note"><Icon name="warning" /><div><b>{t('PAR-Q: {0} yes', yes.length)}</b><br />{t('Ask for a doctor’s clearance before training.')}<ul style={{ margin: '6px 0 0', paddingInlineStart: 18 }}>{yes.map(q => <li key={q}>{parqQuestion(q)}</li>)}</ul></div></div>}
    <div className="cs-card"><span className="cs-eyebrow">{t('Goal')}</span>
      {f.goal && <span className="cs-mid">{goalLabel(f.goal)}</span>}
      <Kv rows={[[t('In their words'), f.goalText], [t('Level'), levelLabel(f.level)], [t('Sport'), f.sport]]} /></div>
    <div className="cs-card"><h2>{t('Routine')}</h2>
      <Kv rows={[[t('Days a week'), f.days], [t('Minutes a session'), f.minutes], [t('Where'), placeLabel(f.place)], [t('Equipment'), f.equipment], [t('Sleep'), f.sleep ? t('{0} h a night', f.sleep) : ''], [t('Stress'), f.stress ? `${f.stress}/5` : '']]} /></div>
    <div className="cs-card"><h2>{t('Health')}</h2>
      <Kv rows={[[t('Injuries or pain'), f.injuries], [t('Conditions'), f.conditions], [t('Medication'), f.meds], [t('PAR-Q'), f.parq && Object.keys(f.parq).length ? (yes.length ? t('{0} yes', yes.length) : t('All no')) : '']]} />
      {!f.injuries && !f.conditions && !f.meds && !(f.parq && Object.keys(f.parq).length) && <p className="cs-sub">{t('Nothing filled in.')}</p>}</div>
    <div className="cs-card"><h2>{t('About')}</h2>
      <Kv rows={[[t('Age'), f.age ? t('{0} years', f.age) : ''], [t('Sex'), sexLabel(f.sex)], [t('Height'), f.heightCm ? `${f.heightCm} cm` : ''], [t('Weight'), f.weightKg ? `${f.weightKg} kg` : ''], [t('Likes'), f.likes], [t('Does not like'), f.dislikes]]} /></div>
    {f.message && <div className="cs-card"><h2>{t('Message')}</h2><p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{f.message}</p></div>}
    {h && <div className="cs-card"><h2>{t('Training so far')}<span className="cs-s">{t('from the app')}</span></h2>
      <Kv rows={[[t('Workouts logged'), String(h.sessions)], [t('Last workout'), h.lastWorkout ? fmtDaysAgo(h.lastWorkout, h.at) : t('No workout yet')], [t('Sessions a week'), String(h.perWeek)], [t('Streak'), h.streak ? t('{0} wk streak', h.streak) : ''],
        [t('Body weight'), h.weight ? `${h.weight.last} ${h.unit}${h.weight.delta != null ? ` (${h.weight.delta > 0 ? '+' : ''}${h.weight.delta} ${t('in {0} days', h.weight.days)})` : ''}` : '']]} />
      {h.lifts.length > 0 && <div className="cs-list">{h.lifts.map(l => <div key={l.id} className="cs-li"><span className="grow"><span className="cs-t">{exName(l.id, h.customEx)}</span><span className="cs-s">{t('Estimated 1RM')}</span></span><span className="amt">{l.e1rm} {h.unit}</span></div>)}</div>}
    </div>}
  </>
}

function OfferForm({ plans, initial, onSend, busy }: { plans: Plan[]; initial?: { planId?: string | null; name?: string; kind?: PlanKind; priceCents?: number }; onSend: (o: { planId: string | null; name: string; kind: PlanKind; priceCents: number; message: string }) => void; busy: boolean }) {
  const [planId, setPlanId] = useState<string | null>(initial?.planId ?? plans[0]?.id ?? null)
  const plan = plans.find(p => p.id === planId) || null
  const [name, setName] = useState(initial?.name || '')
  const [kind, setKind] = useState<PlanKind>(initial?.kind || 'monthly')
  const [price, setPrice] = useState(initial?.priceCents ? (initial.priceCents / 100).toFixed(2).replace('.', ',') : '')
  const [message, setMessage] = useState('')
  const cents = plan ? plan.priceCents : parseMoney(price)
  return <div className="cs-sheet">
    {plans.length > 0 && <div className="cs-chips">
      {plans.map(p => <button key={p.id} className={'cs-chip' + (planId === p.id ? ' on' : '')} onClick={() => setPlanId(p.id)}>{p.name} · {priceLine(p)}</button>)}
      <button className={'cs-chip' + (!planId ? ' on' : '')} onClick={() => setPlanId(null)}>{t('Other price')}</button>
    </div>}
    {!plan && <>
      <label className="cs-field"><span>{t('Plan name')}</span><input value={name} onChange={e => setName(e.target.value)} placeholder={t('Online consultancy')} /></label>
      <div className="cs-two">
        <label className="cs-field"><span>{t('Price (R$)')}</span><input inputMode="decimal" value={price} onChange={e => setPrice(e.target.value)} placeholder="199,90" /></label>
        <label className="cs-field"><span>{t('Charged')}</span><select value={kind} onChange={e => setKind(e.target.value as PlanKind)}><option value="monthly">{t('Every month')}</option><option value="once">{t('Once')}</option></select></label>
      </div>
    </>}
    <label className="cs-field"><span>{t('Message')}</span><textarea value={message} onChange={e => setMessage(e.target.value)} placeholder={t('How you would work with them, what is included…')} /></label>
    <button className="cs-cta" disabled={busy || cents == null || (!plan && !name.trim())} onClick={() => cents != null && onSend({ planId: plan?.id || null, name: plan?.name || name.trim(), kind: plan?.kind || kind, priceCents: cents, message })}>
      {t('Send offer')}{cents != null ? ' · ' + money(cents) : ''}
    </button>
  </div>
}

function RequestSheet({ r, plans, close, done, toast }: { r: TrainerRequest; plans: Plan[]; close: () => void; done: () => void; toast: Toast }) {
  const [busy, setBusy] = useState(false)
  const [offering, setOffering] = useState(false)
  const run = (p: Promise<unknown>, ok: string) => { setBusy(true); p.then(() => { toast(ok); done() }).catch(e => toast(consultError(e))).finally(() => setBusy(false)) }
  const who = r.member?.name || t('Anonymous member')
  const open = r.status === 'open'
  return <div className="cs cs-sheet">
    <div className="cs-row"><Avatar name={r.member?.name || '?'} /><div className="grow"><span className="cs-t">{who}</span><span className="cs-s">{r.board ? t('On the open board') : t('Asked you directly')} · {fmtDaysAgo(new Date(r.created).toISOString().slice(0, 10), todayISO())}</span></div></div>
    {r.plan && <div className="cs-card hero"><span className="cs-eyebrow">{t('Wants this plan')}</span><span className="cs-mid">{r.plan.name}</span><span className="cs-sub">{priceLine(r.plan)}</span></div>}
    <FormView form={r.form} history={r.history} />
    {open && !offering && <div className="cs-sec">
      {r.plan && !r.board && <button className="cs-cta" disabled={busy} onClick={() => run(acceptRequest(r.id), t('{0} is your client now', who))}>{t('Accept and start')}</button>}
      <button className={'cs-cta' + (r.plan && !r.board ? ' ghost' : '')} disabled={busy} onClick={() => setOffering(true)}>{r.mine?.status === 'open' ? t('Change my offer') : t('Send an offer')}</button>
      {r.mine?.status === 'open' && <button className="cs-cta ghost" disabled={busy} onClick={() => run(withdrawOffer(r.id), t('Offer withdrawn'))}>{t('Withdraw my offer')}</button>}
      {!r.board && <button className="cs-back" disabled={busy} onClick={() => confirmSheet({ title: t('Turn down this request?'), message: t('They will see it was declined.'), confirmText: t('Decline'), danger: true, onConfirm: () => run(declineRequest(r.id), t('Declined')) })}>{t('Decline')}</button>}
    </div>}
    {open && offering && <OfferForm plans={plans} busy={busy} initial={r.mine || undefined} onSend={o => run(propose({ id: r.id, ...o }), t('Offer sent'))} />}
    <button className="cs-back" onClick={close}>{t('Close')}</button>
  </div>
}

/* ============================ money ============================ */

function Tile({ k, v, n, tone }: { k: string; v: string; n?: string; tone?: 'bad' | 'good' }) {
  return <div className={'cs-tile' + (tone ? ' ' + tone : '')}><span className="k">{k}</span><span className="v">{v}</span>{n && <span className="n">{n}</span>}</div>
}

function Chart({ s }: { s: FinanceSummary }) {
  const h = barHeights(s.series)
  return <figure className="cs-card" style={{ margin: 0 }}>
    <h2>{t('Last {0} months', s.series.length)}</h2>
    <div className="cs-chart" style={{ ['--n' as string]: s.series.length } as CSSProperties} aria-hidden="true">
      {s.series.map((m, i) => <div key={m.period} className={'cs-bar' + (i === s.series.length - 1 ? ' cur' : '')}>
        <div className="cols"><i className="r" style={{ height: `${Math.round((h[i]?.received || 0) * 100)}%` }} /><i className="e" style={{ height: `${Math.round((h[i]?.expenses || 0) * 100)}%` }} /></div>
        <span className="m">{monthShort(m.period)}</span>
      </div>)}
    </div>
    <div className="cs-legend"><span><i style={{ background: 'var(--acc)' }} />{t('Received')}</span><span><i style={{ background: 'color-mix(in srgb, var(--label) 22%, transparent)' }} />{t('Expenses')}</span></div>
    <table className="vh"><caption>{t('Received and expenses per month')}</caption><tbody>{s.series.map(m => <tr key={m.period}><th>{monthLong(m.period)}</th><td>{money(m.received)}</td><td>{money(m.expenses)}</td></tr>)}</tbody></table>
  </figure>
}

function ChargeRow({ c, onTap }: { c: Charge; onTap?: () => void }) {
  const tone = c.state === 'paid' ? 'good' : c.state === 'late' ? 'bad' : c.state === 'claimed' ? 'info' : c.state === 'waived' ? '' : 'warn'
  const inner = <>
    <span className="grow"><span className="cs-t">{c.member || c.trainer?.name || c.name}</span><span className="cs-s">{c.name} · {t('due {0}', dayShort(c.dueDate))}</span></span>
    <span style={{ display: 'grid', justifyItems: 'end', gap: 4 }}><span className="amt">{money(c.amountCents)}</span><span className={'cs-pill ' + tone}>{chargeStateLabel(c.state)}</span></span>
  </>
  return onTap ? <button className="cs-li" onClick={onTap}>{inner}</button> : <div className="cs-li">{inner}</div>
}

function MarkSheet({ c, close, done, toast }: { c: Charge; close: () => void; done: () => void; toast: Toast }) {
  const [method, setMethod] = useState('pix')
  const go = (status: 'paid' | 'open' | 'waived') => markCharge(c.id, status, method).then(() => { toast(status === 'paid' ? t('Marked as paid') : status === 'waived' ? t('Waived') : t('Open again')); close(); done() }).catch(e => toast(consultError(e)))
  return <div className="cs-sheet">
    <h3>{c.member} · {money(c.amountCents)}</h3>
    <p className="cs-sub">{c.name} · {monthLong(c.period)} · {chargeStateLabel(c.state)}</p>
    {c.state !== 'paid' && <>
      <div className="cs-chips">{[['pix', 'Pix'], ['cash', t('Cash')], ['card', t('Card')], ['transfer', t('Bank transfer')], ['other', t('Other')]].map(([k, l]) => <button key={k} className={'cs-chip' + (method === k ? ' on' : '')} onClick={() => setMethod(k!)}>{l}</button>)}</div>
      <button className="cs-cta" onClick={() => go('paid')}>{t('Mark as paid')}</button>
      <button className="cs-cta ghost" onClick={() => go('waived')}>{t('Waive this month')}</button>
    </>}
    {(c.state === 'paid' || c.state === 'waived' || c.state === 'claimed') && <button className="cs-cta ghost" onClick={() => go('open')}>{t('Open again')}</button>}
  </div>
}

function EntrySheet({ close, done, toast }: { close: () => void; done: () => void; toast: Toast }) {
  const [kind, setKind] = useState<'expense' | 'income'>('expense')
  const [amount, setAmount] = useState('')
  const [label, setLabel] = useState('')
  const [date, setDate] = useState(todayISO())
  const cents = parseMoney(amount)
  return <div className="cs-sheet">
    <h3>{t('New entry')}</h3>
    <div className="cs-chips"><button className={'cs-chip' + (kind === 'expense' ? ' on' : '')} onClick={() => setKind('expense')}>{t('Expense')}</button><button className={'cs-chip' + (kind === 'income' ? ' on' : '')} onClick={() => setKind('income')}>{t('Other income')}</button></div>
    <label className="cs-field"><span>{t('Description')}</span><input value={label} onChange={e => setLabel(e.target.value)} placeholder={kind === 'expense' ? t('Gym rent, CREF fee, ads…') : t('In-person session, assessment…')} /></label>
    <div className="cs-two">
      <label className="cs-field"><span>{t('Amount (R$)')}</span><input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} placeholder="0,00" /></label>
      <label className="cs-field"><span>{t('Date')}</span><input type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
    </div>
    <button className="cs-cta" disabled={!cents} onClick={() => cents && addEntry({ kind, amountCents: cents, label, date }).then(() => { toast(t('Saved')); close(); done() }).catch(e => toast(consultError(e)))}>{t('Save')}</button>
  </div>
}

function PlanEditSheet({ s, member, close, done, toast }: { s: Sub; member: string; close: () => void; done: () => void; toast: Toast }) {
  const [price, setPrice] = useState((s.priceCents / 100).toFixed(2).replace('.', ','))
  const [day, setDay] = useState(String(s.dueDay))
  const go = (patch: { priceCents?: number; dueDay?: number; status?: string }, ok: string) => updatePlan({ id: s.id, ...patch }).then(() => { toast(ok); close(); done() }).catch(e => toast(consultError(e)))
  const cents = parseMoney(price)
  return <div className="cs-sheet">
    <h3>{member} · {s.name}</h3>
    <p className="cs-sub">{subStatusLabel(s.status)} · {t('since {0}', dayShort(s.start))}</p>
    <div className="cs-two">
      <label className="cs-field"><span>{t('Price (R$)')}</span><input inputMode="decimal" value={price} onChange={e => setPrice(e.target.value)} /></label>
      {s.kind === 'monthly' && <label className="cs-field"><span>{t('Due day')}</span><input inputMode="numeric" value={day} onChange={e => setDay(e.target.value.replace(/\D/g, '').slice(0, 2))} /></label>}
    </div>
    <p className="cs-sub">{t('A new price counts from the next charge.')}</p>
    <button className="cs-cta" disabled={cents == null} onClick={() => go({ priceCents: cents ?? undefined, dueDay: Number(day) || undefined }, t('Saved'))}>{t('Save')}</button>
    {s.status === 'active' && <button className="cs-cta ghost" onClick={() => go({ status: 'paused' }, t('Paused. No charges until you resume.'))}>{t('Pause charges')}</button>}
    {s.status === 'paused' && <button className="cs-cta ghost" onClick={() => go({ status: 'active' }, t('Resumed'))}>{t('Resume charges')}</button>}
    <button className="cs-back" onClick={() => confirmSheet({ title: t('End this plan?'), message: t('No more charges. You stay connected until one of you disconnects.'), confirmText: t('End plan'), danger: true, onConfirm: () => go({ status: 'ended' }, t('Plan ended')) })}>{t('End plan')}</button>
  </div>
}

function OfferPlanSheet({ connected, plans, close, done, toast }: { connected: { id: string; name: string }[]; plans: Plan[]; close: () => void; done: () => void; toast: Toast }) {
  const [who, setWho] = useState(connected[0]?.id || '')
  const [busy, setBusy] = useState(false)
  if (!connected.length) return <div className="cs-sheet"><h3>{t('Offer a plan')}</h3><p className="cs-sub">{t('Connect with someone first: by a request, or with your invite code on the Members tab.')}</p></div>
  return <div className="cs-sheet">
    <h3>{t('Offer a plan')}</h3>
    <div className="cs-chips">{connected.map(m => <button key={m.id} className={'cs-chip' + (who === m.id ? ' on' : '')} onClick={() => setWho(m.id)}>{m.name}</button>)}</div>
    <p className="cs-sub">{t('They accept the price in the app before the first charge.')}</p>
    <OfferForm plans={plans} busy={busy} onSend={o => { setBusy(true); offerPlan({ memberId: who, name: o.name, kind: o.kind, priceCents: o.priceCents }).then(() => { toast(t('Offer sent')); close(); done() }).catch(e => toast(consultError(e))).finally(() => setBusy(false)) }} />
  </div>
}

function downloadCsv(csv: string, name: string) {
  if (MOBILE) { shareExport(csv, name); return }
  const url = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export function FinanceTab() {
  const toast = useToast()
  const openSheet = useSheet()
  const [fin, setFin] = useState<Awaited<ReturnType<typeof getFinance>> | null>(null)
  const [cl, setCl] = useState<Awaited<ReturnType<typeof getClients>> | null>(null)
  const [plans, setPlans] = useState<Plan[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [show, setShow] = useState<'todo' | 'all'>('todo')
  const load = () => Promise.all([getFinance(6), getClients(), getMe().catch(() => null)])
    .then(([f, c, me]) => { setFin(f); setCl(c); setPlans((me?.profile?.plans || []).filter(p => p.active !== false)); setErr(null) })
    .catch(e => setErr(consultError(e)))
  useEffect(() => { load() }, [])
  if (err) return <p className="cs-empty" role="alert">{err}</p>
  if (!fin || !cl) return <p className="cs-sub">{t('Loading…')}</p>
  const s = fin.summary
  const pct = changePct(s.receivedCents, s.receivedBeforeCents)
  const todo = fin.charges.filter(c => c.state === 'late' || c.state === 'claimed' || c.state === 'open')
  const claimed = fin.charges.filter(c => c.state === 'claimed')
  const shown = show === 'todo' ? todo : fin.charges.slice(0, 60)
  const mark = (c: Charge) => openSheet(close => <MarkSheet c={c} close={close} done={load} toast={toast} />)
  const active = cl.clients.filter(c => c.subs.some(x => x.status !== 'ended'))
  return <div className="cs">
    <div className="cs-card hero">
      <span className="cs-eyebrow">{t('Received in {0}', monthLong(s.period))}</span>
      <span className="cs-big">{money(s.receivedCents)}</span>
      <span className="cs-sub">
        {pct != null && <span className={'cs-delta ' + (pct >= 0 ? 'up' : 'down')}>{pct >= 0 ? '+' : ''}{pct}% </span>}
        {t('Profit {0} after {1} of expenses', money(s.profitCents), money(s.expensesCents))}
      </span>
    </div>
    <div className="cs-tiles">
      <Tile k={t('To receive')} v={money(s.toReceiveCents)} />
      <Tile k={t('Late')} v={money(s.lateCents)} n={t('{0} charges', s.lateCount)} tone={s.lateCount ? 'bad' : undefined} />
      <Tile k={t('Monthly recurring')} v={money(s.mrrCents)} n={t('next month, if nobody leaves')} tone="good" />
      <Tile k={t('Active clients')} v={String(s.clients)} n={s.churn30 ? t('{0} left in 30 days', s.churn30) : t('nobody left in 30 days')} />
      <Tile k={t('Average ticket')} v={money(s.avgTicketCents)} n={t('per month')} />
      <Tile k={t('Since the start')} v={money(s.allTimeCents)} n={t('received in the app')} />
    </div>
    {claimed.length > 0 && <div className="cs-sec"><h2>{t('Paid, to confirm')}</h2>
      <p className="cs-sub">{t('They say they paid. Check your bank and confirm.')}</p>
      <div className="cs-list">{claimed.map(c => <div key={c.id} className="cs-li">
        <span className="grow"><span className="cs-t">{c.member}</span><span className="cs-s">{c.name} · {money(c.amountCents)}</span></span>
        <button className="cs-cta small" onClick={() => markCharge(c.id, 'paid', 'pix').then(() => { toast(t('Marked as paid')); load() }).catch(e => toast(consultError(e)))}>{t('Confirm')}</button>
      </div>)}</div></div>}
    <Chart s={s} />
    <div className="cs-sec">
      <h2>{t('Charges')}<span className="cs-chips"><button className={'cs-chip' + (show === 'todo' ? ' on' : '')} onClick={() => setShow('todo')}>{t('To receive')}</button><button className={'cs-chip' + (show === 'all' ? ' on' : '')} onClick={() => setShow('all')}>{t('All')}</button></span></h2>
      {shown.length ? <div className="cs-list">{shown.map(c => <ChargeRow key={c.id} c={c} onTap={() => mark(c)} />)}</div> : <p className="cs-empty">{show === 'todo' ? t('Nothing to receive. All paid.') : t('No charges yet.')}</p>}
    </div>
    <div className="cs-sec">
      <h2>{t('Clients and plans')}<button className="cs-cta small ghost" onClick={() => openSheet(close => <OfferPlanSheet connected={cl.connected.filter(m => !active.some(a => a.member.id === m.id))} plans={plans} close={close} done={load} toast={toast} />)}>{t('Offer a plan')}</button></h2>
      {active.length ? <div className="cs-list">{active.map(c => c.subs.filter(x => x.status !== 'ended').map(x => {
        const late = c.charges.filter(ch => ch.state === 'late').length
        return <button key={x.id} className="cs-li" onClick={() => openSheet(close => <PlanEditSheet s={x} member={c.member.name} close={close} done={load} toast={toast} />)}>
          <Avatar name={c.member.name} />
          <span className="grow"><span className="cs-t">{c.member.name}</span><span className="cs-s">{x.name} · {priceLine(x)}{x.kind === 'monthly' ? ' · ' + t('due on the {0}th', x.dueDay) : ''}</span></span>
          <span className={'cs-pill ' + (late ? 'bad' : x.status === 'active' ? 'good' : 'warn')}>{late ? t('{0} late', late) : subStatusLabel(x.status)}</span>
        </button>
      }))}</div> : <p className="cs-empty">{t('No paying clients yet. Accept a request or offer a plan to someone connected.')}</p>}
    </div>
    {s.byPlan.length > 1 && <div className="cs-sec"><h2>{t('By plan')}</h2><div className="cs-list">{s.byPlan.map(b => <div key={b.name} className="cs-li"><span className="grow"><span className="cs-t">{b.name}</span><span className="cs-s">{t('{0} clients', b.clients)}</span></span><span className="amt">{money(b.monthlyCents)}</span></div>)}</div></div>}
    <div className="cs-sec">
      <h2>{t('Expenses and other income')}<button className="cs-cta small ghost" onClick={() => openSheet(close => <EntrySheet close={close} done={load} toast={toast} />)}>{t('Add')}</button></h2>
      {fin.entries.length ? <div className="cs-list">{fin.entries.slice(0, 30).map((e: Entry) => <button key={e.id} className="cs-li" onClick={() => confirmSheet({ title: t('Remove this entry?'), message: `${e.label || ''} ${money(e.amountCents)}`, confirmText: t('Remove'), danger: true, onConfirm: () => removeEntry(e.id).then(load).catch(x => toast(consultError(x))) })}>
        <span className="grow"><span className="cs-t">{e.label || (e.kind === 'expense' ? t('Expense') : t('Income'))}</span><span className="cs-s">{dayShort(e.date)}</span></span>
        <span className="amt" style={{ color: e.kind === 'expense' ? 'var(--red)' : 'var(--green)' }}>{e.kind === 'expense' ? '−' : '+'}{money(e.amountCents)}</span>
      </button>)}</div> : <p className="cs-empty">{t('Add your expenses (rent, CREF fee, ads) to see your real profit.')}</p>}
    </div>
    <button className="cs-cta ghost" onClick={() => downloadCsv(financeCsv(fin.charges, fin.entries), `financas-${fin.today}.csv`)}><Icon name="download" />{t('Export as spreadsheet (CSV)')}</button>
  </div>
}

/* ============================ profile ============================ */

const SPECS = ['hypertrophy', 'weight-loss', 'strength', 'conditioning', 'running', 'functional', 'rehab', 'seniors', 'women', 'pregnancy', 'sports', 'mobility', 'calisthenics', 'powerlifting']
type PlanDraft = { id?: string; name: string; kind: PlanKind; price: string; desc: string }

export function ProfileTab({ signup, onSaved }: { signup?: boolean; onSaved?: (fresh: boolean) => void }) {
  const toast = useToast()
  const user = useStore((s: { user: { name?: string } | null }) => s.user)
  const [loaded, setLoaded] = useState(false)
  const [can, setCan] = useState(true)
  const [p, setP] = useState<Partial<MyProfile>>({ online: true, inPerson: false, listed: true, accepting: true, specialties: [] })
  const [plans, setPlans] = useState<PlanDraft[]>([{ name: t('Online consultancy'), kind: 'monthly', price: '', desc: '' }])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    getMe().then(d => {
      setCan(d.canSignUp)
      if (d.profile) {
        setP(d.profile)
        if (d.profile.plans.length) setPlans(d.profile.plans.filter(x => x.active !== false).map(x => ({ id: x.id, name: x.name, kind: x.kind, price: (x.priceCents / 100).toFixed(2).replace('.', ','), desc: x.desc || '' })))
      } else setP(x => ({ ...x, name: user?.name || '' }))
    }).catch(e => toast(consultError(e))).finally(() => setLoaded(true))
  }, [])
  const set = (k: keyof MyProfile, v: unknown) => setP(x => ({ ...x, [k]: v }))
  const setPlan = (i: number, patch: Partial<PlanDraft>) => setPlans(ps => ps.map((x, j) => (j === i ? { ...x, ...patch } : x)))
  const ready = plans.every(x => x.name.trim() && parseMoney(x.price) != null)
  const save = () => {
    setBusy(true)
    saveMe({ ...p, plans: plans.map(x => ({ id: x.id || '', name: x.name, kind: x.kind, priceCents: parseMoney(x.price) ?? 0, desc: x.desc, active: true })) })
      .then(r => { toast(r.fresh ? t('Welcome! Your profile is live.') : t('Saved')); onSaved?.(r.fresh) })
      .catch(e => toast(consultError(e))).finally(() => setBusy(false))
  }
  if (!loaded) return <p className="cs-sub">{t('Loading…')}</p>
  if (signup && !can) return <div className="cs-card"><h2>{t('Become a trainer')}</h2><p className="cs-sub">{t('On this server only the admin can make someone a trainer.')}</p></div>
  return <div className="cs">
    {signup && <div className="cs-card hero">
      <span className="cs-eyebrow">{t('For personal trainers')}</span>
      <span className="cs-mid">{t('Train people online, in the app')}</span>
      <span className="cs-sub">{t('Get workout requests with the full intake form, send your plans, charge monthly by Pix and see what you earn. Your clients keep training in the app they already use.')}</span>
    </div>}
    <div className="cs-sec">
      <h2>{t('Your profile')}</h2>
      <label className="cs-field"><span>{t('Name shown to clients')}</span><input value={p.name || ''} onChange={e => set('name', e.target.value)} /></label>
      <div className="cs-two">
        <label className="cs-field"><span>CREF</span><input value={p.cref || ''} onChange={e => set('cref', e.target.value)} placeholder="000000-G/SP" /></label>
        <label className="cs-field"><span>{t('City')}</span><input value={p.city || ''} onChange={e => set('city', e.target.value)} /></label>
      </div>
      <label className="cs-field"><span>{t('About you')}</span><textarea value={p.bio || ''} onChange={e => set('bio', e.target.value)} placeholder={t('Your training, your method, who you help best…')} /></label>
      <div className="cs-chips">
        <button className={'cs-chip' + (p.online ? ' on' : '')} onClick={() => set('online', !p.online)}>{t('Online')}</button>
        <button className={'cs-chip' + (p.inPerson ? ' on' : '')} onClick={() => set('inPerson', !p.inPerson)}>{t('In person')}</button>
      </div>
    </div>
    <div className="cs-sec">
      <h2>{t('Specialties')}</h2>
      <div className="cs-chips">{SPECS.map(s => { const on = (p.specialties || []).includes(s); return <button key={s} className={'cs-chip' + (on ? ' on' : '')} aria-pressed={on} onClick={() => set('specialties', on ? (p.specialties || []).filter(x => x !== s) : [...(p.specialties || []), s])}>{specialtyLabel(s)}</button> })}</div>
    </div>
    <div className="cs-sec">
      <h2>{t('Plans and prices')}<button className="cs-cta small ghost" onClick={() => setPlans(ps => [...ps, { name: '', kind: 'monthly', price: '', desc: '' }])}>{t('Add')}</button></h2>
      {plans.map((x, i) => <div key={x.id || i} className="cs-card">
        <label className="cs-field"><span>{t('Plan name')}</span><input value={x.name} onChange={e => setPlan(i, { name: e.target.value })} placeholder={t('Online consultancy')} /></label>
        <div className="cs-two">
          <label className="cs-field"><span>{t('Price (R$)')}</span><input inputMode="decimal" value={x.price} onChange={e => setPlan(i, { price: e.target.value })} placeholder="199,90" /></label>
          <label className="cs-field"><span>{t('Charged')}</span><select value={x.kind} onChange={e => setPlan(i, { kind: e.target.value as PlanKind })}><option value="monthly">{t('Every month')}</option><option value="once">{t('Once')}</option></select></label>
        </div>
        <label className="cs-field"><span>{t('What is included')}</span><input value={x.desc} onChange={e => setPlan(i, { desc: e.target.value })} placeholder={t('Plan every 4 weeks, weekly check-in, chat…')} /></label>
        {plans.length > 1 && <button className="cs-back" onClick={() => setPlans(ps => ps.filter((_, j) => j !== i))}>{t('Remove plan')}</button>}
      </div>)}
    </div>
    <div className="cs-sec">
      <h2>{t('Receiving by Pix')}</h2>
      <p className="cs-sub">{t('Each charge gets a Pix code for its amount, straight to your key. The app never holds the money.')}</p>
      <label className="cs-field"><span>{t('Pix key')}</span><input value={p.pixKey || ''} onChange={e => set('pixKey', e.target.value)} placeholder={t('CPF, CNPJ, phone, e-mail or random key')} /></label>
      <div className="cs-two">
        <label className="cs-field"><span>{t('Name on the account')}</span><input value={p.pixName || ''} onChange={e => set('pixName', e.target.value)} /></label>
        <label className="cs-field"><span>{t('City of the account')}</span><input value={p.pixCity || ''} onChange={e => set('pixCity', e.target.value)} /></label>
      </div>
    </div>
    <div className="cs-sec">
      <div className="cs-chips">
        <button className={'cs-chip' + (p.accepting !== false ? ' on' : '')} onClick={() => set('accepting', p.accepting === false)}>{t('Taking new clients')}</button>
        <button className={'cs-chip' + (p.listed !== false ? ' on' : '')} onClick={() => set('listed', p.listed === false)}>{t('Show me in the search')}</button>
      </div>
    </div>
    <button className="cs-cta" disabled={busy || !ready} onClick={save}>{signup ? t('Create my trainer profile') : t('Save profile')}</button>
    {!ready && <p className="cs-sub">{t('Each plan needs a name and a price.')}</p>}
  </div>
}

/** The tab bar on top of the trainer dashboard. */
export function TrainerTabs({ tab, onTab, requests }: { tab: string; onTab: (t: string) => void; requests: number }) {
  const tabs = useMemo(() => [['members', t('Members')], ['requests', t('Requests')], ['money', t('Money')], ['profile', t('Profile')]], [])
  return <div className="cs-tabs" role="tablist">
    {tabs.map(([k, label]) => <button key={k} role="tab" aria-selected={tab === k} className={'cs-chip' + (tab === k ? ' on' : '')} onClick={() => onTab(k!)}>{label}{k === 'requests' && requests > 0 && <span className="badge">{requests}</span>}</button>)}
  </div>
}

