// The consultancy's pure helpers: money typed the Brazilian way, the chart's bars, the CSV, and
// the consent text the app translates matching the server's canonical one (api/consent.js).
import { describe, it, expect } from 'vitest'
import { parseMoney, changePct, barHeights, financeCsv, formHeadline, CONSULT_CONSENT, initials } from './consult.ts'
import { CONSENT_TEXTS } from '../../../api/consent.js'

describe('consult helpers', () => {
  it('reads amounts the way people type them', () => {
    expect(parseMoney('199,90')).toBe(19990)
    expect(parseMoney('R$ 1.250,00')).toBe(125000)
    expect(parseMoney('1.250')).toBe(125000)
    expect(parseMoney('80')).toBe(8000)
    expect(parseMoney('80.5')).toBe(8050)
    expect(parseMoney('')).toBe(null)
    expect(parseMoney('abc')).toBe(null)
    expect(parseMoney('999999')).toBe(null)
  })
  it('compares months, and says nothing without a month before', () => {
    expect(changePct(12000, 10000)).toBe(20)
    expect(changePct(5000, 10000)).toBe(-50)
    expect(changePct(5000, 0)).toBe(null)
  })
  it('scales the bars to the tallest month', () => {
    expect(barHeights([{ received: 100, expenses: 50 }, { received: 200, expenses: 0 }])).toEqual([{ received: 0.5, expenses: 0.25 }, { received: 1, expenses: 0 }])
    expect(barHeights([{ received: 0, expenses: 0 }])).toEqual([{ received: 0, expenses: 0 }])
  })
  it('writes a CSV a pt-BR spreadsheet opens', () => {
    const csv = financeCsv([{ id: 'c', subId: 's', period: '2026-12', name: 'Online', amountCents: 19990, dueDate: '2026-12-05', status: 'paid', state: 'paid', paidAt: Date.parse('2026-12-06T12:00:00Z'), method: 'pix', claimedAt: null, member: 'Lea "L"' }],
      [{ id: 'e', kind: 'expense', amountCents: 5000, label: 'Aluguel', date: '2026-12-02' }])
    const lines = csv.trim().split('\r\n')
    expect(lines).toHaveLength(3)
    expect(lines[1]).toBe('"2026-12-06";"Charge";"Lea ""L""";"Online";"199,90";"Paid"')
    expect(lines[2]).toContain('"-50,00"')
  })
  it('sums a form up in a line', () => {
    expect(formHeadline({ goal: 'hypertrophy', level: 'beginner', days: 3, age: 30 })).toBe('Build muscle · Beginner · 3x a week · 30 years')
    expect(formHeadline({})).toBe('')
    expect(initials('Ana Maria Souza')).toBe('AM')
  })
  it('knows the server’s consent text word for word', () => {
    expect(CONSULT_CONSENT).toBe(CONSENT_TEXTS.consult.text)
  })
})
