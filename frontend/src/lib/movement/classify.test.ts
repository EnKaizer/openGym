import { describe, expect, it } from 'vitest'
import { EXDB } from '../exercises-data.js'
import { cameraKind, cameraMatch } from './classify.ts'
import { PATTERNS } from './patterns.ts'
import pt from '../../movement-locales/pt.ts'

const byName = (n: string) => {
  const e = (EXDB as { n: string }[]).find(x => x.n === n)
  if (!e) throw new Error('not in the catalogue: ' + n)
  return e
}

describe('which pattern judges an exercise', () => {
  // The exercises most people log, by their catalogue name, and what judges them.
  const COMMON: [string, string][] = [
    ['barbell full squat', 'squat'], ['barbell bench press', 'benchPress'], ['dumbbell bench press', 'benchPress'],
    ['barbell incline bench press', 'benchPress'], ['lever chest press', 'benchPress'], ['barbell deadlift', 'deadlift'],
    ['barbell sumo deadlift', 'deadlift'], ['trap bar deadlift', 'deadlift'], ['barbell romanian deadlift', 'rdl'],
    ['dumbbell stiff leg deadlift', 'rdl'], ['barbell good morning', 'rdl'], ['barbell hip thrust', 'hipThrust'],
    ['dumbbell glute bridge', 'hipThrust'], ['dumbbell lunge', 'lunge'], ['dumbbell bulgarian split squat', 'lunge'],
    ['barbell rear lunge', 'lunge'], ['sled 45° leg press', 'legPress'], ['lever leg extension', 'legExtension'],
    ['lever lying leg curl', 'legCurl'], ['barbell standing military press', 'overheadPress'], ['dumbbell seated shoulder press', 'overheadPress'],
    ['dumbbell arnold press', 'overheadPress'], ['push-up', 'pushUp'], ['diamond push-up', 'pushUp'], ['kneeling push-up (male)', 'kneePushUp'],
    ['pull-up', 'pullUp'], ['chin-up', 'pullUp'], ['cable lat pulldown full range of motion', 'latPulldown'],
    ['barbell bent over row', 'row'], ['dumbbell one arm bent over row', 'row'], ['cable seated row', 'row'], ['inverted row', 'row'],
    ['barbell upright row', 'uprightRow'], ['barbell shrug', 'shrug'], ['barbell curl', 'curl'], ['dumbbell hammer curl', 'curl'],
    ['barbell preacher curl', 'supportedCurl'], ['cable pushdown', 'tricepsPushdown'], ['ez barbell lying triceps extension', 'tricepsOverhead'],
    ['dumbbell lateral raise', 'lateralRaise'], ['dumbbell front raise', 'frontRaise'], ['dumbbell fly', 'fly'], ['lever pec deck fly', 'fly'],
    ['dumbbell rear delt fly', 'fly'], ['chest dip', 'dip'], ['bench dip (knees bent)', 'dip'], ['lever seated calf raise', 'seatedCalfRaise'],
    ['barbell standing calf raise', 'calfRaise'], ['crunch floor', 'crunch'], ['sit-up v. 2', 'sitUp'], ['hanging leg raise', 'legRaise'],
    ['hanging knee raise', 'kneeRaise'], ['front plank', 'plank'], ['bodyweight wall squat', 'wallSit'], ['jumping jack', 'jumpingJack'],
    ['burpee', 'burpee'], ['mountain climber', 'mountainClimber'],
  ]
  it.each(COMMON)('%s → %s', (name, kind) => {
    expect(cameraKind(byName(name))).toBe(kind)
  })

  it('leaves out what no single picture can judge fairly', () => {
    for (const n of ['barbell snatch', 'kettlebell swing', 'dumbbell farmers walk', 'assault bike run', 'russian twist', 'seated hamstring stretch', 'box jump', 'archer push up', 'dumbbell squat to press'])
      if ((EXDB as { n: string }[]).some(e => e.n === n)) expect(cameraKind(byName(n)), n).toBeNull()
  })
  it('reads one-arm and one-leg variants as one side at a time', () => {
    expect(cameraMatch(byName('dumbbell one arm bent over row'))).toEqual({ kind: 'row', oneSide: true })
    expect(cameraMatch(byName('barbell curl'))!.oneSide).toBe(false)
  })
  it('takes custom exercises by their own name, Portuguese too', () => {
    expect(cameraKind({ id: 'c1', n: 'Supino reto' })).toBe('benchPress')
    expect(cameraKind({ id: 'c2', n: 'Remada curvada' })).toBe('row')
    expect(cameraKind({ id: 'c3', n: 'Rosca direta' })).toBe('curl')
    expect(cameraKind({ id: 'c4', n: 'Agachamento livre' })).toBe('squat')
    expect(cameraKind({ id: 'c5', n: 'Elevação lateral' })).toBe('lateralRaise')
    expect(cameraKind({ id: 'c6', n: 'Alongamento de posterior' })).toBeNull()
    expect(cameraKind(null)).toBeNull()
  })
  it('covers a good part of the catalogue, every pattern used at least once', () => {
    const kinds = new Map<string, number>()
    for (const e of EXDB as { id: string; n: string }[]) { const k = cameraKind(e); if (k) kinds.set(k, (kinds.get(k) || 0) + 1) }
    const total = [...kinds.values()].reduce((a, b) => a + b, 0)
    expect(total).toBeGreaterThan(1500)
    for (const id of Object.keys(PATTERNS)) expect(kinds.get(id) ?? 0, id).toBeGreaterThan(0)
  })
})

describe('camera copy', () => {
  it('has Portuguese for every pattern line', () => {
    for (const p of Object.values(PATTERNS)) for (const s of [p.name, p.setup, ...p.checks.flatMap(c => [c.label, c.tip])]) expect(pt[s], s).toBeTruthy()
  })
  it('keeps the {n} placeholders', () => {
    for (const [k, v] of Object.entries(pt)) expect((v.match(/\{\d\}/g) || []).sort(), k).toEqual((k.match(/\{\d\}/g) || []).sort())
  })
})
