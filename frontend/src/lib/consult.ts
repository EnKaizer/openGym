// Online consultancy with a personal trainer (docs/TRAINERS.md, "Consultancy"): the API calls and
// the pure helpers its screens render with. The member side lives in views/Personal.tsx, the
// trainer side in components/TrainerConsult.tsx (tabs of the trainer dashboard). Money is whole
// cents of BRL, as the server keeps it; nothing here is stored, it lives in screen state.
import { api } from './api.js'
import { t, dateLocale } from './i18n.js'

/* ---------- shapes the server answers with ---------- */
export type PlanKind = 'monthly' | 'once'
export interface Plan { id: string; name: string; kind: PlanKind; priceCents: number; desc?: string; active?: boolean }
export interface TrainerCard {
  id: string; name: string; cref?: string; city?: string; online?: boolean; inPerson?: boolean
  specialties: string[]; accepting?: boolean; clients?: number; plans: Plan[]; bio?: string
}
export interface Consent { kind: string; v: number; hash: string; text: string }
export type Scopes = Record<string, string>
export interface IntakeForm {
  goal?: string; goalText?: string; level?: string; days?: number; minutes?: number; place?: string; equipment?: string
  age?: number; sex?: string; heightCm?: number; weightKg?: number; injuries?: string; conditions?: string; meds?: string
  sport?: string; sleep?: number; stress?: number; likes?: string; dislikes?: string; message?: string
  parq?: Record<string, boolean>
}
export interface History {
  at: string; unit: string; sessions: number; lastWorkout: string | null; streak: number; perWeek: number
  weight: { last: number; d: string; delta: number | null; days: number } | null
  weeks: { week: string; sessions: number }[]; lifts: { id: string; e1rm: number; before: number | null }[]
  customEx: { id: string; name: string }[]; routines: number
}
export interface Offer { id: string; status?: string; name: string; kind: PlanKind; priceCents: number; message?: string; at?: number; trainer?: TrainerCard }
export interface TrainerRequest {
  id: string; board: boolean; status: string; created: number; member: { id: string; name: string } | null
  planId: string | null; plan: Plan | null; form: IntakeForm; history: History | null; parq: boolean; offers: number
  mine: Offer | null; won: boolean
}
export interface Sub { id: string; name: string; kind: PlanKind; priceCents: number; dueDay: number; status: string; start: string; end: string | null; endedBy: string | null; trainer?: TrainerCard }
export interface Charge {
  id: string; subId: string; period: string; name: string; amountCents: number; dueDate: string; status: string
  state: 'open' | 'late' | 'claimed' | 'paid' | 'waived'; paidAt: number | null; method: string | null; claimedAt: number | null
  pix?: string | null; member?: string; trainer?: { id: string; name: string }
}
export interface Entry { id: string; kind: 'income' | 'expense'; amountCents: number; label: string; date: string }
export interface FinanceSummary {
  period: string; receivedCents: number; receivedBeforeCents: number; expensesCents: number; profitCents: number; billedCents: number
  toReceiveCents: number; lateCents: number; lateCount: number; claimedCount: number; mrrCents: number; clients: number
  avgTicketCents: number; churn30: number; allTimeCents: number
  byPlan: { name: string; clients: number; monthlyCents: number }[]
  series: { period: string; received: number; expenses: number; profit: number; billed: number }[]
}
export interface MyProfile {
  userId: string; name: string; bio: string; cref: string; city: string; online: boolean; inPerson: boolean; specialties: string[]
  plans: Plan[]; pixKey: string; pixName: string; pixCity: string; listed: boolean; accepting: boolean
}

/* ---------- the API ---------- */
type Body = Record<string, unknown>
const post = <T>(path: string, body?: Body): Promise<T> => api(path, { method: 'POST', body: JSON.stringify(body || {}) }) as Promise<T>
const get = <T>(path: string): Promise<T> => api(path) as Promise<T>
const qs = (o: Record<string, string | undefined | null>) => Object.entries(o).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&')

