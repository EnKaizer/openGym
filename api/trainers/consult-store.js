/* Online consultancy between members and personal trainers: DATA_DIR/consult.json
 * (docs/TRAINERS.md, "Consultancy"). It sits beside org.json: the grant that lets a trainer see
 * and change a member's training is still org.json's (org.connectDirect); this file keeps the
 * business around it.
 *
 *   profiles[]   { userId, name, bio, cref, city, online, inPerson, specialties[], plans[], pixKey,
 *                  pixName, pixCity, listed, created, updated }
 *                plans[]: { id, name, kind: 'monthly'|'once', priceCents, desc, active }
 *   requests[]   { id, memberId, trainerId|null (open board), planId, form, history, scopes, lang,
 *                  consentV, status: 'open'|'accepted'|'declined'|'cancelled', proposals[],
 *                  created, updated, answeredAt?, note?, subId? }
 *                proposals[]: { id, trainerId, planId, name, kind, priceCents, message, at, status }
 *   subs[]       { id, trainerId, memberId, requestId?, name, kind, priceCents, dueDay, status:
 *                  'proposed'|'active'|'paused'|'ended', start, end?, created, updated, endedBy? }
 *   charges[]    { id, subId, trainerId, memberId, period 'YYYY-MM', amountCents, dueDate,
 *                  status: 'open'|'claimed'|'paid'|'waived', paidAt?, claimedAt?, method? }
 *   entries[]    { id, trainerId, kind: 'income'|'expense', amountCents, label, date, created }
 *
 * Money is whole cents of the profile's currency (BRL), never a float. Charges are made lazily:
 * every read of a subscription's charges first makes the months that came due since (ensureCharges),
 * so a server that was off for a month still bills it once, never twice.
 *
 * Same write discipline as org-store.js: one document in memory, temp-then-rename on every change
 * plus a .bak, and a throw puts the copy in memory back. */
import fs from 'node:fs';
import crypto from 'node:crypto';
import { atomicWrite } from '../durable.js';

export class ConsultError extends Error {
  constructor(status, code, message, extra) { super(message); this.status = status; this.code = code; this.extra = extra; }
}

const empty = () => ({ v: 1, profiles: [], requests: [], subs: [], charges: [], entries: [] });
const LISTS = Object.keys(empty()).filter(k => k !== 'v');
const id = prefix => prefix + crypto.randomBytes(9).toString('base64url');

export const GOALS = ['hypertrophy', 'weight-loss', 'strength', 'conditioning', 'health', 'performance', 'rehab'];
export const LEVELS = ['beginner', 'intermediate', 'advanced'];
export const PLACES = ['gym', 'home', 'outdoor', 'condo'];
export const SPECIALTIES = ['hypertrophy', 'weight-loss', 'strength', 'conditioning', 'running', 'functional', 'rehab', 'seniors', 'women', 'pregnancy', 'sports', 'mobility', 'calisthenics', 'powerlifting'];
// The PAR-Q (Physical Activity Readiness Questionnaire), its seven yes/no questions by id.
export const PARQ = ['heart', 'chestActive', 'chestRest', 'dizzy', 'bones', 'meds', 'other'];
export const PLAN_KINDS = ['monthly', 'once'];
export const MAX_PRICE = 10000000; // R$ 100.000,00

const clean = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u0009\u000b-\u001f\u007f‪-‮⁦-⁩]/g, '').trim().slice(0, n) : '');
const line = (v, n) => clean(v, n).replace(/\n/g, ' ');
const int = (v, lo, hi) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
const oneOf = (v, list) => (list.includes(v) ? v : null);
const cents = v => int(v, 0, MAX_PRICE);
const isISO = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d + 'T00:00:00Z'));

/* ---------- dates, in the trainer's calendar months ---------- */
export const periodOf = d => String(d).slice(0, 7);
export function addMonths(period, n) {
  const [y, m] = period.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}
