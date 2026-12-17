/* The trainer's money in one picture (GET /api/consult/finance): what came in this month, what is
 * still to come, what is late, the recurring revenue, and month by month. Pure: it reads the lists
 * consult-store.js keeps and a date, and returns numbers in cents. */
import { periodOf, addMonths } from './consult-store.js';

const sum = (list, f = x => x.amountCents) => list.reduce((a, x) => a + (f(x) || 0), 0);
const paidPeriod = c => (c.paidAt ? new Date(c.paidAt).toISOString().slice(0, 7) : null);

/** A charge's state for the screens: 'paid', 'waived', 'claimed' (member says paid), 'late' or 'open'. */
export const chargeState = (c, today) => (c.status === 'open' && c.dueDate < today ? 'late' : c.status);

export function financeSummary({ subs = [], charges = [], entries = [], today, months = 6 }) {
  const cur = periodOf(today);
  const live = subs.filter(s => s.status === 'active');
  const monthly = live.filter(s => s.kind === 'monthly');
  const billable = charges.filter(c => c.status !== 'waived');
  const paid = billable.filter(c => c.status === 'paid');
  const open = billable.filter(c => c.status === 'open' || c.status === 'claimed');
  const late = open.filter(c => c.dueDate < today);
  const inMonth = (list, p) => list.filter(e => periodOf(e.date) === p);

  const series = [];
  for (let i = months - 1; i >= 0; i--) {
    const p = addMonths(cur, -i);
    const received = sum(paid.filter(c => paidPeriod(c) === p)) + sum(inMonth(entries.filter(e => e.kind === 'income'), p));
    const expenses = sum(inMonth(entries.filter(e => e.kind === 'expense'), p));
    series.push({ period: p, received, expenses, profit: received - expenses, billed: sum(billable.filter(c => c.period === p)) });
  }
  const now = series[series.length - 1];
  const before = series.length > 1 ? series[series.length - 2] : null;
  const mrr = sum(monthly, s => s.priceCents);
  const byPlan = new Map();
  for (const s of live) {
    const k = s.name || '';
    const b = byPlan.get(k) || { name: k, clients: 0, monthlyCents: 0 };
    b.clients++; if (s.kind === 'monthly') b.monthlyCents += s.priceCents;
    byPlan.set(k, b);
  }
  const ended30 = subs.filter(s => s.status === 'ended' && s.end && s.end >= addDaysISO(today, -30) && !s.declined).length;
  const clients = new Set(live.map(s => s.memberId)).size;
  return {
    period: cur,
    receivedCents: now.received,
    receivedBeforeCents: before ? before.received : 0,
    expensesCents: now.expenses,
    profitCents: now.profit,
    billedCents: now.billed,
    toReceiveCents: sum(open.filter(c => c.dueDate >= today)),
    lateCents: sum(late), lateCount: late.length,
    claimedCount: charges.filter(c => c.status === 'claimed').length,
    mrrCents: mrr,
    clients,
    avgTicketCents: monthly.length ? Math.round(mrr / monthly.length) : 0,
    churn30: ended30,
    allTimeCents: sum(paid) + sum(entries.filter(e => e.kind === 'income')),
    byPlan: [...byPlan.values()].sort((a, b) => b.monthlyCents - a.monthlyCents),
    series
  };
}

function addDaysISO(d, n) {
  const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}
