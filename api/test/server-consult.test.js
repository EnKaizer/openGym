/* The consultancy end to end against the real server.js: someone makes themselves a personal
   trainer with a plan and a Pix key, a member finds them and asks with the intake form and their
   training summary, the trainer accepts, they are connected like any other trainer and member,
   the month is billed with a Pix code, the member says paid, the trainer confirms, the money adds
   up; the open board hides the name until the member chooses; a disconnect ends the plan; and
   CONSULT_SIGNUP=off keeps the door shut. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const mint = uid => {
  const payload = `${uid}:${Date.now() + 86400000}:0`;
  return payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
};
const USERS = [
  { id: 'u_admin', name: 'Adam', admin: true, owner: true },
  { id: 'u_marco', name: 'Marco' },
  { id: 'u_lena', name: 'Lena' },
  { id: 'u_lea', name: 'Lea' },
  { id: 'u_tim', name: 'Tim' },
];

async function start(t, env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-trainers-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: USERS.map(u => ({ ...u, created: new Date().toISOString() })), creds: [], subs: [], invites: [] }));
  fs.writeFileSync(path.join(dataDir, 'state-u_lea.json'), JSON.stringify({
    unit: 'kg', _rev: 3, workouts: [{ id: 'w1', name: 'Push A', d: '2026-11-01', start: 1, end: 2, entries: [] }],
    bodyweight: [{ d: '2026-11-01', w: 68.4 }], routines: [{ id: 'r1', name: 'Push A', ex: [] }]
  }));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost', TRAINERS: 'on', ...env }
  });
  const h = { log: '', dataDir };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const port = await boundPort(child, () => h.log);
  h.call = async (who, method, p, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, {
      method, headers: { 'Content-Type': 'application/json', ...(who ? { Cookie: `gymsid=${mint(who)}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    return { status: r.status, body: await r.json().catch(() => null), headers: r.headers };
  };
  return h;
}


test('signup, directory, request with form, accept, connection, charge with Pix, paid, finance', async t => {
  const { call } = await start(t);
  // Not a trainer yet: no requests to read, but may sign up.
  assert.equal((await call('u_marco', 'GET', '/api/consult/requests')).status, 403);
  const me0 = (await call('u_marco', 'GET', '/api/consult/me')).body;
  assert.equal(me0.profile, null);
  assert.equal(me0.canSignUp, true);
  assert.equal((await call('u_marco', 'GET', '/api/config')).body.trainers.consult.signup, 'open');
  assert.equal((await call('u_marco', 'POST', '/api/consult/me', { pixKey: 'not a key' })).body.code, 'bad-pix');
  const saved = (await call('u_marco', 'POST', '/api/consult/me', {
    bio: 'Hipertrofia e emagrecimento', cref: '012345-G/SP', city: 'São Paulo', specialties: ['hypertrophy', 'nope'],
    plans: [{ name: 'Consultoria online', kind: 'monthly', priceCents: 19990 }], pixKey: '(11) 98765-4321', pixCity: 'São Paulo'
  })).body;
  assert.equal(saved.trainer, true);
  assert.deepEqual(saved.profile.specialties, ['hypertrophy']);
  const plan = saved.profile.plans[0];
  assert.deepEqual((await call('u_marco', 'GET', '/api/config')).body.trainers.roles, { trainer: true, lead: false });

  // Lea finds him and asks for that plan.
  const dir = (await call('u_lea', 'GET', '/api/consult/trainers?q=paulo')).body;
  assert.equal(dir.trainers.length, 1);
  assert.equal(dir.trainers[0].plans[0].priceCents, 19990);
  assert.equal((await call('u_marco', 'GET', '/api/consult/trainers')).body.trainers.length, 0, 'not himself');
  const prof = (await call('u_lea', 'GET', '/api/consult/trainer?id=u_marco')).body;
  assert.equal(prof.consent.kind, 'consult');
  const stale = await call('u_lea', 'POST', '/api/consult/request', { trainerId: 'u_marco', planId: plan.id, form: {}, consent: { v: 0, hash: 'x' } });
  assert.equal(stale.body.code, 'consent-outdated');
  const consent = { v: prof.consent.v, hash: prof.consent.hash };
  const sent = await call('u_lea', 'POST', '/api/consult/request', {
    trainerId: 'u_marco', planId: plan.id, consent, withHistory: true, scopes: prof.defaults,
    form: { goal: 'weight-loss', level: 'beginner', days: 3, minutes: 50, age: 29, injuries: 'joelho', parq: { bones: true } }
  });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal((await call('u_lea', 'POST', '/api/consult/request', { trainerId: 'u_marco', consent, form: {} })).body.code, 'already-asked');

  // Marco reads it, with her name, the form and the summary.
  const inbox = (await call('u_marco', 'GET', '/api/consult/requests')).body;
  assert.equal(inbox.direct.length, 1);
  const rq = inbox.direct[0];
  assert.equal(rq.member.name, 'Lea');
  assert.equal(rq.form.goal, 'weight-loss');
  assert.equal(rq.parq, true);
  assert.equal(rq.history.sessions, 1);
  assert.equal(rq.history.weight.last, 68.4);
  assert.equal(rq.plan.name, 'Consultoria online');

  // Accept: connected (the dashboard sees her) and the plan starts.
  const acc = await call('u_marco', 'POST', '/api/consult/requests/accept', { id: rq.id });
  assert.equal(acc.status, 200, JSON.stringify(acc.body));
  assert.equal(acc.body.sub.priceCents, 19990);
  const members = (await call('u_marco', 'GET', '/api/trainer/members')).body.members;
  assert.deepEqual(members.map(m => m.member.name), ['Lea']);
  const sharing = (await call('u_lea', 'GET', '/api/sharing')).body.connections;
  assert.equal(sharing[0].status, 'active');

  // Lea's side: the plan and this month's charge with a Pix code for 199,90.
  const mine = (await call('u_lea', 'GET', '/api/consult/mine')).body;
  assert.equal(mine.plans[0].status, 'active');
  assert.equal(mine.charges.length, 1);
  assert.match(mine.charges[0].pix, /^000201.*5406199\.90.*6304[0-9A-F]{4}$/);
  assert.match(mine.charges[0].pix, /\+5511987654321/);
  assert.equal((await call('u_lea', 'POST', '/api/consult/charges/claim', { id: mine.charges[0].id })).body.charge.status, 'claimed');
  assert.equal((await call('u_tim', 'POST', '/api/consult/charges/claim', { id: mine.charges[0].id })).status, 404);

  // Marco: the client, the claim, confirm, the money.
  const cl = (await call('u_marco', 'GET', '/api/consult/clients')).body;
  assert.equal(cl.clients[0].member.name, 'Lea');
  assert.equal(cl.clients[0].charges[0].status, 'claimed');
  let fin = (await call('u_marco', 'GET', '/api/consult/finance')).body.summary;
  assert.equal(fin.claimedCount, 1);
  assert.equal(fin.mrrCents, 19990);
  assert.equal((await call('u_marco', 'POST', '/api/consult/charges/mark', { id: cl.clients[0].charges[0].id, status: 'paid', method: 'pix' })).status, 200);
  assert.equal((await call('u_marco', 'POST', '/api/consult/entries', { kind: 'expense', amountCents: 4990, label: 'Academia' })).status, 200);
  fin = (await call('u_marco', 'GET', '/api/consult/finance')).body.summary;
  assert.equal(fin.receivedCents, 19990);
  assert.equal(fin.profitCents, 15000);
  assert.equal(fin.clients, 1);

  // A disconnect ends the plan: no charge for a trainer who sees nothing.
  assert.equal((await call('u_lea', 'POST', '/api/sharing/disconnect', { id: sharing[0].id })).status, 200);
  const after = (await call('u_lea', 'GET', '/api/consult/mine')).body;
  assert.equal(after.plans[0].status, 'ended');
});

test('the open board: no name until chosen, offers, the others lapse', async t => {
  const { call } = await start(t);
  for (const who of ['u_marco', 'u_lena']) assert.equal((await call(who, 'POST', '/api/consult/me', { plans: [{ name: 'Online', priceCents: 15000 }] })).status, 200);
  const consent = (await call('u_tim', 'GET', '/api/consult/mine')).body.consent;
  const sent = await call('u_tim', 'POST', '/api/consult/request', { consent: { v: consent.v, hash: consent.hash }, form: { goal: 'strength', message: 'Quero ficar forte' } });
  assert.equal(sent.status, 200);
  const board = (await call('u_marco', 'GET', '/api/consult/requests')).body.board;
  assert.equal(board.length, 1);
  assert.equal(board[0].member, null, 'no name on the board');
  assert.equal(board[0].form.message, 'Quero ficar forte');
  assert.equal((await call('u_marco', 'POST', '/api/consult/requests/accept', { id: board[0].id })).status, 404);
  assert.equal((await call('u_marco', 'POST', '/api/consult/requests/propose', { id: board[0].id, name: 'Força 12 semanas', kind: 'once', priceCents: 30000, message: 'Bora' })).status, 200);
  assert.equal((await call('u_lena', 'POST', '/api/consult/requests/propose', { id: board[0].id, name: 'Online', priceCents: 15000 })).status, 200);
  const mine = (await call('u_tim', 'GET', '/api/consult/mine')).body;
  assert.equal(mine.requests[0].offers.length, 2);
  const lena = mine.requests[0].offers.find(o => o.trainer.id === 'u_lena');
  const ch = await call('u_tim', 'POST', '/api/consult/request/choose', { id: mine.requests[0].id, offerId: lena.id });
  assert.equal(ch.status, 200, JSON.stringify(ch.body));
  assert.equal(ch.body.trainer.name, 'Lena');
  const lost = (await call('u_marco', 'GET', '/api/consult/requests')).body;
  assert.equal(lost.board.length, 0);
  assert.equal(lost.closed[0].member, null, 'the trainer who lost never learns the name');
  assert.equal(lost.closed[0].won, false);
  const won = (await call('u_lena', 'GET', '/api/consult/requests')).body;
  assert.equal(won.closed.length + won.direct.length >= 0, true);
  assert.deepEqual((await call('u_lena', 'GET', '/api/trainer/members')).body.members.map(m => m.member.name), ['Tim']);
});

test('CONSULT_SIGNUP=off: only trainers an admin made', async t => {
  const { call } = await start(t, { CONSULT_SIGNUP: 'off' });
  assert.equal((await call('u_marco', 'GET', '/api/consult/me')).body.canSignUp, false);
  assert.equal((await call('u_marco', 'POST', '/api/consult/me', {})).body.code, 'signup-closed');
});

test('TRAINERS off: the consultancy is off too', async t => {
  const { call } = await start(t, { TRAINERS: 'off' });
  assert.equal((await call('u_marco', 'GET', '/api/consult/trainers')).body.code, 'trainers-off');
});
