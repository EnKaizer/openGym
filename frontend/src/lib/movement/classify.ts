// Which movement pattern the camera judges an exercise by (patterns.ts), or none. Pure.
//
// The catalogue's 5,632 exercises are matched by their English name, equipment, body part and
// category (lib/exercises-data.js); a custom exercise by its own name, in English or Portuguese.
// Two-legged squats keep the hand-checked list of the squat engine (lib/squat/eligible.ts).
//
// Left out on purpose, and said so in the app: stretches, yoga, mobility, rehab, Pilates, combat,
// Olympic lifts, cardio machines, carries and walks, jumps and throws, twists and rotations,
// one-arm and one-leg balance work, and anything else no single picture of 33 body points can
// judge fairly. "No" is better than a score that means nothing.
import { isCameraSquat } from '../squat/eligible.ts'
import type { PatternId } from './patterns.ts'

export type CameraKind = 'squat' | PatternId

export interface ExerciseInfo {
  id?: string | null
  /** The catalogue's English name (EXDB `n`), or a custom exercise's own name. */
  n?: string
  eq?: string
  bp?: string
  tg?: string
  cat?: string
}

const SKIP_CATEGORIES = new Set(['stretching', 'yoga', 'mobility', 'rehab', 'pilates', 'combat', 'olympic'])
// Movements no rule here can judge: balance, ballistic, rotation, loaded travel, the machine
// hiding the body, or a stretch named as a hold.
const SKIP = /cross body|cross chest|criss|form check|towel|slide|suspender|iron cross|roller|wheel|jump rope|rope climb|battling|step[- ]?ups?|inchworm|bird dog|bear (plank|crawl)|pistol|single leg squat|one leg squat|shrimp|nordic|inverse|stretch|\bpose\b|massage|foam|\broll(ing)?\b|\bwalk|\brun\b|running|sprint|carry|farmer|march|crawl|\bjump(?!ing jack)|hop\b|hops\b|bound|skip|throw|toss|slam|\bswing\b|clean|snatch|jerk|thruster|turkish|get[- ]up|twist|rotation|rotary|woodchop|wood chop|windmill|halo|around the world|side bend|bicycle|flutter|scissor|hollow|v[- ]up|jackknife|l[- ]sit|handstand|muscle[- ]up|one arm (pull|chin)|single arm (pull|chin)|archer|typewriter|commando|clap|plyo|explosive|sled (push|pull|drag)|prowler|tire|battle rope|\bball\b(?! curl)|bosu|suspension|trx|isometric|iso hold|static|\bhang\b|dead hang|hanging (?!knee|leg)|wrist|finger|gripper|hand grip|grip (strength|trainer|squeeze)|neck|\bjaw|eye|tongue|breath/i
const SKIP_PT = /alongamento|ioga|mobilidade|caminhada|corrida|salto|pulo|arremesso|giro|rotação|rotacao|torção|torcao|prancha lateral dinâmica/i

// Two movements in one ("squat to press", "lunge with curl", "front raise and pullover"): no one
// pattern can judge both, so neither is judged.
const COMBO = /\b(and|complex|combo|into|plus)\b|\+|\bwith (a )?(single arm |one arm )?(row|press|curl|raise|fly|flye|punch|punches|push|pull|kick|twist|rotation|reach|squat|lunge|jump|hop|knee|rear|leg|crunch|tap)|(?<!(toes?|knees?|chest|bar|close)) to (?!(bar|chest|floor|box|bench|wall|ceiling|side|front)\b)\w|\bfrom plank|\s-\s/i
/** One arm or one leg at a time: the side that moves is the side judged. */
const ONE_SIDE = /single[- ]arm|one[- ]arm|single[- ]leg|one[- ]leg|unilateral|alternat|unilateral|um braço|um braco|uma perna|alternad/i

const HOLDS: ReadonlySet<CameraKind> = new Set(['plank', 'sidePlank', 'wallSit'])

type Rule = [RegExp, CameraKind, ((e: ExerciseInfo, n: string) => boolean)?]