export const listTrainers = (q?: string, spec?: string) => get<{ trainers: TrainerCard[]; specialties: string[] }>('/api/consult/trainers?' + qs({ q, spec }))
export const getTrainer = (id: string) => get<{ trainer: TrainerCard; consent: Consent; defaults: Scopes }>('/api/consult/trainer?' + qs({ id }))
export const getMine = () => get<{ requests: { id: string; status: string; created: number; planId: string | null; form: IntakeForm; board: boolean; trainer: TrainerCard | null; offers: Offer[] }[]; plans: Sub[]; charges: Charge[]; consent: Consent; defaults: Scopes; today: string }>('/api/consult/mine')
export const sendRequest = (b: { trainerId?: string | null; planId?: string | null; form: IntakeForm; scopes: Scopes; withHistory: boolean; consent: { v: number; hash: string }; lang?: string }) => post<{ request: { id: string } }>('/api/consult/request', b)
export const cancelRequest = (id: string) => post('/api/consult/request/cancel', { id })
export const chooseOffer = (id: string, offerId: string) => post<{ plan: Sub; trainer: { id: string; name: string } }>('/api/consult/request/choose', { id, offerId })
export const answerPlan = (id: string, accept: boolean) => post('/api/consult/plans/answer', { id, accept })
export const cancelPlan = (id: string) => post('/api/consult/plans/cancel', { id })
export const claimCharge = (id: string) => post('/api/consult/charges/claim', { id })

export const getMe = () => get<{ profile: MyProfile | null; trainer: boolean; canSignUp: boolean; specialties: string[]; pixKind: string | null }>('/api/consult/me')
export const saveMe = (p: Partial<MyProfile>) => post<{ profile: MyProfile; fresh: boolean; trainer: boolean }>('/api/consult/me', p as Body)
export const getRequests = () => get<{ direct: TrainerRequest[]; board: TrainerRequest[]; closed: TrainerRequest[]; plans: Plan[] }>('/api/consult/requests')
export const propose = (b: { id: string; planId?: string | null; name?: string; kind?: PlanKind; priceCents?: number; message?: string }) => post('/api/consult/requests/propose', b)
export const withdrawOffer = (id: string) => post('/api/consult/requests/withdraw', { id })
export const acceptRequest = (id: string, message?: string) => post('/api/consult/requests/accept', { id, message })
export const declineRequest = (id: string, note?: string) => post('/api/consult/requests/decline', { id, note })
export const getClients = () => get<{ clients: { member: { id: string | null; name: string }; subs: Sub[]; charges: Charge[] }[]; connected: { id: string; name: string }[]; today: string }>('/api/consult/clients')
export const offerPlan = (b: { memberId: string; name: string; kind: PlanKind; priceCents: number; dueDay?: number }) => post('/api/consult/plans/offer', b)
export const updatePlan = (b: { id: string; priceCents?: number; dueDay?: number; name?: string; status?: string }) => post('/api/consult/plans/update', b)
export const markCharge = (id: string, status: 'paid' | 'open' | 'waived', method?: string) => post('/api/consult/charges/mark', { id, status, method })
export const getFinance = (months = 6) => get<{ summary: FinanceSummary; charges: Charge[]; entries: Entry[]; today: string }>('/api/consult/finance?' + qs({ months: String(months) }))
export const addEntry = (b: { kind: 'income' | 'expense'; amountCents: number; label: string; date?: string }) => post('/api/consult/entries', b)
export const removeEntry = (id: string) => post('/api/consult/entries/remove', { id })

/** A refusal in words. */
export function consultError(e: unknown): string {
  const err = e as { data?: { code?: string }; message?: string } | null
  const code = err?.data?.code
  switch (code) {
    case 'already-asked': return t('You already have an open request there.')
    case 'too-many-requests': return t('You have 5 open requests. Cancel one first.')
    case 'not-accepting': return t('This trainer is not taking new clients right now.')
    case 'not-open': return t('That one is not open any more.')
    case 'no-proposal': return t('That offer is not there any more.')
    case 'already-subscribed': return t('There is already a plan between you two.')
    case 'bad-pix': return t('That is not a Pix key. Use a CPF, CNPJ, phone, e-mail or random key.')
    case 'bad-plan': return t('Each plan needs a name and a price.')
    case 'signup-closed': return t('On this server only the admin can make someone a trainer.')
    case 'needs-offer': return t('Send an offer with a price.')
    case 'consent-outdated': return t('The terms changed. Read them again and send.')
    case 'rate-limited': return t('Too many tries. Give it a few minutes.')
    case 'trainers-off': return t('Trainers are off on this server.')
    case 'nothing-shared': return t('Share at least one thing.')
  }
  return err?.message || t('Something went wrong.')
}