const daysIn = period => { const [y, m] = period.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
/** The due date of a period for a due day (31 on a 30-day month is the 30th). */
export const dueDateOf = (period, day) => `${period}-${String(Math.min(day, daysIn(period))).padStart(2, '0')}`;
export const todayUTC = now => new Date(now).toISOString().slice(0, 10);

/* ---------- cleaning what a request carries ---------- */
/** The intake form (anamnese) a member sends, every field optional and bounded. */
export function cleanForm(raw) {
  const f = raw && typeof raw === 'object' ? raw : {};
  const parq = {};
  for (const q of PARQ) if (typeof f.parq?.[q] === 'boolean') parq[q] = f.parq[q];
  const out = {
    goal: oneOf(f.goal, GOALS), goalText: clean(f.goalText, 400),
    level: oneOf(f.level, LEVELS),
    days: int(f.days, 1, 7), minutes: int(f.minutes, 10, 240),
    place: oneOf(f.place, PLACES), equipment: clean(f.equipment, 400),
    age: int(f.age, 10, 110), sex: oneOf(f.sex, ['f', 'm', 'x']),
    heightCm: int(f.heightCm, 90, 250), weightKg: Number.isFinite(+f.weightKg) && +f.weightKg >= 25 && +f.weightKg <= 400 ? Math.round(+f.weightKg * 10) / 10 : null,
    injuries: clean(f.injuries, 600), conditions: clean(f.conditions, 600), meds: clean(f.meds, 400),
    sport: line(f.sport, 120), sleep: int(f.sleep, 3, 14), stress: int(f.stress, 1, 5),
    likes: clean(f.likes, 400), dislikes: clean(f.dislikes, 400),
    message: clean(f.message, 1200),
    parq
  };
  for (const k of Object.keys(out)) if (out[k] === null || out[k] === '') delete out[k];
  return out;
}
/** True when any PAR-Q answer is yes: the trainer is told to ask for a doctor's clearance. */
export const parqFlag = form => PARQ.some(q => form?.parq?.[q] === true);

function cleanPlan(p, old) {
  const kind = oneOf(p?.kind, PLAN_KINDS) || old?.kind || 'monthly';
  const priceCents = cents(p?.priceCents);
  const name = line(p?.name, 60);
  if (!name) throw new ConsultError(400, 'bad-plan', 'a plan needs a name');
  if (priceCents == null) throw new ConsultError(400, 'bad-plan', 'a plan needs a price');
  return { id: old?.id || id('pl_'), name, kind, priceCents, desc: clean(p?.desc, 400), active: p?.active !== false };
}

export function createConsultStore({ file, now = Date.now } = {}) {
  let doc = load();

  function load() {
    if (!file) return empty();
    const fill = v => { for (const k of LISTS) if (!Array.isArray(v[k])) v[k] = []; v.v = 1; return v; };
    const parse = t => { const v = JSON.parse(t); if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object'); return v; };
    let raw;
    try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return empty(); throw e; }
    try { return fill(parse(raw)); } catch (err) {
      try { fs.copyFileSync(file, `${file}.unreadable-${now()}`); } catch { /* stays where it is */ }
      console.error(`consult.json cannot be read (${err.message}); trying consult.json.bak`);
      try { return fill(parse(fs.readFileSync(file + '.bak', 'utf8'))); } catch { return empty(); }
    }
  }
  function save() {
    if (!file) return;
    const text = JSON.stringify(doc);
    atomicWrite(file, text, 0o600);
    try { atomicWrite(file + '.bak', text, 0o600); } catch (e) { console.error('consult.json.bak could not be written', e.message); }
  }
  function mutate(fn) {
    const before = JSON.stringify(doc);
    try { const out = fn(doc); save(); return out; }
    catch (e) { doc = JSON.parse(before); throw e; }
  }

  const profile = uid => doc.profiles.find(p => p.userId === uid) || null;
  const request = rid => doc.requests.find(r => r.id === rid) || null;
  const sub = sid => doc.subs.find(s => s.id === sid) || null;
  const charge = cid => doc.charges.find(c => c.id === cid) || null;
  const today = () => todayUTC(now());

  /** Makes the charges that came due for one subscription, up to this month, and returns how many.
   *  `billedThrough` is the last month already looked at: a month passed while paused or ended is
   *  never billed later, and a month is billed once whatever happens to the server. */
  function chargesFor(o, s) {
    if (s.status === 'proposed' || !(s.priceCents > 0)) return 0;
    const startP = periodOf(s.start);
    if (s.kind === 'once') {
      if (s.billedThrough) return 0;
      o.charges.push(newCharge(s, startP, s.start)); s.billedThrough = startP;
      return 1;
    }
    const cur = periodOf(today());
    let made = 0;
    for (let p = s.billedThrough ? addMonths(s.billedThrough, 1) : startP, i = 0; p <= cur && i < 240; p = addMonths(p, 1), i++) {
      if (s.status === 'active') { o.charges.push(newCharge(s, p, p === startP ? s.start : dueDateOf(p, s.dueDay))); made++; }
      s.billedThrough = p;
    }
    return made;
  }
  const newCharge = (s, period, dueDate) => ({ id: id('ch_'), subId: s.id, trainerId: s.trainerId, memberId: s.memberId, period,
    amountCents: s.priceCents, name: s.name, dueDate, status: 'open', created: now() });
  const behind = s => (s.status === 'active' || s.status === 'paused') && s.priceCents > 0
    && (s.kind === 'once' ? !s.billedThrough : (s.billedThrough || '0000-00') < periodOf(today()));
  function ensureCharges(filter) {
    if (!doc.subs.some(s => filter(s) && behind(s))) return;
    mutate(o => { for (const s of o.subs) if (filter(s) && behind(s)) chargesFor(o, s); });
  }

  function makeSub(o, { trainerId, memberId, requestId = null, name, kind, priceCents, dueDay, status = 'active' }) {
    const live = o.subs.find(s => s.trainerId === trainerId && s.memberId === memberId && (s.status === 'active' || s.status === 'paused' || s.status === 'proposed'));
    if (live && kind === 'monthly') throw new ConsultError(409, 'already-subscribed', 'there is already a plan between you two', { subId: live.id });
    const start = today();
    const s = { id: id('sb_'), trainerId, memberId, requestId, name: line(name, 60) || 'Consultoria', kind: oneOf(kind, PLAN_KINDS) || 'monthly',
      priceCents: cents(priceCents) ?? 0, dueDay: int(dueDay, 1, 31) || Math.min(28, Number(start.slice(8, 10))), status, start, created: now(), updated: now() };
    o.subs.push(s);
    if (status === 'active' && s.priceCents > 0) chargesFor(o, s);
    return s;
  }

  return {
    get: () => doc,
    profile, request, sub, charge, today,

    /* ---------- the trainer's profile ---------- */
    saveProfile(uid, raw, { name }) {
      return mutate(o => {
        let p = profile(uid);
        const fresh = !p;
        if (!p) { p = { userId: uid, plans: [], created: now() }; o.profiles.push(p); }
        p.name = line(raw.name, 60) || name || p.name || '';
        p.bio = clean(raw.bio, 1500);
        p.cref = line(raw.cref, 30);
        p.city = line(raw.city, 60);
        p.online = raw.online !== false;
        p.inPerson = !!raw.inPerson;
        p.specialties = [...new Set((Array.isArray(raw.specialties) ? raw.specialties : []).filter(s => SPECIALTIES.includes(s)))];
        p.pixKey = line(raw.pixKey, 77);
        p.pixName = line(raw.pixName, 60);
        p.pixCity = line(raw.pixCity, 40);
        p.listed = raw.listed !== false;
        p.accepting = raw.accepting !== false;
        if (Array.isArray(raw.plans)) {
          const old = new Map((p.plans || []).map(x => [x.id, x]));
          const next = raw.plans.slice(0, 12).map(x => cleanPlan(x, old.get(x?.id)));
          // A plan taken off the list stays, switched off, so requests and subscriptions can still name it.
          for (const x of p.plans || []) if (!next.some(n => n.id === x.id)) next.push({ ...x, active: false, removed: true });
          p.plans = next;
        }
        p.updated = now();
        return { profile: p, fresh };
      });
    },
    planOf(uid, planId) { return (profile(uid)?.plans || []).find(x => x.id === planId) || null; },

    /* ---------- requests ---------- */
    createRequest({ memberId, trainerId, planId, form, history, scopes, lang, consentV }) {
      return mutate(o => {
        if (trainerId === memberId) throw new ConsultError(400, 'self', 'you cannot ask yourself');
        const open = o.requests.filter(r => r.memberId === memberId && r.status === 'open');
        if (open.length >= 5) throw new ConsultError(429, 'too-many-requests', 'you have 5 open requests already');
        if (open.some(r => (r.trainerId || null) === (trainerId || null))) throw new ConsultError(409, 'already-asked', 'you already have an open request there', { id: open.find(r => (r.trainerId || null) === (trainerId || null)).id });
        const r = { id: id('rq_'), memberId, trainerId: trainerId || null, board: !trainerId, planId: planId || null, form: cleanForm(form), history: history || null,
          scopes, lang: line(lang, 10), consentV, status: 'open', proposals: [], created: now(), updated: now() };
        o.requests.push(r);
        return r;
      });
    },
    cancelRequest(memberId, rid) {
      return mutate(o => {
        const r = request(rid);
        if (!r || r.memberId !== memberId) throw new ConsultError(404, 'no-request', 'no such request');
        if (r.status !== 'open') throw new ConsultError(409, 'not-open', 'that request is closed');
        r.status = 'cancelled'; r.updated = now(); r.answeredAt = now();
        return r;
      });
    },
    /** The trainer says no to a request sent to them (a board request is simply not proposed to). */
    declineRequest(trainerId, rid, note) {
      return mutate(o => {
        const r = request(rid);
        if (!r || r.trainerId !== trainerId) throw new ConsultError(404, 'no-request', 'no such request');
        if (r.status !== 'open') throw new ConsultError(409, 'not-open', 'that request is closed');
        r.status = 'declined'; r.note = clean(note, 400); r.updated = now(); r.answeredAt = now();
        return r;
      });
    },
    /** A trainer offers a plan and price: for a request sent to them, or one on the open board. */
    propose(trainerId, rid, { planId, name, kind, priceCents, message }) {
      return mutate(o => {
        const r = request(rid);
        if (!r || (!r.board && r.trainerId !== trainerId) || r.memberId === trainerId) throw new ConsultError(404, 'no-request', 'no such request');
        if (r.status !== 'open') throw new ConsultError(409, 'not-open', 'that request is closed');
        const plan = planId ? (profile(trainerId)?.plans || []).find(x => x.id === planId) : null;
        const price = cents(priceCents ?? plan?.priceCents);
        if (price == null) throw new ConsultError(400, 'bad-price', 'say what it costs');
        const pr = { id: id('pp_'), trainerId, planId: plan?.id || null, name: line(name, 60) || plan?.name || 'Consultoria', kind: oneOf(kind, PLAN_KINDS) || plan?.kind || 'monthly',
          priceCents: price, message: clean(message, 1200), at: now(), status: 'open' };
        const mine = r.proposals.findIndex(x => x.trainerId === trainerId && x.status === 'open');
        if (mine >= 0) r.proposals[mine] = { ...pr, id: r.proposals[mine].id };
        else {
          if (r.proposals.filter(x => x.status === 'open').length >= 20) throw new ConsultError(409, 'full', 'this request has enough offers');
          r.proposals.push(pr);
        }
        r.updated = now();
        return { request: r, proposal: mine >= 0 ? r.proposals[mine] : pr };
      });
    },
    withdraw(trainerId, rid) {
      return mutate(o => {
        const r = request(rid);
        const p = r?.proposals.find(x => x.trainerId === trainerId && x.status === 'open');
        if (!p) throw new ConsultError(404, 'no-proposal', 'no offer of yours there');
        p.status = 'withdrawn'; r.updated = now();
        return r;
      });
    },
    /** The member picks an offer: the request closes, the others lapse, the plan starts. The grant
     *  is the caller's (org.connectDirect), made first so a refusal there leaves this untouched. */
    choose(memberId, rid, proposalId) {
      return mutate(o => {
        const r = request(rid);
        if (!r || r.memberId !== memberId) throw new ConsultError(404, 'no-request', 'no such request');
        if (r.status !== 'open') throw new ConsultError(409, 'not-open', 'that request is closed');
        const p = r.proposals.find(x => x.id === proposalId && x.status === 'open');
        if (!p) throw new ConsultError(404, 'no-proposal', 'that offer is not there any more');
        for (const x of r.proposals) if (x.status === 'open') x.status = x.id === p.id ? 'accepted' : 'lapsed';
        r.status = 'accepted'; r.trainerId = p.trainerId; r.answeredAt = now(); r.updated = now();
        const s = makeSub(o, { trainerId: p.trainerId, memberId, requestId: r.id, name: p.name, kind: p.kind, priceCents: p.priceCents });
        r.subId = s.id;
        return { request: r, sub: s, proposal: p };
      });
    },

    /* ---------- subscriptions ---------- */
    /** A trainer offers a plan to someone already connected; it starts once the member accepts. */
    proposeSub({ trainerId, memberId, name, kind, priceCents, dueDay }) {
      return mutate(o => makeSub(o, { trainerId, memberId, name, kind, priceCents, dueDay, status: 'proposed' }));
    },
    answerSub(memberId, sid, yes) {
      return mutate(o => {
        const s = sub(sid);
        if (!s || s.memberId !== memberId || s.status !== 'proposed') throw new ConsultError(404, 'no-plan', 'no such offer');
        if (yes) { s.status = 'active'; s.start = today(); if (s.priceCents > 0) chargesFor(o, s); }
        else { s.status = 'ended'; s.end = today(); s.endedBy = 'member'; s.declined = true; }
        s.updated = now();
        return s;
      });
    },
    /** The trainer changes price, due day or status (active, paused, ended). A new price counts from the next charge. */
    updateSub(trainerId, sid, patch) {
      return mutate(o => {
        const s = sub(sid);
        if (!s || s.trainerId !== trainerId || s.status === 'ended') throw new ConsultError(404, 'no-plan', 'no such plan');
        chargesFor(o, s);
        if (patch.priceCents != null) { const c = cents(patch.priceCents); if (c == null) throw new ConsultError(400, 'bad-price', 'bad price'); s.priceCents = c; }
        if (patch.dueDay != null) { const d = int(patch.dueDay, 1, 31); if (!d) throw new ConsultError(400, 'bad-day', 'bad due day'); s.dueDay = d; }
        if (patch.name != null) s.name = line(patch.name, 60) || s.name;
        if (patch.status && ['active', 'paused', 'ended'].includes(patch.status) && s.status !== 'proposed') {
          s.status = patch.status;
          if (patch.status === 'ended') { s.end = today(); s.endedBy = 'trainer'; }
        }
        s.updated = now();
        return s;
      });
    },
    endSubByMember(memberId, sid) {
      return mutate(o => {
        const s = sub(sid);
        if (!s || s.memberId !== memberId || s.status === 'ended') throw new ConsultError(404, 'no-plan', 'no such plan');
        chargesFor(o, s);
        s.status = 'ended'; s.end = today(); s.endedBy = 'member'; s.updated = now();
        return s;
      });
    },
    /** Every plan between two people ends with their connection (either side disconnecting). */
    endAllBetween(trainerId, memberId, by) {
      const live = doc.subs.filter(s => s.trainerId === trainerId && s.memberId === memberId && s.status !== 'ended');
      if (!live.length) return 0;
      return mutate(o => {
        for (const s of o.subs) if (s.trainerId === trainerId && s.memberId === memberId && s.status !== 'ended') {
          chargesFor(o, s); s.status = 'ended'; s.end = today(); s.endedBy = by; s.updated = now();
        }
        return live.length;
      });
    },
    subsOfTrainer(uid) { ensureCharges(s => s.trainerId === uid); return doc.subs.filter(s => s.trainerId === uid); },
    subsOfMember(uid) { ensureCharges(s => s.memberId === uid); return doc.subs.filter(s => s.memberId === uid); },
    chargesOfTrainer(uid) { ensureCharges(s => s.trainerId === uid); return doc.charges.filter(c => c.trainerId === uid); },
    chargesOfMember(uid) { ensureCharges(s => s.memberId === uid); return doc.charges.filter(c => c.memberId === uid); },

    /* ---------- charges ---------- */
    /** The member says they paid (Pix sent): the trainer still confirms. */
    claimCharge(memberId, cid) {
      return mutate(o => {
        const c = charge(cid);
        if (!c || c.memberId !== memberId) throw new ConsultError(404, 'no-charge', 'no such charge');
        if (c.status !== 'open') throw new ConsultError(409, 'not-open', 'that charge is not open');
        c.status = 'claimed'; c.claimedAt = now();
        return c;
      });
    },
    markCharge(trainerId, cid, { status, method, paidOn }) {
      return mutate(o => {
        const c = charge(cid);
        if (!c || c.trainerId !== trainerId) throw new ConsultError(404, 'no-charge', 'no such charge');
        if (!['open', 'paid', 'waived'].includes(status)) throw new ConsultError(400, 'bad-status', 'bad status');
        c.status = status;
        if (status === 'paid') { c.paidAt = isISO(paidOn) ? Date.parse(paidOn + 'T12:00:00Z') : now(); c.method = oneOf(method, ['pix', 'cash', 'card', 'transfer', 'other']) || 'pix'; }
        else { delete c.paidAt; delete c.method; if (status === 'open') delete c.claimedAt; }
        c.updated = now();
        return c;
      });
    },

    /* ---------- the trainer's own entries (other income, expenses) ---------- */
    addEntry(trainerId, { kind, amountCents, label, date }) {
      const k = oneOf(kind, ['income', 'expense']);
      const a = cents(amountCents);
      if (!k || !a) throw new ConsultError(400, 'bad-entry', 'an entry needs a kind and an amount');
      return mutate(o => {
        if (o.entries.filter(e => e.trainerId === trainerId).length >= 5000) throw new ConsultError(409, 'full', 'too many entries');
        const e = { id: id('en_'), trainerId, kind: k, amountCents: a, label: line(label, 80), date: isISO(date) ? date : today(), created: now() };
        o.entries.push(e);
        return e;
      });
    },
    removeEntry(trainerId, eid) {
      return mutate(o => {
        const i = o.entries.findIndex(e => e.id === eid && e.trainerId === trainerId);
        if (i < 0) throw new ConsultError(404, 'no-entry', 'no such entry');
        return o.entries.splice(i, 1)[0];
      });
    },
    entriesOf(uid) { return doc.entries.filter(e => e.trainerId === uid); },

    /** An account is deleted: its profile, requests, plans and entries go; the other side's records
     *  keep the money that changed hands, without the person. */
    removeUser(uid) {
      return mutate(o => {
        o.profiles = o.profiles.filter(p => p.userId !== uid);
        o.requests = o.requests.filter(r => r.memberId !== uid);
        for (const r of o.requests) for (const p of r.proposals) if (p.trainerId === uid && p.status === 'open') p.status = 'withdrawn';
        for (const s of o.subs) if ((s.trainerId === uid || s.memberId === uid) && s.status !== 'ended') { s.status = 'ended'; s.end = todayUTC(now()); s.endedBy = 'deleted'; }
        o.entries = o.entries.filter(e => e.trainerId !== uid);
        for (const list of [o.subs, o.charges]) for (const x of list) { if (x.memberId === uid) x.memberId = 'deleted'; if (x.trainerId === uid) x.trainerId = 'deleted'; }
      });
    }
  };
}