// Order matters: the first match wins.
const RULES: Rule[] = [
  // holds
  [/\bside plank\b|prancha lateral/i, 'sidePlank', (e, n) => !/row|fly|reach|rotation|dip|crunch|raise|lift|kick|abduct|knee to|thread/.test(n)],
  [/\b(forearm |elbow |high |straight arm |front )?planks?\b(?!.*(jack|tap|row|reach|walk|up|down|to |rotation|twist|knee|climber|drag|pass|shoulder))|^prancha\b(?!.*(lateral|polichinelo))/i, 'plank', (e, n) => !/bear|bird|saw|kickback|extension|chinese|reverse|side|leg (lift|raise)|arm (lift|raise)|lateral raise|jack|ball|bosu|stability|slider|tap|step|butt|iron/.test(n)],
  [/wall sit|wall squat|cadeirinha|agachamento na parede/i, 'wallSit'],
  // conditioning
  [/jumping jacks?|star jumps?|polichinelo/i, 'jumpingJack', (e, n) => !/high knee|squat|plank|cross/.test(n)],
  [/burpees?(?!.*pull)/i, 'burpee', (e, n) => !/box|over|lateral|tuck|broad|jack/.test(n)],
  [/mountain climbers?|escalador/i, 'mountainClimber', (e, n) => !/cross|kick|lunge|twist|slider|spider|bridge|swing|feet on|side|leg lift|push up/.test(n)],
  // legs
  [/\bhack squat|leg press|leg[- ]press|leg-press|press de pernas|leg press 45/i, 'legPress'],
  [/leg extensions?|cadeira extensora|extensora/i, 'legExtension'],
  [/leg curls?|hamstring curls?|mesa flexora|cadeira flexora|flexora/i, 'legCurl', (e, n) => !/nordic|ball|slider|towel|glute ham/.test(n)],
  [/seated calf raise|panturrilha sentado/i, 'seatedCalfRaise'],
  [/calf raises?|heel raises?|elevação de panturrilha|elevacao de panturrilha|panturrilha em pé|gêmeos/i, 'calfRaise', (e, n) => !/seated|donkey|leg press|sled|reverse|toes? raise/.test(n)],
  [/hip thrusts?|glute bridges?|\bbridges?\b|frog pumps?|elevação pélvica|elevacao pelvica|ponte/i, 'hipThrust', (e, n) => !/shoulder bridge|wrestler|bridge pose|march|abduct|kick|reverse|side|press|pullover|hamstring|straight leg|table top|london|rear decline|hold|jack|pulse|standing|flexion/.test(n)],
  [/romanian|\brdl\b|stiff[- ]?leg(ged)?|straight[- ]leg deadlift|good ?mornings?|pull[- ]?through|levantamento terra romeno|stiff\b/i, 'rdl', (e, n) => !/sit up|squat|seated|kneeling|bent knee|hip supported/.test(n)],
  [/deadlifts?|rack pulls?|levantamento terra/i, 'deadlift', (e, n) => !/row|press|curl|high pull|kettlebell swing|toe touch|pass|one arm side|wall support|stepbox/.test(n)],
  [/lunges?|split squats?|bulgarian|step[- ]?back|afundo|avanço|avanco|passada|búlgaro|bulgaro/i, 'lunge', (e, n) => !/row|press|curl|raise|twist|lateral|side|cossack|curtsy|curtsey|jump|reach|kick|cardio|diagonal|high knee|pass|pulse|shift|pulldown|transverse|vibrate|adduction|crossover|extension|push up|pallof|hinge at hips/.test(n)],
  // push
  [/\bshrugs?\b|encolhimento/i, 'shrug', (e, n) => !/behind|overhead|rotation/.test(n)],
  [/\bdips?\b|mergulho|paralelas/i, 'dip', (e, n) => !/hip dip|plank|ring/.test(n)],
  [/knee(ling)? push[- ]?ups?|push[- ]?ups? \(on knees\)|kneeling (wide hand |close[- ]grip |diamond |incline )?push[- ]?ups?|flexão (de braço )?(com |de )?joelhos?|flexao (de braco )?(com |de )?joelhos?/i, 'kneePushUp', (e, n) => !/side|row|pullback|tap|rotation/.test(n)],
  [/push[- ]?ups?|press[- ]?ups?|flexão de braço|flexao de braco|^flexão\b|^flexao\b/i, 'pushUp', (e, n) => !/handstand|pike|one arm|single arm|walk|spider|t[- ]push|rotation|plus|shoulder tap|medicine|stability|on ball|hindu|dive|tiger|typewriter|staggered|lateral|side|plyo|jump|tap|clock|cobra|row|pullback|knee|corkscrew|cross arms|downward|drop|planche|grasshopper|release|scapula|kick|lay down|negative|hand by hand|jack|pull|toe|push up w|single leg|reverse|seal|superman|front raise|arm lift/.test(n)],
  [/shoulder press|overhead press|military press|arnold press|push press|\bz press|desenvolvimento|press militar/i, 'overheadPress', (e, n) => !/landmine|behind|bottoms up|push jerk|kick|squat|sit up|leg raise|face down|lying|incline/.test(n)],
  [/bench press|chest press|floor press|incline press|decline press|dumbbell press|close[- ]grip press|hex press|squeeze press|guillotine|supino|crucifixo inverso/i, 'benchPress', (e, n) => !/leg press|shoulder|overhead|landmine|svend|plate press|standing|kneeling|band low|squat|bridge|side lying/.test(n)],
  [/rear delt fly|reverse fly|reverse flye|bent[- ]over (lateral )?raise|rear lateral raise|\bfly\b|\bflyes?\b|\bflys\b|crossover|pec deck|peck deck|crucifixo|voador/i, 'fly', (e, n) => !/one arm|single arm|alternat|incline|decline|floor|tricep|hyght|elbow|knees at|chains/.test(n)],
  // pull
  [/pull[- ]?ups?|chin[- ]?ups?|barra fixa|^barra\b/i, 'pullUp', (e, n) => !/face pull|kipping|butterfly|l[- ]sit|scapula|negative|jumping|band pull|towel|rope/.test(n)],
  [/pulldowns?|pull[- ]downs?|puxada/i, 'latPulldown', (e, n) => !/straight arm|kneeling|bent over/.test(n)],
  [/upright rows?|remada alta/i, 'uprightRow'],
  [/\brows?\b|face pulls?|remada/i, 'row', (e, n) => !/superman|pulse|renegade|plank|squat|lunge|burpee|gorilla|rowing machine|ergometer|landmine|high row|partner|rear delt row/.test(n)],
  // arms and shoulders
  // An arm resting on a pad or the thigh (preacher, concentration, spider, incline, lying) is
  // judged without the "elbows still" and "body still" checks, which a supported arm fails by design.
  [/preacher curls?|concentration curls?|spider curls?|scott curls?|incline (dumbbell |db )?(biceps |hammer )?curls?|rosca scott|rosca concentrada|rosca (direta )?no banco inclinado/i, 'supportedCurl', (e, n) => !/leg|hamstring|wrist|reverse wrist|machine/.test(n)],
  [/\bcurls?\b|rosca/i, 'curl', (e, n) => !/leg|hamstring|nordic|wrist|reverse wrist|ball|finger|toe|cable crossover|lying|prone|drag|zottman|machine|overhead|high|behind|kneeling|crunch|squat/.test(n) && !/glute|hamstring|abs/.test(e.tg || '')],
  [/push[- ]?downs?|press[- ]?downs?|kickbacks?|tríceps (pulley|corda|coice)|triceps (pulley|corda|coice)|coice/i, 'tricepsPushdown', (e, n) => !/glute|donkey|hip|leg|lying|incline/.test(n) && !/glute|hamstring/.test(e.tg || '')],
  [/(triceps?|tricep) extensions?|skull ?crushers?|french press|overhead extension|lying extension|tríceps (testa|francês|frances)|triceps (testa|frances)/i, 'tricepsOverhead', (e, n) => !/kickback|pushdown|side triceps|towel|bodyweight|from plank|floor/.test(n)],
  [/lateral raises?|side raises?|lateral delt raises?|elevação lateral|elevacao lateral/i, 'lateralRaise', (e, n) => !/bent|rear|lying|incline|leaning|machine|front lateral/.test(n)],
  [/front raises?|elevação frontal|elevacao frontal/i, 'frontRaise', (e, n) => !/lying|incline|over ?head|high front|pullover/.test(n)],
  // core
  [/hanging leg raises?|lying leg raises?|leg raises?|leg lifts?|toes? to bar|elevação de pernas|elevacao de pernas/i, 'legRaise', (e, n) => !/side|lateral|standing|single|one leg|alternat|bent|flutter|scissor|knee|hip raise|kneeling|prone|four|quadruped/.test(n)],
  [/knee raises?|knee tucks?|knees to chest|captain'?s chair|elevação de joelhos|elevacao de joelhos/i, 'kneeRaise', (e, n) => !/side|oblique|twist|alternat|single|standing|step/.test(n)],
  [/sit[- ]?ups?|abdominal completo/i, 'sitUp', (e, n) => !/twist|v[- ]sit|bicycle|weighted ball|janda|butterfly|cross/.test(n)],
  [/\bcrunch(es)?\b|^abdominal( supra)?$/i, 'crunch', (e, n) => !/standing|overhead|bottle|groin|opposite|hip|lever|seated|machine|tuck|starfish|8 leg|negative|straight arm|activation|coaster|up\b|reverse|oblique|twist|bicycle|cable|kneeling|machine|side|cross|frog|stability|ball|bench|decline|incline|toe|heel|alternat|v[- ]|jack/.test(n)],
]

export interface CameraMatch {
  kind: CameraKind
  /** One arm or one leg at a time: the side that moves is read, whichever it is. */
  oneSide: boolean
}

/** The camera pattern for an exercise, or null when the camera cannot judge it. */
export function cameraMatch(ex: ExerciseInfo | null | undefined): CameraMatch | null {
  if (!ex) return null
  const name = String(ex.n ?? '').toLowerCase().trim()
  if (!name) return null
  if (isCameraSquat(ex.id, name)) return { kind: 'squat', oneSide: false }
  if (ex.cat && SKIP_CATEGORIES.has(ex.cat)) return null
  if (SKIP.test(name) || SKIP_PT.test(name) || COMBO.test(name)) return null
  for (const [re, kind, ok] of RULES) {
    if (!re.test(name)) continue
    if (ok && !ok(ex, name)) return null
    // A rep exercise done as a still hold ("glute bridge hold", an isometric push-up) has no reps.
    if (!HOLDS.has(kind) && (/\bhold\b|isometric|static|pause at/.test(name) || ex.cat === 'isometric')) return null
    return { kind, oneSide: ONE_SIDE.test(name) }
  }
  return null
}

export const cameraKind = (ex: ExerciseInfo | null | undefined): CameraKind | null => cameraMatch(ex)?.kind ?? null
