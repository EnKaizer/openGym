/* Online consultancy (docs/TRAINERS.md, "Consultancy"): personal trainers with a public profile
 * and plans, members asking for a workout or a monthly plan with their intake form, offers, the
 * monthly charges with a Pix code, and the trainer's money. Built on the trainer foundation: the
 * connection a deal makes is an org.json grant (org.connectDirect) with the levels the member
 * ticked, so the dashboard, assigning routines, comments and the sharing log all work as before.
 *
 *   anyone    GET  /api/consult/trainers           the directory (listed profiles of active trainers)
 *             GET  /api/consult/trainer?id=        one profile
 *   trainer   GET  /api/consult/me                 my profile (null before signing up) and whether I may
 *             POST /api/consult/me                 save it; with CONSULT_SIGNUP=open this makes me a free trainer
 *             GET  /api/consult/requests           requests sent to me, the open board, my offers
 *             POST /api/consult/requests/propose   offer a plan and price
 *             POST /api/consult/requests/withdraw  take my offer back
 *             POST /api/consult/requests/accept    a request for one of my listed plans: yes, start now
 *             POST /api/consult/requests/decline   a request sent to me: no
 *             GET  /api/consult/clients            my plans with each client, and their charges
 *             POST /api/consult/plans/offer        offer a plan to someone already connected
 *             POST /api/consult/plans/update       price, due day, pause, end
 *             POST /api/consult/charges/mark       paid, open again, waived
 *             GET  /api/consult/finance            the money: month, late, recurring, six months
 *             POST /api/consult/entries            another income or an expense
 *             POST /api/consult/entries/remove
 *   member    GET  /api/consult/mine               my requests with their offers, my plans and charges (with Pix code)
 *             POST /api/consult/request            ask (a trainer, or the open board)
 *             POST /api/consult/request/cancel
 *             POST /api/consult/request/choose     take one offer: connect, plan starts
 *             POST /api/consult/plans/answer       take or leave a plan a trainer offered
 *             POST /api/consult/plans/cancel       end my plan (no more charges)
 *             POST /api/consult/charges/claim      "I paid": the trainer still confirms
 *
 * With TRAINERS off every route answers 404 { code: 'trainers-off' }, like the rest of the feature. */
import { ConsultError, cleanForm, parqFlag, SPECIALTIES, PLAN_KINDS } from './consult-store.js';
import { OrgError } from './org-store.js';
import { cleanScopes, sharesNothing, TRAINER_DEFAULTS } from './scopes.js';
import { currentConsent, consentCurrent } from '../consent.js';
import { summarize, stats, customNames } from './projections.js';
import { financeSummary, chargeState } from './finance.js';
import { pixPayload, pixKeyKind } from './pix.js';

const idOf = v => (typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v) ? v : null);
const ALL_VIEW = { metrics: 'view', workouts: 'view', plans: 'view', bodyweight: 'view', measurements: 'view', photos: 'off', notes: 'off', nutrition: 'off' };