/* ---------- consent ---------- */
// The server's canonical text (api/consent.js CONSENT_TEXTS.consult, parity test in consult.test.ts).
// Shown translated when the server's text is this one, else the server's own newer words.
export const CONSULT_CONSENT = 'Your request and the form you filled in go to the trainer you picked. On the open board every trainer on this server can read them, without your name, until you choose one. Your training summary goes with it only if you tick it. When you and a trainer agree, you connect with them at the levels marked here, and a monthly plan is charged only after you accept its price. You can cancel the request, change what you share or end the plan any time.'
export const consultConsentWords = (c: Consent | null): string => (c?.text === CONSULT_CONSENT
  ? t('Your request and the form you filled in go to the trainer you picked. On the open board every trainer on this server can read them, without your name, until you choose one. Your training summary goes with it only if you tick it. When you and a trainer agree, you connect with them at the levels marked here, and a monthly plan is charged only after you accept its price. You can cancel the request, change what you share or end the plan any time.')
  : c?.text || '')

/* ---------- money ---------- */
const nf = (min: number) => { try { return new Intl.NumberFormat(dateLocale(), { style: 'currency', currency: 'BRL', minimumFractionDigits: min, maximumFractionDigits: 2 }) } catch { return null } }
/** R$ 199,90 (or R$ 200 with `short` when whole). */
export function money(cents: number, short = false): string {
  const v = (Number(cents) || 0) / 100
  const whole = short && Number.isInteger(v)
  const f = nf(whole ? 0 : 2)
  return f ? f.format(v) : 'R$ ' + v.toFixed(whole ? 0 : 2).replace('.', ',')
}
/** What someone typed as an amount ("199,90", "1.250", "R$ 80") in cents, or null. */
export function parseMoney(raw: string): number | null {
  let s = String(raw || '').replace(/[^\d.,-]/g, '')
  if (!s) return null
  const lastC = s.lastIndexOf(','), lastD = s.lastIndexOf('.')
  if (lastC > lastD) s = s.replace(/\./g, '').replace(',', '.')
  else if (lastD > -1 && s.length - lastD - 1 === 3 && lastC === -1) s = s.replace(/\./g, '')
  else s = s.replace(/,/g, '')
  const v = Number(s)
  if (!Number.isFinite(v) || v < 0 || v > 100000) return null
  return Math.round(v * 100)
}
/** "+12%" between two months, or null when there is nothing to compare with. */
export function changePct(now: number, before: number): number | null {
  if (!before) return null
  return Math.round(((now - before) / before) * 100)
}
export const priceLine = (p: { priceCents: number; kind: PlanKind }) => p.kind === 'monthly' ? t('{0}/month', money(p.priceCents, true)) : t('{0} once', money(p.priceCents, true))

/** "dez." for 2026-12, in the app's language. */
export function monthShort(period: string): string {
  const [y, m] = period.split('-').map(Number)
  try { return new Intl.DateTimeFormat(dateLocale(), { month: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(y || 2000, (m || 1) - 1, 15))) } catch { return period.slice(5) }
}
export function monthLong(period: string): string {
  const [y, m] = period.split('-').map(Number)
  try { return new Intl.DateTimeFormat(dateLocale(), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y || 2000, (m || 1) - 1, 15))) } catch { return period }
}
export function dayShort(iso: string): string {
  try { return new Intl.DateTimeFormat(dateLocale(), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(iso + 'T12:00:00Z')) } catch { return iso }
}

/** Bars for the six months: each month's height as a share of the tallest, 0 to 1. */
export function barHeights(series: { received: number; expenses: number }[]): { received: number; expenses: number }[] {
  const top = Math.max(1, ...series.map(s => Math.max(s.received, s.expenses)))
  return series.map(s => ({ received: s.received / top, expenses: s.expenses / top }))
}

/** The charges and entries as a CSV the trainer can open in a spreadsheet (; for pt-BR Excel). */
export function financeCsv(charges: Charge[], entries: Entry[]): string {
  const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const amt = (c: number) => ((c || 0) / 100).toFixed(2).replace('.', ',')
  const rows = [[t('Date'), t('Kind'), t('Client'), t('Description'), t('Amount'), t('Status')].map(q).join(';')]
  for (const c of charges) rows.push([c.status === 'paid' && c.paidAt ? new Date(c.paidAt).toISOString().slice(0, 10) : c.dueDate, t('Charge'), c.member || '', c.name, amt(c.amountCents), chargeStateLabel(c.state)].map(q).join(';'))
  for (const e of entries) rows.push([e.date, e.kind === 'income' ? t('Income') : t('Expense'), '', e.label, (e.kind === 'expense' ? '-' : '') + amt(e.amountCents), ''].map(q).join(';'))
  return rows.join('\r\n') + '\r\n'
}

