/* The consultancy's pure parts: the Pix code, the intake form, the monthly charges (made once per
   month, never while paused, never after the end) and the finance summary. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc16, pixPayload, pixKeyKind, normalizePixKey, asciiOnly } from '../trainers/pix.js';
import { createConsultStore, cleanForm, parqFlag, addMonths, dueDateOf, ConsultError } from '../trainers/consult-store.js';
import { financeSummary, chargeState } from '../trainers/finance.js';

test('pix: the CRC of the Banco Central example, and a code that checks itself', () => {
  const bcb = '00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***6304';
  assert.equal(crc16(bcb), '1D3D');
  const code = pixPayload({ key: '123e4567-e12b-12d1-a456-426655440000', name: 'Fulano de Tal', city: 'Brasília', amountCents: 25050, txid: 'ch_ab-c', description: 'Consultoria' });
  assert.ok(code.startsWith('000201'));
  assert.match(code, /5406250\.50/);
  assert.match(code, /5913FULANO DE TAL/);
  assert.match(code, /6008BRASILIA/);
  assert.match(code, /62090505chabc/);
  assert.equal(code.slice(-4), crc16(code.slice(0, -4)));
});

test('pix: keys of every kind, and nonsense refused', () => {
  assert.equal(pixKeyKind('123.456.789-09'), 'cpf');
  assert.equal(normalizePixKey('123.456.789-09'), '12345678909');
  assert.equal(pixKeyKind('12.345.678/0001-90'), 'cnpj');
  assert.equal(pixKeyKind('(11) 98765-4321'), 'phone');
  assert.equal(normalizePixKey('(11) 98765-4321'), '+5511987654321');
  assert.equal(normalizePixKey('+55 11 98765-4321'), '+5511987654321');
  assert.equal(pixKeyKind('Coach@Mail.com'), 'email');
  assert.equal(normalizePixKey('Coach@Mail.com'), 'coach@mail.com');
  assert.equal(pixKeyKind('hello'), null);
  assert.equal(pixPayload({ key: 'hello', amountCents: 100 }), null);
  assert.equal(asciiOnly('São João ção', 25), 'SAO JOAO CAO');
});

test('the intake form keeps what it knows, bounded, and flags a yes in the PAR-Q', () => {
  const f = cleanForm({ goal: 'hypertrophy', level: 'pro', days: 9, minutes: 60, age: 31, weightKg: 80.26, injuries: ' ombro direito ', parq: { heart: false, bones: true, nope: true }, evil: 'x' });
  assert.deepEqual(f, { goal: 'hypertrophy', minutes: 60, age: 31, weightKg: 80.3, injuries: 'ombro direito', parq: { heart: false, bones: true } });
  assert.equal(parqFlag(f), true);
  assert.equal(parqFlag(cleanForm({ parq: { heart: false } })), false);
});

test('months and due dates', () => {
  assert.equal(addMonths('2026-12', 1), '2027-01');
  assert.equal(addMonths('2027-01', -1), '2026-12');
  assert.equal(dueDateOf('2027-02', 31), '2027-02-28');
  assert.equal(dueDateOf('2026-12', 5), '2026-12-05');
});

function clock(iso) {
  let t = Date.parse(iso + 'T12:00:00Z');
  return { now: () => t, set: d => { t = Date.parse(d + 'T12:00:00Z'); } };
}

test('a monthly plan bills each month once, skips a paused month, stops at the end', () => {
  const c = clock('2026-10-10');
  const s = createConsultStore({ now: c.now });
  s.saveProfile('t1', { plans: [{ name: 'Online', priceCents: 20000 }] }, { name: 'Marco' });
  const r = s.createRequest({ memberId: 'm1', trainerId: 't1', form: { goal: 'health' }, scopes: {} });
  const { proposal } = s.propose('t1', r.id, { planId: s.profile('t1').plans[0].id });
  const { sub } = s.choose('m1', r.id, proposal.id);
  assert.equal(sub.dueDay, 10);
  assert.equal(s.chargesOfMember('m1').length, 1, 'the first month is due on the day it starts');
  assert.equal(s.chargesOfMember('m1')[0].dueDate, '2026-10-10');
  c.set('2026-12-02');
  assert.deepEqual(s.chargesOfTrainer('t1').map(x => x.period), ['2026-10', '2026-11', '2026-12']);
  assert.equal(s.chargesOfTrainer('t1').length, 3, 'reading again makes nothing new');
  assert.equal(s.chargesOfTrainer('t1')[2].dueDate, '2026-12-10');
  s.updateSub('t1', sub.id, { status: 'paused' });
  c.set('2027-01-15');
  assert.equal(s.chargesOfTrainer('t1').length, 3, 'nothing while paused');
  s.updateSub('t1', sub.id, { status: 'active', priceCents: 25000 });
  c.set('2027-02-11');
  const ch = s.chargesOfTrainer('t1');
  assert.deepEqual(ch.map(x => x.period), ['2026-10', '2026-11', '2026-12', '2027-02']);
  assert.equal(ch[3].amountCents, 25000);
  s.endSubByMember('m1', sub.id);
  c.set('2027-05-01');
  assert.equal(s.chargesOfTrainer('t1').length, 4);
});

test('offers: only open requests, one offer per trainer, others lapse when one is chosen', () => {
  const c = clock('2026-12-01');
  const s = createConsultStore({ now: c.now });
  const r = s.createRequest({ memberId: 'm1', trainerId: null, form: {}, scopes: {} });
  assert.throws(() => s.createRequest({ memberId: 'm1', trainerId: null, form: {}, scopes: {} }), e => e instanceof ConsultError && e.code === 'already-asked');
  s.propose('t1', r.id, { name: 'A', priceCents: 10000 });
  s.propose('t1', r.id, { name: 'A2', priceCents: 9000 });
  const b = s.propose('t2', r.id, { name: 'B', kind: 'once', priceCents: 15000 }).proposal;
  assert.equal(s.request(r.id).proposals.length, 2);
  assert.equal(s.request(r.id).proposals[0].priceCents, 9000);
  assert.throws(() => s.propose('m1', r.id, { priceCents: 1 }), e => e.code === 'no-request');
  const out = s.choose('m1', r.id, b.id);
  assert.equal(out.sub.kind, 'once');
  assert.deepEqual(s.request(r.id).proposals.map(p => p.status), ['lapsed', 'accepted']);
  assert.equal(s.request(r.id).trainerId, 't2');
  assert.throws(() => s.propose('t3', r.id, { priceCents: 1 }), e => e.code === 'not-open');
  c.set('2027-03-01');
  assert.equal(s.chargesOfMember('m1').length, 1, 'a one-off plan bills once');
});

test('charges: the member claims, the trainer confirms; strangers get 404', () => {
  const c = clock('2026-12-01');
  const s = createConsultStore({ now: c.now });
  const r = s.createRequest({ memberId: 'm1', trainerId: 't1', form: {}, scopes: {} });
  const p = s.propose('t1', r.id, { name: 'X', priceCents: 5000 }).proposal;
  s.choose('m1', r.id, p.id);
  const ch = s.chargesOfMember('m1')[0];
  assert.throws(() => s.claimCharge('m2', ch.id), e => e.status === 404);
  assert.equal(s.claimCharge('m1', ch.id).status, 'claimed');
  assert.throws(() => s.markCharge('t2', ch.id, { status: 'paid' }), e => e.status === 404);
  const paid = s.markCharge('t1', ch.id, { status: 'paid', method: 'cash' });
  assert.equal(paid.method, 'cash');
  assert.ok(paid.paidAt);
});

test('finance: month, late, recurring, by plan, six months', () => {
  const today = '2026-12-15';
  const subs = [
    { id: 's1', memberId: 'a', name: 'Online', kind: 'monthly', priceCents: 20000, status: 'active' },
    { id: 's2', memberId: 'b', name: 'Online', kind: 'monthly', priceCents: 30000, status: 'active' },
    { id: 's3', memberId: 'c', name: 'Avulso', kind: 'once', priceCents: 15000, status: 'active' },
    { id: 's4', memberId: 'd', name: 'Online', kind: 'monthly', priceCents: 20000, status: 'ended', end: '2026-12-01' },
  ];
  const at = d => Date.parse(d + 'T12:00:00Z');
  const charges = [
    { id: 'c1', subId: 's1', memberId: 'a', period: '2026-12', amountCents: 20000, dueDate: '2026-12-05', status: 'paid', paidAt: at('2026-12-05') },
    { id: 'c2', subId: 's2', memberId: 'b', period: '2026-12', amountCents: 30000, dueDate: '2026-12-10', status: 'open' },
    { id: 'c3', subId: 's3', memberId: 'c', period: '2026-12', amountCents: 15000, dueDate: '2026-12-20', status: 'claimed' },
    { id: 'c4', subId: 's1', memberId: 'a', period: '2026-11', amountCents: 20000, dueDate: '2026-11-05', status: 'paid', paidAt: at('2026-11-06') },
    { id: 'c5', subId: 's4', memberId: 'd', period: '2026-11', amountCents: 20000, dueDate: '2026-11-01', status: 'waived' },
  ];
  const entries = [{ kind: 'expense', amountCents: 5000, date: '2026-12-02' }, { kind: 'income', amountCents: 8000, date: '2026-12-03' }];
  const f = financeSummary({ subs, charges, entries, today, months: 6 });
  assert.equal(f.receivedCents, 28000);
  assert.equal(f.expensesCents, 5000);
  assert.equal(f.profitCents, 23000);
  assert.equal(f.lateCents, 30000);
  assert.equal(f.lateCount, 1);
  assert.equal(f.toReceiveCents, 15000);
  assert.equal(f.claimedCount, 1);
  assert.equal(f.mrrCents, 50000);
  assert.equal(f.clients, 3);
  assert.equal(f.avgTicketCents, 25000);
  assert.equal(f.churn30, 1);
  assert.equal(f.series.length, 6);
  assert.equal(f.series[4].received, 20000);
  assert.equal(f.byPlan[0].name, 'Online');
  assert.equal(chargeState(charges[1], today), 'late');
  assert.equal(chargeState(charges[2], today), 'claimed');
});