export function consultRoutes({ json, readBody, readSession, userById, audit, org, consult, budgets, on, signup, state, log }) {
  const guard = (budget, fn) => async (req, res) => {
    if (!on()) return json(res, 404, { error: 'trainers are off on this server', code: 'trainers-off' });
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    const wait = budgets.take(budget, user.id);
    if (wait) return json(res, 429, { error: 'slow down a little', code: 'rate-limited', retryAfter: wait }, { 'Retry-After': String(wait) });
    try { await fn(req, res, user); }
    catch (e) {
      if (!(e instanceof ConsultError) && !(e instanceof OrgError)) throw e;
      json(res, e.status, { error: e.message, code: e.code, ...(e.extra || {}) });
    }
  };
  const query = req => new URL(req.url, 'http://x').searchParams;
  const nameOf = uid => userById(uid)?.name || '';
  const person = uid => ({ id: uid, name: nameOf(uid) });
  const isTrainer = uid => org.isFreeTrainer(uid);
  const alive = uid => { const u = userById(uid); return !!u && !u.disabled; };
  const fail = (status, code, msg) => { throw new ConsultError(status, code, msg); };
  const today = () => consult.today();

  const publicPlan = p => ({ id: p.id, name: p.name, kind: p.kind, priceCents: p.priceCents, desc: p.desc || '' });
  const clientsOf = uid => new Set(consult.get().subs.filter(s => s.trainerId === uid && s.status === 'active').map(s => s.memberId)).size;
  function card(p, full = false) {
    return {
      id: p.userId, name: p.name || nameOf(p.userId), cref: p.cref || '', city: p.city || '', online: !!p.online, inPerson: !!p.inPerson,
      specialties: p.specialties || [], accepting: p.accepting !== false, clients: clientsOf(p.userId),
      plans: (p.plans || []).filter(x => x.active && !x.removed).map(publicPlan),
      ...(full ? { bio: p.bio || '' } : { bio: (p.bio || '').slice(0, 160) })
    };
  }
  const listed = p => p.listed !== false && isTrainer(p.userId) && alive(p.userId);

  // A plan whose connection ended (either side disconnected) ends too: no charge for a trainer
  // who can no longer see anything. Checked lazily, on each read of the plans.
  const hasGrant = (trainerId, memberId) => org.get().grants.some(g => g.kind === 'trainer' && g.granteeId === trainerId && g.memberId === memberId && g.status === 'active');
  function settle(filter) {
    for (const s of consult.get().subs.filter(x => filter(x) && x.status !== 'ended' && x.status !== 'proposed')) {
      if (!hasGrant(s.trainerId, s.memberId)) consult.endAllBetween(s.trainerId, s.memberId, 'disconnected');
    }
  }

  // The member's training in a few numbers, sent with a request only if they tick it.
  function historyOf(uid) {
    const S = state.read(uid);
    if (!S || typeof S !== 'object') return null;
    const t = today();
    const sum = summarize(S, ALL_VIEW, { today: t });
    const st = stats(S, ALL_VIEW, t, 8);
    const ids = (st.lifts || []).map(l => l.id);
    const sessions = Array.isArray(S.workouts) ? S.workouts.filter(w => w && typeof w.d === 'string').length : 0;
    return {
      at: t, unit: sum.unit, sessions, lastWorkout: sum.lastWorkout ?? null, streak: sum.streak || 0, perWeek: sum.perWeek || 0,
      weight: sum.weight || null, weeks: (st.weeks || []).map(w => ({ week: w.week, sessions: w.sessions })),
      lifts: st.lifts || [], customEx: customNames(S, ids), routines: Array.isArray(S.routines) ? S.routines.filter(r => r && !r.deleted).length : 0
    };
  }

  // What a trainer sees of a request: on the open board, without the member's name until they choose.
  function requestFor(r, viewer) {
    const named = r.trainerId === viewer;
    const mine = r.proposals.find(p => p.trainerId === viewer && p.status !== 'withdrawn') || null;
    return {
      id: r.id, board: !!r.board, status: r.status, created: r.created, updated: r.updated,
      member: named ? person(r.memberId) : null,
      planId: r.planId, plan: r.planId && r.trainerId === viewer ? publicPlanOf(viewer, r.planId) : null,
      form: r.form, history: r.history, parq: parqFlag(r.form), offers: r.proposals.filter(p => p.status === 'open').length,
      mine: mine ? { id: mine.id, name: mine.name, kind: mine.kind, priceCents: mine.priceCents, message: mine.message, status: mine.status } : null,
      won: r.status === 'accepted' && r.trainerId === viewer
    };
  }
  const publicPlanOf = (uid, pid) => { const p = consult.planOf(uid, pid); return p ? publicPlan(p) : null; };

  function pixFor(c) {
    const p = consult.profile(c.trainerId);
    if (!p?.pixKey || !pixKeyKind(p.pixKey)) return null;
    return pixPayload({ key: p.pixKey, name: p.pixName || p.name || nameOf(c.trainerId), city: p.pixCity || p.city || 'BRASIL',
      amountCents: c.amountCents, txid: c.id.replace(/[^A-Za-z0-9]/g, '').slice(0, 25), description: c.name });
  }
  const chargeOut = (c, withPix) => ({ id: c.id, subId: c.subId, period: c.period, name: c.name || '', amountCents: c.amountCents, dueDate: c.dueDate,
    status: c.status, state: chargeState(c, today()), paidAt: c.paidAt || null, method: c.method || null, claimedAt: c.claimedAt || null,
    ...(withPix && (c.status === 'open' || c.status === 'claimed') ? { pix: pixFor(c) } : {}) });
  const subOut = s => ({ id: s.id, name: s.name, kind: s.kind, priceCents: s.priceCents, dueDay: s.dueDay, status: s.status, start: s.start, end: s.end || null, endedBy: s.endedBy || null });

  /** Connects the two (org.json grant), then lets `then` write the deal. A refusal in `then` ends a grant made here. */
  function connectThen({ memberId, trainerId, scopes, lang }, then) {
    const { grant, existed } = org.connectDirect({ memberId, trainerId, scopes, lang });
    try { return then(grant); }
    catch (e) { if (!existed) { try { org.endGrant(grant.id, 'system'); } catch { /* already gone */ } } throw e; }
  }
  const logConnected = (memberId, trainerId, grant) => {
    try { log.append(memberId, { ev: 'grant.create', actor: { kind: 'self', id: memberId, name: nameOf(memberId) }, grantId: grant.id, peer: { kind: 'trainer', ...person(trainerId) } }); } catch (e) { console.error('share log', e.message); }
  };

  const routes = {
    /* ---------- the directory ---------- */
    'GET /api/consult/trainers': guard('consult.read', async (req, res, user) => {
      const q = (query(req).get('q') || '').trim().toLowerCase().slice(0, 60);
      const spec = query(req).get('spec');
      let list = consult.get().profiles.filter(listed).filter(p => p.userId !== user.id);
      if (spec && SPECIALTIES.includes(spec)) list = list.filter(p => (p.specialties || []).includes(spec));
      if (q) list = list.filter(p => [p.name, nameOf(p.userId), p.city, p.bio, p.cref].some(v => String(v || '').toLowerCase().includes(q)));
      const cards = list.map(p => card(p)).sort((a, b) => (b.accepting - a.accepting) || (b.clients - a.clients) || a.name.localeCompare(b.name));
      json(res, 200, { trainers: cards.slice(0, 200), specialties: SPECIALTIES });
    }),
    'GET /api/consult/trainer': guard('consult.read', async (req, res, user) => {
      const p = consult.profile(query(req).get('id'));
      if (!p || (!listed(p) && p.userId !== user.id)) return json(res, 404, { error: 'no such trainer', code: 'no-trainer' });
      json(res, 200, { trainer: card(p, true), consent: currentConsent('consult'), defaults: TRAINER_DEFAULTS });
    }),

    /* ---------- the trainer ---------- */
    'GET /api/consult/me': guard('consult.read', async (req, res, user) => {
      const p = consult.profile(user.id);
      json(res, 200, { profile: p ? { ...p, plans: (p.plans || []).filter(x => !x.removed) } : null, trainer: isTrainer(user.id),
        canSignUp: isTrainer(user.id) || signup() === 'open', specialties: SPECIALTIES, planKinds: PLAN_KINDS, pixKind: p?.pixKey ? pixKeyKind(p.pixKey) : null });
    }),
    'POST /api/consult/me': guard('consult.write', async (req, res, user) => {
      const body = await readBody(req);
      if (!isTrainer(user.id)) {
        if (signup() !== 'open') fail(403, 'signup-closed', 'ask the admin to make you a trainer');
        org.setFreeTrainer(user.id, true, 'self');
        audit?.(req, 'consult.signup', { user });
      }
      if (body.pixKey && !pixKeyKind(body.pixKey)) fail(400, 'bad-pix', 'that is not a Pix key');
      const { profile, fresh } = consult.saveProfile(user.id, body || {}, { name: user.name });
      json(res, 200, { profile: { ...profile, plans: profile.plans.filter(x => !x.removed) }, fresh, trainer: true });
    }),
    'GET /api/consult/requests': guard('consult.read', async (req, res, user) => {
      if (!isTrainer(user.id)) fail(403, 'not-trainer', 'only trainers see requests');
      const all = consult.get().requests;
      const recent = Date.now() - 45 * 86400000;
      const direct = all.filter(r => r.trainerId === user.id && (r.status === 'open' || r.updated > recent));
      const board = all.filter(r => !r.trainerId && r.status === 'open' && r.memberId !== user.id && alive(r.memberId));
      const offered = all.filter(r => r.trainerId !== user.id && r.proposals.some(p => p.trainerId === user.id) && r.status !== 'open' && r.updated > recent);
      const out = rs => rs.sort((a, b) => b.created - a.created).map(r => requestFor(r, user.id));
      json(res, 200, { direct: out(direct), board: out(board), closed: out(offered), plans: (consult.profile(user.id)?.plans || []).filter(x => x.active && !x.removed).map(publicPlan) });
    }),
    'POST /api/consult/requests/propose': guard('consult.write', async (req, res, user) => {
      if (!isTrainer(user.id)) fail(403, 'not-trainer', 'only trainers make offers');
      const body = await readBody(req);
      const { request, proposal } = consult.propose(user.id, idOf(body.id), body);
      json(res, 200, { request: requestFor(request, user.id), proposal });
    }),
    'POST /api/consult/requests/withdraw': guard('consult.write', async (req, res, user) => {
      const body = await readBody(req);
      const r = consult.withdraw(user.id, idOf(body.id));
      json(res, 200, { request: requestFor(r, user.id) });
    }),
    'POST /api/consult/requests/accept': guard('consult.write', async (req, res, user) => {
      if (!isTrainer(user.id)) fail(403, 'not-trainer', 'only trainers accept');
      const body = await readBody(req);
      const r = consult.request(idOf(body.id));
      if (!r || r.trainerId !== user.id) fail(404, 'no-request', 'no such request');
      if (r.status !== 'open') fail(409, 'not-open', 'that request is closed');
      const plan = r.planId ? consult.planOf(user.id, r.planId) : null;
      if (!plan) fail(409, 'needs-offer', 'this request names no plan of yours: send an offer with a price');
      const out = connectThen({ memberId: r.memberId, trainerId: user.id, scopes: r.scopes, lang: r.lang }, grant => {
        const { proposal } = consult.propose(user.id, r.id, { planId: plan.id, message: body.message });
        const done = consult.choose(r.memberId, r.id, proposal.id);
        logConnected(r.memberId, user.id, grant);
        return done;
      });
      json(res, 200, { request: requestFor(out.request, user.id), sub: subOut(out.sub) });
    }),
    'POST /api/consult/requests/decline': guard('consult.write', async (req, res, user) => {
      const body = await readBody(req);
      const r = consult.declineRequest(user.id, idOf(body.id), body.note);
      json(res, 200, { request: requestFor(r, user.id) });
    }),
    'GET /api/consult/clients': guard('consult.read', async (req, res, user) => {
      if (!isTrainer(user.id)) fail(403, 'not-trainer', 'only trainers have clients');
      settle(s => s.trainerId === user.id);
      const subs = consult.subsOfTrainer(user.id);
      const charges = consult.chargesOfTrainer(user.id);
      const byMember = new Map();
      for (const s of subs) {
        const m = byMember.get(s.memberId) || { member: s.memberId === 'deleted' ? { id: null, name: '' } : person(s.memberId), subs: [], charges: [] };
        m.subs.push(subOut(s));
        byMember.set(s.memberId, m);
      }
      for (const c of charges) byMember.get(c.memberId)?.charges.push(chargeOut(c, false));
      for (const m of byMember.values()) m.charges.sort((a, b) => (a.dueDate < b.dueDate ? 1 : -1));
      // Everyone connected to me, so a plan can be offered to a member who came by code.
      const connected = org.get().grants.filter(g => g.kind === 'trainer' && g.granteeId === user.id && g.status === 'active').map(g => person(g.memberId));
      json(res, 200, { clients: [...byMember.values()], connected, today: today() });
    }),
    'POST /api/consult/plans/offer': guard('consult.write', async (req, res, user) => {
      if (!isTrainer(user.id)) fail(403, 'not-trainer', 'only trainers offer plans');
      const body = await readBody(req);
      const memberId = idOf(body.memberId);
      if (!memberId || !hasGrant(user.id, memberId)) fail(404, 'no-member', 'connect with them first');
      const s = consult.proposeSub({ trainerId: user.id, memberId, name: body.name, kind: body.kind, priceCents: body.priceCents, dueDay: body.dueDay });
      json(res, 200, { sub: subOut(s) });
    }),
    'POST /api/consult/plans/update': guard('consult.write', async (req, res, user) => {
      const body = await readBody(req);
      const s = consult.updateSub(user.id, idOf(body.id), body);
      json(res, 200, { sub: subOut(s) });
    }),
    'POST /api/consult/charges/mark': guard('consult.write', async (req, res, user) => {
      const body = await readBody(req);
      const c = consult.markCharge(user.id, idOf(body.id), body);
      json(res, 200, { charge: chargeOut(c, false) });
    }),
    'GET /api/consult/finance': guard('consult.read', async (req, res, user) => {
      if (!isTrainer(user.id)) fail(403, 'not-trainer', 'only trainers have a finance page');
      settle(s => s.trainerId === user.id);
      const months = Math.min(24, Math.max(3, Number(query(req).get('months')) || 6));
      const subs = consult.subsOfTrainer(user.id);
      const charges = consult.chargesOfTrainer(user.id);
      const entries = consult.entriesOf(user.id);
      const names = new Map();
      const nm = id => { if (!names.has(id)) names.set(id, id === 'deleted' ? '' : nameOf(id)); return names.get(id); };
      json(res, 200, {
        summary: financeSummary({ subs, charges, entries, today: today(), months }),
        charges: charges.slice().sort((a, b) => (a.dueDate < b.dueDate ? 1 : -1)).slice(0, 400).map(c => ({ ...chargeOut(c, false), member: nm(c.memberId) })),
        entries: entries.slice().sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 400),
        today: today()
      });
    }),
    'POST /api/consult/entries': guard('consult.write', async (req, res, user) => {
      if (!isTrainer(user.id)) fail(403, 'not-trainer', 'only trainers keep books here');
      const body = await readBody(req);
      json(res, 200, { entry: consult.addEntry(user.id, body) });
    }),
    'POST /api/consult/entries/remove': guard('consult.write', async (req, res, user) => {
      const body = await readBody(req);
      json(res, 200, { entry: consult.removeEntry(user.id, idOf(body.id)) });
    }),

    /* ---------- the member ---------- */
    'GET /api/consult/mine': guard('consult.read', async (req, res, user) => {
      settle(s => s.memberId === user.id);
      const reqs = consult.get().requests.filter(r => r.memberId === user.id).sort((a, b) => b.created - a.created).slice(0, 30);
      const subs = consult.subsOfMember(user.id);
      const charges = consult.chargesOfMember(user.id);
      const trainerCard = uid => { const p = consult.profile(uid); return p ? card(p) : { id: uid, name: nameOf(uid), plans: [], specialties: [] }; };
      json(res, 200, {
        requests: reqs.map(r => ({
          id: r.id, status: r.status, created: r.created, planId: r.planId, form: r.form, board: !!r.board,
          trainer: r.trainerId ? trainerCard(r.trainerId) : null,
          offers: r.proposals.filter(p => p.status === 'open' || p.status === 'accepted').map(p => ({ id: p.id, status: p.status, name: p.name, kind: p.kind, priceCents: p.priceCents, message: p.message, at: p.at, trainer: trainerCard(p.trainerId) }))
        })),
        plans: subs.filter(s => s.memberId === user.id).map(s => ({ ...subOut(s), trainer: trainerCard(s.trainerId) })),
        charges: charges.slice().sort((a, b) => (a.dueDate < b.dueDate ? 1 : -1)).slice(0, 120).map(c => ({ ...chargeOut(c, true), trainer: person(c.trainerId) })),
        consent: currentConsent('consult'), defaults: TRAINER_DEFAULTS, today: today()
      });
    }),
    'POST /api/consult/request': guard('consult.request', async (req, res, user) => {
      const body = await readBody(req);
      if (!consentCurrent('consult', body.consent)) return json(res, 409, { error: 'the consent text changed, please read it again', code: 'consent-outdated', consent: currentConsent('consult') });
      const trainerId = body.trainerId ? idOf(body.trainerId) : null;
      if (trainerId) {
        const p = consult.profile(trainerId);
        if (!p || !listed(p)) fail(404, 'no-trainer', 'no such trainer');
        if (p.accepting === false) fail(409, 'not-accepting', 'this trainer takes no new clients right now');
        if (body.planId && !consult.planOf(trainerId, body.planId)?.active) fail(404, 'no-plan', 'that plan is not offered any more');
      }
      const scopes = cleanScopes(body.scopes || TRAINER_DEFAULTS);
      if (sharesNothing(scopes)) fail(400, 'nothing-shared', 'share at least one category');
      const r = consult.createRequest({ memberId: user.id, trainerId, planId: trainerId ? idOf(body.planId) : null, form: cleanForm(body.form),
        history: body.withHistory ? historyOf(user.id) : null, scopes, lang: body.lang, consentV: currentConsent('consult').v });
      audit?.(req, 'consult.request', { user, msg: trainerId ? 'direct' : 'board' });
      json(res, 200, { request: { id: r.id, status: r.status } });
    }),
    'POST /api/consult/request/cancel': guard('consult.write', async (req, res, user) => {
      const body = await readBody(req);
      const r = consult.cancelRequest(user.id, idOf(body.id));
      json(res, 200, { request: { id: r.id, status: r.status } });
    }),
    'POST /api/consult/request/choose': guard('consult.write', async (req, res, user) => {
      const body = await readBody(req);
      const r = consult.request(idOf(body.id));
      if (!r || r.memberId !== user.id) fail(404, 'no-request', 'no such request');
      if (r.status !== 'open') fail(409, 'not-open', 'that request is closed');
      const p = r.proposals.find(x => x.id === body.offerId && x.status === 'open');
      if (!p) fail(404, 'no-proposal', 'that offer is not there any more');
      if (!isTrainer(p.trainerId) || !alive(p.trainerId)) fail(409, 'not-trainer', 'that trainer cannot take clients right now');
      const out = connectThen({ memberId: user.id, trainerId: p.trainerId, scopes: r.scopes, lang: r.lang }, grant => {
        const done = consult.choose(user.id, r.id, p.id);
        logConnected(user.id, p.trainerId, grant);
        return done;
      });
      json(res, 200, { plan: subOut(out.sub), trainer: person(p.trainerId) });
    }),
    'POST /api/consult/plans/answer': guard('consult.write', async (req, res, user) => {
      const body = await readBody(req);
      const s = consult.answerSub(user.id, idOf(body.id), !!body.accept);
      json(res, 200, { plan: subOut(s) });
    }),
    'POST /api/consult/plans/cancel': guard('consult.write', async (req, res, user) => {
      const body = await readBody(req);
      json(res, 200, { plan: subOut(consult.endSubByMember(user.id, idOf(body.id))) });
    }),
    'POST /api/consult/charges/claim': guard('consult.write', async (req, res, user) => {
      const body = await readBody(req);
      json(res, 200, { charge: chargeOut(consult.claimCharge(user.id, idOf(body.id)), true) });
    })
  };
  return { routes };
}