/* ---------- words ---------- */
export const GOALS = ['hypertrophy', 'weight-loss', 'strength', 'conditioning', 'health', 'performance', 'rehab']
export const LEVELS = ['beginner', 'intermediate', 'advanced']
export const PLACES = ['gym', 'home', 'outdoor', 'condo']
export const PARQ = ['heart', 'chestActive', 'chestRest', 'dizzy', 'bones', 'meds', 'other']

export function goalLabel(g?: string | null): string {
  switch (g) {
    case 'hypertrophy': return t('Build muscle')
    case 'weight-loss': return t('Lose weight')
    case 'strength': return t('Get stronger')
    case 'conditioning': return t('Fitness and endurance')
    case 'health': return t('Health and wellbeing')
    case 'performance': return t('Sport performance')
    case 'rehab': return t('Come back from an injury')
  }
  return ''
}
export function levelLabel(l?: string | null): string {
  return l === 'beginner' ? t('Beginner') : l === 'intermediate' ? t('Intermediate') : l === 'advanced' ? t('Advanced') : ''
}
export function placeLabel(p?: string | null): string {
  return p === 'gym' ? t('Gym') : p === 'home' ? t('Home') : p === 'outdoor' ? t('Outdoors') : p === 'condo' ? t('Building gym') : ''
}
export function sexLabel(s?: string | null): string {
  return s === 'f' ? t('Female') : s === 'm' ? t('Male') : s === 'x' ? t('Other') : ''
}
export function specialtyLabel(s: string): string {
  switch (s) {
    case 'hypertrophy': return t('Hypertrophy')
    case 'weight-loss': return t('Weight loss')
    case 'strength': return t('Strength')
    case 'conditioning': return t('Conditioning')
    case 'running': return t('Running')
    case 'functional': return t('Functional training')
    case 'rehab': return t('Injury recovery')
    case 'seniors': return t('Older adults')
    case 'women': return t('Women’s training')
    case 'pregnancy': return t('Pregnancy')
    case 'sports': return t('Sports')
    case 'mobility': return t('Mobility')
    case 'calisthenics': return t('Calisthenics')
    case 'powerlifting': return t('Powerlifting')
  }
  return s
}
/** The seven PAR-Q questions, short, in the app's language. */
export function parqQuestion(q: string): string {
  switch (q) {
    case 'heart': return t('Has a doctor ever said you have a heart condition and should only do activity a doctor recommends?')
    case 'chestActive': return t('Do you feel pain in your chest when you are physically active?')
    case 'chestRest': return t('In the past month, have you had chest pain when you were not active?')
    case 'dizzy': return t('Do you lose your balance because of dizziness, or ever lose consciousness?')
    case 'bones': return t('Do you have a bone or joint problem that could get worse with exercise?')
    case 'meds': return t('Are you taking medicine for blood pressure or a heart condition?')
    case 'other': return t('Do you know of any other reason you should not do physical activity?')
  }
  return q
}
export function chargeStateLabel(s: string): string {
  switch (s) {
    case 'paid': return t('Paid')
    case 'late': return t('Late')
    case 'claimed': return t('Paid, to confirm')
    case 'waived': return t('Waived')
  }
  return t('To pay')
}
export function subStatusLabel(s: string): string {
  return s === 'active' ? t('Active') : s === 'paused' ? t('Paused') : s === 'proposed' ? t('Waiting for an answer') : t('Ended')
}
export function requestStatusLabel(s: string): string {
  return s === 'open' ? t('Waiting for an answer') : s === 'accepted' ? t('Accepted') : s === 'declined' ? t('Declined') : t('Cancelled')
}

/** Short lines that sum up an intake form, for a request's row. */
export function formHeadline(f: IntakeForm): string {
  const parts = [goalLabel(f.goal), levelLabel(f.level)]
  if (f.days) parts.push(t('{0}x a week', f.days))
  if (f.age) parts.push(t('{0} years', f.age))
  return parts.filter(Boolean).join(' · ')
}

/** Initials for an avatar. */
export const initials = (name: string) => String(name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase() || '?'
