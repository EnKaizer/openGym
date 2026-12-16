// The movement patterns the camera judges, and how (docs/dev/CAMERA_MOVEMENT.md). Pure data and
// small readers over a Body.
//
// Every exercise the camera takes is one of these patterns (classify.ts). A pattern says:
// - the signal reps are counted on (an elbow, a knee, a hip angle, a height) and its value at
//   rest and at the far end of the movement, or for a hold, when the body is in position;
// - the numbers it reads off each frame (features);
// - the checks: which number, read where in the rep (at the far end, at rest, its smallest,
//   largest, swing over the rep, or how long the lowering took), graded on a straight line from
//   "full marks" (ok) to "zero" (bad), with a weight, the views it can be judged from, the joints
//   to draw red while it is off, and the tip to say.
//
// Thresholds follow common coaching cues (depth to 90° at the elbow on a push-up, full lockout,
// the torso still on a curl), then checked on 1,042 filmed sets with good and bad form
// (scripts/calibration, docs/dev/CAMERA_MOVEMENT.md): where people with good form routinely
// missed a mark, because MediaPipe reads a joint a little short of the real one, the mark moved to
// what good form measured. Patterns not in that dataset keep the cue values. A check a view
// cannot see is left out of the score, not passed. What 33 body points cannot see (the curve of
// the spine, the grip, the bar itself) is not judged at all, and the docs say so.
import { avg, lrDiff, sided, type Body, type Joint, type Side, type View } from './body.ts'

export type PatternId =
  | 'lunge' | 'deadlift' | 'rdl' | 'hipThrust' | 'legPress' | 'legExtension' | 'legCurl' | 'calfRaise' | 'seatedCalfRaise'
  | 'pushUp' | 'kneePushUp' | 'benchPress' | 'overheadPress' | 'dip' | 'fly'
  | 'pullUp' | 'latPulldown' | 'row' | 'uprightRow' | 'shrug'
  | 'curl' | 'supportedCurl' | 'tricepsPushdown' | 'tricepsOverhead' | 'lateralRaise' | 'frontRaise'
  | 'crunch' | 'sitUp' | 'legRaise' | 'kneeRaise'
  | 'plank' | 'sidePlank' | 'wallSit'
  | 'jumpingJack' | 'burpee' | 'mountainClimber'

/** Numbers read off one frame, by name; null when the points they need are not seen. */
export type Feat = Record<string, number | null>

/** Where in a rep a check reads its number:
 *  peak  at the frame furthest into the movement;   rest  at the frame nearest rest, before or after;
 *  min / max  over the rep;   range  largest minus smallest over the rep (a swing);
 *  mean  over the rep, or over a hold;   backMs  how long the way back to rest took;   outMs  the way out. */
export type At = 'peak' | 'rest' | 'min' | 'max' | 'range' | 'mean' | 'outMs' | 'backMs'

export interface CheckDef {
  id: string
  /** Short name in the list, and the tip said when it is the fault. English, the copy key. */
  label: string
  tip: string
  at: At
  key: string
  ok: number
  bad: number
  weight: number
  /** The views it can be judged from; every view when left out. */
  views?: readonly View[]
  /** Joints drawn red while the live number is off (only for numbers read over the whole rep). */
  warn?: readonly Joint[]
}

export interface Pattern {
  id: PatternId
  kind: 'reps' | 'hold'
  /** The views it is judged from; the first is the one to film from. */
  views: readonly View[]
  /** Reps alternate sides (lunges, alternating curls, climbers): each side's signal is read, the
   *  rep belongs to the side that moved. */
  alternating?: boolean
  /** The count signal for one side, or both together when `s` is left out. */
  signal(b: Body, s?: Side): number | null
  /** Signal value at rest and at the far end of the rep. With `relative` these are offsets from
   *  the person's own rest, measured while they get ready (heights that differ by body). */
  rest: number
  peak: number
  relative?: boolean
  /** A rep faster than this is a wobble, not a rep. */
  minRepMs?: number
  features(b: Body, s?: Side): Feat
  checks: readonly CheckDef[]
  /** Holds: whether the body is in position. */
  inPose?(b: Body): boolean
  /** English, the copy key: the exercise family's name and where to put the phone. */
  name: string
  setup: string
}

// --- readers -------------------------------------------------------------------------------------

const elbow = (b: Body, s: Side) => b.angle('shoulder', 'elbow', 'wrist', s)
const knee = (b: Body, s: Side) => b.angle('hip', 'knee', 'ankle', s)
const hip = (b: Body, s: Side) => b.angle('shoulder', 'hip', 'knee', s)
/** Upper arm from the torso: 0 at the side, 90 level, 180 straight up (flexion or abduction). */
const armUp = (b: Body, s: Side) => b.angle('hip', 'shoulder', 'elbow', s)
const torsoLean = (b: Body, s: Side) => b.lean('shoulder', 'hip', s)
/** Ear, shoulder, hip: about 180 with the head in line, smaller as it drops or juts. */
const neck = (b: Body, s: Side) => b.angle('ear', 'shoulder', 'hip', s)
/** Hip over the shoulder-ankle (or shoulder-knee) line, in body lengths: + piked, - sagging. */
const hipLine = (b: Body, s: Side, end: Joint = 'ankle') => b.above('hip', 'shoulder', end, s)
const legLen = (b: Body, s: Side) => {
  const a = b.len('hip', 'knee', s), c = b.len('knee', 'ankle', s)
  return a != null && c != null ? a + c : null
}
const torsoLen = (b: Body, s: Side) => b.len('shoulder', 'hip', s)
const upperArm = (b: Body, s: Side) => b.len('shoulder', 'elbow', s)
/** Horizontal gap between two joints in upper-arm lengths. */
const xGap = (b: Body, s: Side, a: Joint, c: Joint) => {
  const A = b.pt(a, s), C = b.pt(c, s), u = upperArm(b, s)
  return A && C && u ? Math.abs(A.x - C.x) / u : null
}
/** Hips across the picture, in torso lengths: watched for swinging. */
const hipX = (b: Body, s: Side) => {
  const h = b.pt('hip', s), t = torsoLen(b, s)
  return h && t ? h.x / t : null
}
const hipY = (b: Body, s: Side) => {
  const h = b.pt('hip', s), t = torsoLen(b, s)
  return h && t ? h.y / t : null
}
/** Wrists below the nose, in torso lengths: chin over the hands on a pull-up, bar at the chin on a pulldown. */
const chinOver = (b: Body, s: Side) => {
  const n = b.nose(), w = b.pt('wrist', s), t = torsoLen(b, s)
  return n && w && t ? (w.y - n.y) / t : null
}
/** Front view: how far the knee sits inside the hip-ankle line, in leg lengths (knee caving in). */
const kneeIn = (b: Body, s: Side) => {
  if (b.view !== 'front') return null
  const h = b.pt('hip', s), k = b.pt('knee', s), a = b.pt('ankle', s), L = legLen(b, s)
  if (!h || !k || !a || !L || h.y === a.y) return null
  const lineX = h.x + (a.x - h.x) * (k.y - h.y) / (a.y - h.y)
  const mid = (() => { const o = b.pt('hip', s === 'L' ? 'R' : 'L'); return o ? (h.x + o.x) / 2 : null })()
  if (mid == null) return null
  const towardMid = Math.sign(mid - lineX) || 1
  return Math.max(0, (k.x - lineX) * towardMid) / L
}
/** Feet apart over hips apart (front view). */
const feetWide = (b: Body) => {
  const la = b.pt('ankle', 'L'), ra = b.pt('ankle', 'R'), lh = b.pt('hip', 'L'), rh = b.pt('hip', 'R')
  if (!la || !ra || !lh || !rh) return null
  const hw = Math.abs(lh.x - rh.x)
  return hw > 0 ? Math.abs(la.x - ra.x) / hw : null
}
/** Angle between the two upper arms (3D when it can): together near 0, opened wide toward 180. */
const armsOpen = (b: Body) => {
  const u = b.dir('shoulder', 'elbow', 'L'), v = b.dir('shoulder', 'elbow', 'R')
  if (!u || !v) return null
  const nu = Math.hypot(u.x, u.y, u.z), nv = Math.hypot(v.x, v.y, v.z)
  if (!nu || !nv) return null
  // Arms hanging, or together in front, read near 0; straight out to the sides, 180.
  const dot = (u.x * v.x + u.y * v.y + u.z * v.z) / (nu * nv)
  return Math.acos(Math.max(-1, Math.min(1, dot))) * 180 / Math.PI
}
const other = (s: Side): Side => (s === 'L' ? 'R' : 'L')

// Shared checks.
/** The lowering (timed from the far end until the rep is most of the way back) takes at least half a second. Which half of the rep is the lowering depends on the
 *  pattern: the way out on a push-up (rest at the top), the way back on a curl (rest at the bottom). */
const tempo = (at: 'outMs' | 'backMs', tip = 'Lower it slowly, under control.'): CheckDef =>
  ({ id: 'tempo', label: 'Control', tip, at, key: '', ok: 400, bad: 200, weight: 1 })
const steadyTorso = (ok = 6, bad = 15): CheckDef =>
  ({ id: 'swing', label: 'Body still', tip: "Don't swing your body: keep your torso still.", at: 'range', key: 'lean', ok, bad, weight: 2, warn: ['shoulder', 'hip'] })
const symmetric = (key: string, ok = 10, bad = 25): CheckDef =>
  ({ id: 'even', label: 'Both sides even', tip: 'Move both arms together, evenly.', at: 'peak', key, ok, bad, weight: 1, views: ['front'] })

// --- the patterns --------------------------------------------------------------------------------

const P: Pattern[] = [
  // Lower body ------------------------------------------------------------------------------------
  {
    id: 'lunge', kind: 'reps', views: ['side', 'front'], alternating: true,
    name: 'Lunge and split squat', setup: 'Phone at hip height, side on, whole body in the picture.',
    signal: (b, s) => (s ? knee(b, s) : sided(b, s, x => knee(b, x))), rest: 170, peak: 100,
    features: (b, s) => {
      const L = knee(b, 'L'), R = knee(b, 'R')
      const front = s ?? b.near
      return {
        frontKnee: L != null && R != null ? Math.min(L, R) : sided(b, s, x => knee(b, x)),
        backKnee: L != null && R != null ? Math.max(L, R) : null,
        lean: torsoLean(b, front),
        kneeIn: kneeIn(b, front),
      }
    },
    checks: [
      { id: 'depth', label: 'Depth', tip: 'Go lower: front thigh level with the floor.', at: 'peak', key: 'frontKnee', ok: 100, bad: 130, weight: 3 },
      { id: 'backKnee', label: 'Back knee', tip: 'Drop the back knee toward the floor.', at: 'peak', key: 'backKnee', ok: 120, bad: 155, weight: 2 },
      { id: 'torso', label: 'Chest up', tip: 'Keep your torso upright.', at: 'peak', key: 'lean', ok: 20, bad: 40, weight: 2, views: ['side'], warn: ['shoulder', 'hip'] },
      { id: 'kneeIn', label: 'Knee in line', tip: 'Keep the front knee over your toes, not caving in.', at: 'max', key: 'kneeIn', ok: 0.03, bad: 0.1, weight: 3, views: ['front'], warn: ['hip', 'knee', 'ankle'] },
      { id: 'lockout', label: 'Standing tall', tip: 'Stand all the way up between reps.', at: 'rest', key: 'frontKnee', ok: 160, bad: 145, weight: 1 },
    ],
  },
  {
    id: 'deadlift', kind: 'reps', views: ['side'],
    name: 'Deadlift', setup: 'Phone at hip height, side on, the bar and your whole body in the picture.',
    signal: (b, s) => sided(b, s, x => hip(b, x)), rest: 170, peak: 115,
    features: (b, s) => ({
      hip: sided(b, s, x => hip(b, x)), knee: sided(b, s, x => knee(b, x)),
      neck: sided(b, s, x => neck(b, x)), barOut: sided(b, s, x => xGap(b, x, 'wrist', 'ankle')),
    }),
    checks: [
      { id: 'lockout', label: 'Lockout', tip: 'Finish tall: hips all the way through at the top.', at: 'rest', key: 'hip', ok: 165, bad: 150, weight: 3 },
      { id: 'kneeLock', label: 'Knees straight at the top', tip: 'Straighten your knees at the top.', at: 'rest', key: 'knee', ok: 165, bad: 150, weight: 1 },
      { id: 'barClose', label: 'Bar close', tip: 'Keep the bar close to your legs.', at: 'max', key: 'barOut', ok: 0.5, bad: 1.1, weight: 2, warn: ['wrist', 'ankle'] },
      { id: 'neck', label: 'Head in line', tip: 'Keep your head in line with your back.', at: 'min', key: 'neck', ok: 150, bad: 125, weight: 2, warn: ['ear', 'shoulder'] },
      tempo('outMs', 'Lower the bar under control, not a drop.'),
    ],
  },
  {
    id: 'rdl', kind: 'reps', views: ['side'],
    name: 'Romanian deadlift and good morning', setup: 'Phone at hip height, side on, whole body in the picture.',
    signal: (b, s) => sided(b, s, x => hip(b, x)), rest: 170, peak: 125,
    features: (b, s) => ({
      hip: sided(b, s, x => hip(b, x)), knee: sided(b, s, x => knee(b, x)),
      neck: sided(b, s, x => neck(b, x)), barOut: sided(b, s, x => xGap(b, x, 'wrist', 'ankle')),
    }),
    checks: [
      { id: 'hinge', label: 'Hinge depth', tip: 'Push your hips back further, torso toward the floor.', at: 'peak', key: 'hip', ok: 110, bad: 140, weight: 3 },
      { id: 'softKnee', label: 'Knees soft, not squatting', tip: 'Keep your knees nearly straight: hinge at the hips.', at: 'min', key: 'knee', ok: 140, bad: 115, weight: 2, warn: ['hip', 'knee', 'ankle'] },
      { id: 'neck', label: 'Head in line', tip: 'Keep your head in line with your back.', at: 'min', key: 'neck', ok: 150, bad: 125, weight: 2, warn: ['ear', 'shoulder'] },
      { id: 'barClose', label: 'Weight close', tip: 'Keep the weight close to your legs.', at: 'max', key: 'barOut', ok: 0.5, bad: 1.1, weight: 1 },
      { id: 'lockout', label: 'Lockout', tip: 'Stand all the way up at the top.', at: 'rest', key: 'hip', ok: 165, bad: 150, weight: 1 },
      tempo('outMs'),
    ],
  },
  {
    id: 'hipThrust', kind: 'reps', views: ['side'],
    name: 'Hip thrust and glute bridge', setup: 'Phone on the floor, side on, from shoulders to feet in the picture.',
    signal: (b, s) => sided(b, s, x => hip(b, x)), rest: 125, peak: 168,
    features: (b, s) => {
      const k = sided(b, s, x => knee(b, x))
      return { hip: sided(b, s, x => hip(b, x)), shin: k == null ? null : Math.abs(k - 90), arch: sided(b, s, x => hipLine(b, x, 'knee')) }
    },
    checks: [
      { id: 'extension', label: 'Hips all the way up', tip: 'Drive your hips all the way up: shoulders, hips and knees in a line.', at: 'peak', key: 'hip', ok: 168, bad: 150, weight: 3 },
      { id: 'shin', label: 'Shins upright', tip: 'Feet so your knees are at 90° at the top.', at: 'peak', key: 'shin', ok: 15, bad: 35, weight: 1 },
      { id: 'arch', label: 'No arching', tip: "Don't arch your lower back at the top: tuck your ribs down.", at: 'max', key: 'arch', ok: 0.06, bad: 0.16, weight: 2, warn: ['shoulder', 'hip', 'knee'] },
      tempo('backMs'),
    ],
  },
  {
    id: 'legPress', kind: 'reps', views: ['side'],
    name: 'Leg press', setup: 'Phone side on to the machine, hip, knee and ankle in the picture.',
    signal: (b, s) => sided(b, s, x => knee(b, x)), rest: 160, peak: 100,
    features: (b, s) => ({ knee: sided(b, s, x => knee(b, x)), kneeIn: sided(b, s, x => kneeIn(b, x)) }),
    checks: [
      { id: 'depth', label: 'Depth', tip: 'Bring the sled lower: knees to 90°.', at: 'peak', key: 'knee', ok: 95, bad: 120, weight: 3 },
      { id: 'extension', label: 'Full press', tip: 'Press until your legs are almost straight.', at: 'rest', key: 'knee', ok: 155, bad: 140, weight: 2 },
      { id: 'kneeIn', label: 'Knees in line', tip: 'Keep your knees over your toes, not caving in.', at: 'max', key: 'kneeIn', ok: 0.03, bad: 0.1, weight: 2, views: ['front'], warn: ['hip', 'knee', 'ankle'] },
      tempo('outMs'),
    ],
  },
  {
    id: 'legExtension', kind: 'reps', views: ['side'],
    name: 'Leg extension', setup: 'Phone side on to the machine, hip, knee and ankle in the picture.',
    signal: (b, s) => sided(b, s, x => knee(b, x)), rest: 95, peak: 160,
    features: (b, s) => ({ knee: sided(b, s, x => knee(b, x)), hip: sided(b, s, x => hip(b, x)) }),
    checks: [
      { id: 'extension', label: 'Full extension', tip: 'Straighten your legs all the way at the top.', at: 'peak', key: 'knee', ok: 165, bad: 145, weight: 3 },
      { id: 'range', label: 'Full range', tip: 'Let the weight come all the way back down.', at: 'rest', key: 'knee', ok: 100, bad: 125, weight: 1 },
      { id: 'hips', label: 'Hips down', tip: 'Keep your hips on the seat.', at: 'range', key: 'hip', ok: 8, bad: 20, weight: 1 },
      tempo('backMs'),
    ],
  },
  {
    id: 'legCurl', kind: 'reps', views: ['side'],
    name: 'Leg curl', setup: 'Phone side on to the machine, hip, knee and ankle in the picture.',
    signal: (b, s) => sided(b, s, x => knee(b, x)), rest: 160, peak: 90,
    features: (b, s) => ({ knee: sided(b, s, x => knee(b, x)), hip: sided(b, s, x => hip(b, x)) }),
    checks: [
      { id: 'curl', label: 'Full curl', tip: 'Curl your heels further toward you.', at: 'peak', key: 'knee', ok: 85, bad: 115, weight: 3 },
      { id: 'extension', label: 'Full stretch', tip: 'Let your legs straighten between reps.', at: 'rest', key: 'knee', ok: 150, bad: 130, weight: 1 },
      { id: 'hips', label: 'Hips down', tip: "Keep your hips down: don't lift them to finish the rep.", at: 'range', key: 'hip', ok: 10, bad: 25, weight: 2, warn: ['hip'] },
      tempo('backMs'),
    ],
  },
  {
    id: 'calfRaise', kind: 'reps', views: ['side'],
    name: 'Calf raise', setup: 'Phone at ankle height, side on, from hips to feet in the picture.',
    signal: (b, s) => sided(b, s, x => { const h = b.pt('heel', x), L = legLen(b, x); return h && L ? -h.y / L : null }),
    rest: 0, peak: 0.04, relative: true,
    features: (b, s) => ({
      lift: sided(b, s, x => { const h = b.pt('heel', x), L = legLen(b, x); return h && L ? -h.y / L : null }),
      knee: sided(b, s, x => knee(b, x)),
    }),
    checks: [
      { id: 'height', label: 'Height', tip: 'Rise higher onto the balls of your feet.', at: 'range', key: 'lift', ok: 0.07, bad: 0.035, weight: 3 },
      { id: 'knees', label: 'Knees straight', tip: 'Keep your knees straight.', at: 'min', key: 'knee', ok: 160, bad: 145, weight: 1 },
      tempo('backMs'),
    ],
  },
  {
    id: 'seatedCalfRaise', kind: 'reps', views: ['side'],
    name: 'Seated calf raise', setup: 'Phone at ankle height, side on, from knees to feet in the picture.',
    signal: (b, s) => sided(b, s, x => { const h = b.pt('heel', x), L = legLen(b, x); return h && L ? -h.y / L : null }),
    rest: 0, peak: 0.035, relative: true,
    features: (b, s) => ({ lift: sided(b, s, x => { const h = b.pt('heel', x), L = legLen(b, x); return h && L ? -h.y / L : null }) }),
    checks: [
      { id: 'height', label: 'Height', tip: 'Rise higher onto the balls of your feet.', at: 'range', key: 'lift', ok: 0.06, bad: 0.03, weight: 3 },
      tempo('backMs'),
    ],
  },

  // Push ------------------------------------------------------------------------------------------
  ...(['pushUp', 'kneePushUp'] as const).map((id): Pattern => {
    const end: Joint = id === 'kneePushUp' ? 'knee' : 'ankle'
    return {
      id, kind: 'reps', views: ['side'],
      name: id === 'pushUp' ? 'Push-up' : 'Knee push-up', setup: 'Phone on the floor, side on, head to feet in the picture.',
      // MediaPipe reads the bottom of a push-up short (about 100 to 130°): a peak of 110 counted
      // 9 in 10 filmed sets, 95 missed every rep of 1 in 5. Depth is still judged by its check.
      signal: (b, s) => sided(b, s, x => elbow(b, x)), rest: 160, peak: 110,
      features: (b, s) => ({
        elbow: sided(b, s, x => elbow(b, x)),
        line: sided(b, s, x => hipLine(b, x, end)),
        neck: sided(b, s, x => neck(b, x)),
        flare: b.view === 'front' ? avg(armUp(b, 'L'), armUp(b, 'R')) : null,
      }),
      checks: [
        { id: 'depth', label: 'Depth', tip: 'Go lower: elbows to 90°, chest near the floor.', at: 'peak', key: 'elbow', ok: 100, bad: 125, weight: 3 },
        { id: 'lockout', label: 'Arms straight at the top', tip: 'Push all the way up, arms straight.', at: 'rest', key: 'elbow', ok: 155, bad: 140, weight: 2 },
        { id: 'sag', label: 'Hips not sagging', tip: "Don't let your hips sag: squeeze your glutes and abs.", at: 'min', key: 'line', ok: -0.04, bad: -0.12, weight: 3, views: ['side'], warn: ['shoulder', 'hip', end] },
        { id: 'pike', label: 'Hips not piking', tip: 'Lower your hips into a straight line.', at: 'max', key: 'line', ok: 0.06, bad: 0.16, weight: 2, views: ['side'], warn: ['shoulder', 'hip', end] },
        { id: 'neck', label: 'Head in line', tip: 'Keep your head in line, eyes to the floor.', at: 'min', key: 'neck', ok: 135, bad: 115, weight: 1, views: ['side'] },
        { id: 'flare', label: 'Elbows in', tip: 'Tuck your elbows to about 45° from your body.', at: 'peak', key: 'flare', ok: 60, bad: 80, weight: 2, views: ['front'] },
      ],
    }
  }),
  {
    id: 'benchPress', kind: 'reps', views: ['side', 'front'],
    name: 'Bench and chest press', setup: 'Phone side on to the bench at chest height, arms and torso in the picture.',
    signal: (b, s) => sided(b, s, x => elbow(b, x)), rest: 155, peak: 95,
    features: (b, s) => ({
      elbow: sided(b, s, x => elbow(b, x)),
      forearm: sided(b, s, x => b.lean('wrist', 'elbow', x)),
      stack: sided(b, s, x => xGap(b, x, 'wrist', 'shoulder')),
      hipY: sided(b, s, x => hipY(b, x)),
      diff: lrDiff(b, x => elbow(b, x)),
    }),
    checks: [
      { id: 'depth', label: 'Depth', tip: 'Lower the weight to your chest: elbows to 90°.', at: 'peak', key: 'elbow', ok: 95, bad: 120, weight: 3 },
      { id: 'lockout', label: 'Lockout', tip: 'Press all the way up, arms straight.', at: 'rest', key: 'elbow', ok: 155, bad: 140, weight: 2 },
      { id: 'forearm', label: 'Forearms vertical', tip: 'Keep your wrists right over your elbows at the bottom.', at: 'peak', key: 'forearm', ok: 15, bad: 35, weight: 2, views: ['side'], warn: ['wrist', 'elbow'] },
      { id: 'stack', label: 'Weight over shoulders', tip: 'Finish with the weight over your shoulders.', at: 'rest', key: 'stack', ok: 0.3, bad: 0.7, weight: 1, views: ['side'] },
      { id: 'hips', label: 'Hips on the bench', tip: 'Keep your hips on the bench.', at: 'range', key: 'hipY', ok: 0.05, bad: 0.15, weight: 1, views: ['side'], warn: ['hip'] },
      symmetric('diff'),
      tempo('outMs'),
    ],
  },
  {
    id: 'overheadPress', kind: 'reps', views: ['front', 'side'],
    name: 'Overhead press', setup: 'Phone at chest height, facing you, hands above your head still in the picture.',
    signal: (b, s) => sided(b, s, x => elbow(b, x)), rest: 80, peak: 160,
    features: (b, s) => ({
      elbow: sided(b, s, x => elbow(b, x)),
      stack: b.view === 'side' ? sided(b, s, x => xGap(b, x, 'wrist', 'shoulder')) : null,
      lean: sided(b, s, x => torsoLean(b, x)),
      diff: lrDiff(b, x => elbow(b, x)),
    }),
    checks: [
      { id: 'lockout', label: 'Lockout', tip: 'Press all the way up, arms straight overhead.', at: 'peak', key: 'elbow', ok: 160, bad: 140, weight: 3 },
      { id: 'depth', label: 'Full range', tip: 'Bring the weight down to your shoulders.', at: 'rest', key: 'elbow', ok: 95, bad: 120, weight: 2 },
      { id: 'stack', label: 'Weight over head', tip: 'Finish with the weight right over your head.', at: 'peak', key: 'stack', ok: 0.3, bad: 0.7, weight: 1, views: ['side'] },
      { id: 'arch', label: 'No leaning back', tip: "Don't lean back: squeeze your glutes and abs.", at: 'max', key: 'lean', ok: 10, bad: 25, weight: 2, warn: ['shoulder', 'hip'] },
      symmetric('diff'),
    ],
  },
  {
    id: 'dip', kind: 'reps', views: ['side'],
    name: 'Dip', setup: 'Phone side on, shoulders to feet in the picture.',
    signal: (b, s) => sided(b, s, x => elbow(b, x)), rest: 160, peak: 100,
    features: (b, s) => ({ elbow: sided(b, s, x => elbow(b, x)), lean: sided(b, s, x => torsoLean(b, x)) }),
    checks: [
      { id: 'depth', label: 'Depth', tip: 'Go lower: elbows to 90°.', at: 'peak', key: 'elbow', ok: 92, bad: 115, weight: 3 },
      { id: 'lockout', label: 'Lockout', tip: 'Push all the way up, arms straight.', at: 'rest', key: 'elbow', ok: 160, bad: 145, weight: 2 },
      { id: 'swing', label: 'Body still', tip: "Don't swing: keep your body still.", at: 'range', key: 'lean', ok: 12, bad: 25, weight: 1 },
      tempo('outMs'),
    ],
  },
  {
    id: 'fly', kind: 'reps', views: ['front'],
    name: 'Fly', setup: 'Phone facing you, both arms fully open still in the picture.',
    signal: b => armsOpen(b), rest: 40, peak: 130,
    features: b => ({ open: armsOpen(b), elbow: avg(elbow(b, 'L'), elbow(b, 'R')), diff: lrDiff(b, x => armUp(b, x)) }),
    checks: [
      { id: 'range', label: 'Full range', tip: 'Open your arms wider for a full stretch.', at: 'peak', key: 'open', ok: 140, bad: 110, weight: 3 },
      { id: 'elbows', label: 'Elbows fixed', tip: 'Keep a slight, fixed bend in your elbows.', at: 'min', key: 'elbow', ok: 140, bad: 110, weight: 2, warn: ['shoulder', 'elbow', 'wrist'] },
      symmetric('diff'),
      tempo('outMs'),
    ],
  },

  // Pull ------------------------------------------------------------------------------------------
  {
    id: 'pullUp', kind: 'reps', views: ['front', 'side'],
    name: 'Pull-up and chin-up', setup: 'Phone facing you from a few metres, hands on the bar and feet in the picture.',
    signal: (b, s) => sided(b, s, x => elbow(b, x)), rest: 155, peak: 85,
    features: (b, s) => ({
      elbow: sided(b, s, x => elbow(b, x)), chin: sided(b, s, x => chinOver(b, x)),
      hipX: b.view === 'side' ? sided(b, s, x => hipX(b, x)) : null, diff: lrDiff(b, x => elbow(b, x)),
    }),
    checks: [
      { id: 'height', label: 'Chin over the bar', tip: 'Pull higher: chin over the bar.', at: 'peak', key: 'chin', ok: 0, bad: -0.3, weight: 3 },
      { id: 'hang', label: 'Full hang', tip: 'Straighten your arms at the bottom.', at: 'rest', key: 'elbow', ok: 155, bad: 130, weight: 2 },
      { id: 'kip', label: 'No swinging', tip: "Don't swing or kick: keep your body still.", at: 'range', key: 'hipX', ok: 0.15, bad: 0.4, weight: 2, views: ['side'], warn: ['hip', 'knee'] },
      symmetric('diff'),
      tempo('backMs', 'Lower yourself slowly.'),
    ],
  },
  {
    id: 'latPulldown', kind: 'reps', views: ['front', 'side'],
    name: 'Pulldown', setup: 'Phone facing you, the bar at the top still in the picture.',
    signal: (b, s) => sided(b, s, x => elbow(b, x)), rest: 155, peak: 85,
    features: (b, s) => ({
      elbow: sided(b, s, x => elbow(b, x)), chin: sided(b, s, x => chinOver(b, x)),
      lean: sided(b, s, x => torsoLean(b, x)), diff: lrDiff(b, x => elbow(b, x)),
    }),
    checks: [
      { id: 'height', label: 'Bar to the chest', tip: 'Pull the bar down to your upper chest.', at: 'peak', key: 'chin', ok: 0.05, bad: -0.2, weight: 3 },
      { id: 'stretch', label: 'Full stretch', tip: 'Let your arms straighten at the top.', at: 'rest', key: 'elbow', ok: 150, bad: 125, weight: 2 },
      { id: 'lean', label: 'Torso steady', tip: "Don't lean back to pull: stay tall.", at: 'range', key: 'lean', ok: 10, bad: 25, weight: 2, views: ['side'], warn: ['shoulder', 'hip'] },
      symmetric('diff'),
      tempo('backMs'),
    ],
  },
  {
    id: 'row', kind: 'reps', views: ['side'],
    name: 'Row', setup: 'Phone side on, from hands to hips in the picture.',
    // Like the push-up, set so 9 in 10 filmed sets count (scripts/calibration).
    signal: (b, s) => sided(b, s, x => elbow(b, x)), rest: 150, peak: 110,
    features: (b, s) => ({ elbow: sided(b, s, x => elbow(b, x)), lean: sided(b, s, x => torsoLean(b, x)), neck: sided(b, s, x => neck(b, x)) }),
    checks: [
      { id: 'pull', label: 'Full pull', tip: 'Pull further: elbows back past your body.', at: 'peak', key: 'elbow', ok: 90, bad: 115, weight: 3 },
      { id: 'stretch', label: 'Full stretch', tip: 'Let your arms straighten between reps.', at: 'rest', key: 'elbow', ok: 145, bad: 125, weight: 2 },
      steadyTorso(8, 20),
      { id: 'neck', label: 'Head in line', tip: 'Keep your head in line with your back.', at: 'min', key: 'neck', ok: 125, bad: 105, weight: 1 },
      tempo('backMs'),
    ],
  },
  {
    id: 'uprightRow', kind: 'reps', views: ['front'],
    name: 'Upright row', setup: 'Phone facing you, from head to hips in the picture.',
    signal: (b, s) => sided(b, s, x => { const sh = b.pt('shoulder', x), el = b.pt('elbow', x), u = upperArm(b, x); return sh && el && u ? (sh.y - el.y) / u : null }),
    rest: -0.85, peak: -0.15,
    features: (b, s) => ({
      lift: sided(b, s, x => { const sh = b.pt('shoulder', x), el = b.pt('elbow', x), u = upperArm(b, x); return sh && el && u ? (sh.y - el.y) / u : null }),
      lean: sided(b, s, x => torsoLean(b, x)), diff: lrDiff(b, x => armUp(b, x)),
    }),
    checks: [
      { id: 'height', label: 'Height', tip: 'Lift your elbows to shoulder height.', at: 'peak', key: 'lift', ok: -0.05, bad: -0.35, weight: 3 },
      { id: 'tooHigh', label: 'Not too high', tip: 'Stop with your elbows at shoulder height.', at: 'peak', key: 'lift', ok: 0.2, bad: 0.45, weight: 1 },
      steadyTorso(),
      symmetric('diff'),
    ],
  },
  {
    id: 'shrug', kind: 'reps', views: ['front'],
    name: 'Shrug', setup: 'Phone facing you, from head to hips in the picture.',
    signal: b => { const v = avg(...(['L', 'R'] as const).map(x => { const e = b.pt('ear', x), sh = b.pt('shoulder', x); return e && sh ? e.y - sh.y : null })); const ls = b.pt('shoulder', 'L'), rs = b.pt('shoulder', 'R'); const w = ls && rs ? Math.abs(ls.x - rs.x) : null; return v != null && w ? v / w : null },
    rest: 0, peak: 0.06, relative: true,
    features: b => {
      const v = avg(...(['L', 'R'] as const).map(x => { const e = b.pt('ear', x), sh = b.pt('shoulder', x); return e && sh ? e.y - sh.y : null }))
      const ls = b.pt('shoulder', 'L'), rs = b.pt('shoulder', 'R'); const w = ls && rs ? Math.abs(ls.x - rs.x) : null
      return { lift: v != null && w ? v / w : null, elbow: avg(elbow(b, 'L'), elbow(b, 'R')) }
    },
    checks: [
      { id: 'height', label: 'Height', tip: 'Shrug higher: shoulders up to your ears.', at: 'range', key: 'lift', ok: 0.1, bad: 0.05, weight: 3 },
      { id: 'arms', label: 'Arms straight', tip: "Keep your arms straight: don't pull with them.", at: 'min', key: 'elbow', ok: 155, bad: 135, weight: 1, warn: ['shoulder', 'elbow', 'wrist'] },
      tempo('backMs'),
    ],
  },

  // Arms and shoulders ----------------------------------------------------------------------------
  ...(['curl', 'supportedCurl'] as const).map((id): Pattern => ({
    id, kind: 'reps', views: ['side', 'front'], alternating: id === 'curl',
    name: id === 'curl' ? 'Biceps curl' : 'Preacher and concentration curl',
    setup: 'Phone side on at chest height, from shoulders to hips in the picture.',
    signal: (b, s) => (s ? elbow(b, s) : sided(b, s, x => elbow(b, x))), rest: 150, peak: 80,
    features: (b, s) => ({ elbow: sided(b, s, x => elbow(b, x)), drift: sided(b, s, x => armUp(b, x)), lean: sided(b, s, x => torsoLean(b, x)) }),
    checks: [
      { id: 'squeeze', label: 'Full curl', tip: 'Curl all the way up.', at: 'peak', key: 'elbow', ok: 75, bad: 100, weight: 2 },
      { id: 'extension', label: 'Full extension', tip: 'Lower all the way down, arm straight.', at: 'rest', key: 'elbow', ok: 150, bad: 125, weight: 2 },
      // A supported arm sits forward on its pad by design: only the free curl watches the elbows and the body.
      ...(id === 'curl' ? [
        { id: 'drift', label: 'Elbows still', tip: 'Keep your elbows pinned to your sides.', at: 'max' as const, key: 'drift', ok: 35, bad: 60, weight: 2, warn: ['shoulder', 'elbow'] as Joint[] },
        steadyTorso(),
      ] : []),
      tempo('backMs'),
    ],
  })),
  ...(['tricepsPushdown', 'tricepsOverhead'] as const).map((id): Pattern => ({
    id, kind: 'reps', views: ['side'],
    name: id === 'tricepsPushdown' ? 'Triceps pushdown and kickback' : 'Triceps extension',
    setup: 'Phone side on, from hands to hips in the picture.',
    signal: (b, s) => sided(b, s, x => elbow(b, x)),
    // A pushdown rests bent and finishes straight; an overhead or lying extension rests straight
    // and bends down behind the head.
    rest: id === 'tricepsPushdown' ? 90 : 160, peak: id === 'tricepsPushdown' ? 155 : 90,
    features: (b, s) => ({ elbow: sided(b, s, x => elbow(b, x)), arm: sided(b, s, x => armUp(b, x)), lean: sided(b, s, x => torsoLean(b, x)) }),
    checks: [
      // Overhead, the elbow behind the head is half hidden: MediaPipe reads the straight arm near
      // 145° and the upper arm wobbles by tens of degrees on good reps, so the marks are looser
      // there and the drift counts for less.
      ...(id === 'tricepsOverhead' ? [
        { id: 'extension', label: 'Full extension', tip: 'Straighten your arms all the way.', at: 'max' as const, key: 'elbow', ok: 145, bad: 125, weight: 3 },
        { id: 'range', label: 'Full range', tip: 'Bend your elbows further each rep.', at: 'min' as const, key: 'elbow', ok: 100, bad: 120, weight: 2 },
        { id: 'drift', label: 'Upper arms still', tip: 'Keep your upper arms still: only the forearms move.', at: 'range' as const, key: 'arm', ok: 40, bad: 80, weight: 1, warn: ['shoulder', 'elbow'] as Joint[] },
      ] : [
        { id: 'extension', label: 'Full extension', tip: 'Straighten your arms all the way.', at: 'max' as const, key: 'elbow', ok: 160, bad: 140, weight: 3 },
        { id: 'range', label: 'Full range', tip: 'Bend your elbows further each rep.', at: 'min' as const, key: 'elbow', ok: 90, bad: 115, weight: 2 },
        { id: 'drift', label: 'Upper arms still', tip: 'Keep your upper arms still: only the forearms move.', at: 'range' as const, key: 'arm', ok: 12, bad: 30, weight: 2, warn: ['shoulder', 'elbow'] as Joint[] },
      ]),
      tempo(id === 'tricepsPushdown' ? 'backMs' : 'outMs'),
    ],
  })),
  ...(['lateralRaise', 'frontRaise'] as const).map((id): Pattern => ({
    id, kind: 'reps', views: id === 'lateralRaise' ? ['front'] : ['side', 'front'],
    name: id === 'lateralRaise' ? 'Lateral raise' : 'Front raise',
    setup: id === 'lateralRaise' ? 'Phone facing you, both arms out to the side in the picture.' : 'Phone side on, arms raised in front still in the picture.',
    signal: (b, s) => sided(b, s, x => armUp(b, x)), rest: 25, peak: 75,
    features: (b, s) => ({ arm: sided(b, s, x => armUp(b, x)), elbow: sided(b, s, x => elbow(b, x)), lean: sided(b, s, x => torsoLean(b, x)), diff: lrDiff(b, x => armUp(b, x)) }),
    checks: [
      { id: 'height', label: 'Height', tip: 'Raise your arms to shoulder height.', at: 'peak', key: 'arm', ok: 80, bad: 60, weight: 3 },
      { id: 'tooHigh', label: 'Not too high', tip: 'Stop at shoulder height.', at: 'peak', key: 'arm', ok: 105, bad: 125, weight: 1 },
      { id: 'elbows', label: 'Arms long', tip: 'Keep your arms nearly straight.', at: 'min', key: 'elbow', ok: 145, bad: 115, weight: 1 },
      steadyTorso(),
      symmetric('diff'),
      tempo('backMs'),
    ],
  })),

  // Core ------------------------------------------------------------------------------------------
  ...(['crunch', 'sitUp'] as const).map((id): Pattern => ({
    id, kind: 'reps', views: ['side'],
    name: id === 'crunch' ? 'Crunch' : 'Sit-up', setup: 'Phone on the floor, side on, head to feet in the picture.',
    // How far the torso has come up off the floor: 0 lying flat, 90 sitting upright.
    signal: (b, s) => sided(b, s, x => { const l = torsoLean(b, x); return l == null ? null : 90 - l }),
    rest: 8, peak: id === 'crunch' ? 25 : 60,
    features: (b, s) => {
      const k = sided(b, s, x => knee(b, x))
      return { lift: sided(b, s, x => { const l = torsoLean(b, x); return l == null ? null : 90 - l }), neck: sided(b, s, x => neck(b, x)), knee: k == null ? null : Math.abs(k - 90) }
    },
    checks: [
      { id: 'height', label: 'Height', tip: id === 'crunch' ? 'Curl your shoulders higher off the floor.' : 'Come all the way up.', at: 'peak', key: 'lift', ok: id === 'crunch' ? 30 : 70, bad: id === 'crunch' ? 18 : 45, weight: 3 },
      { id: 'neck', label: "Don't pull your neck", tip: "Don't pull on your neck: keep a fist's gap under your chin.", at: 'min', key: 'neck', ok: 140, bad: 115, weight: 2, warn: ['ear', 'shoulder'] },
      { id: 'down', label: 'All the way down', tip: 'Lower your shoulders back to the floor.', at: 'rest', key: 'lift', ok: 12, bad: 25, weight: 1 },
      { id: 'knees', label: 'Knees bent', tip: 'Keep your knees bent, feet flat.', at: 'mean', key: 'knee', ok: 25, bad: 50, weight: 1 },
      tempo('backMs'),
    ],
  })),
  ...(['legRaise', 'kneeRaise'] as const).map((id): Pattern => ({
    id, kind: 'reps', views: ['side'],
    name: id === 'legRaise' ? 'Leg raise' : 'Knee raise', setup: 'Phone side on, head to feet in the picture.',
    signal: (b, s) => sided(b, s, x => hip(b, x)), rest: 165, peak: id === 'legRaise' ? 110 : 105,
    features: (b, s) => ({ hip: sided(b, s, x => hip(b, x)), knee: sided(b, s, x => knee(b, x)), hipX: sided(b, s, x => hipX(b, x)) }),
    checks: [
      { id: 'height', label: 'Height', tip: id === 'legRaise' ? 'Raise your legs higher: up to 90°.' : 'Bring your knees higher, to your chest.', at: 'peak', key: 'hip', ok: 95, bad: 125, weight: 3 },
      ...(id === 'legRaise' ? [{ id: 'straight', label: 'Legs straight', tip: 'Keep your legs straight.', at: 'min' as const, key: 'knee', ok: 150, bad: 120, weight: 2, warn: ['hip', 'knee', 'ankle'] as Joint[] }] : []),
      { id: 'swing', label: 'No swinging', tip: "Don't swing: control the way down.", at: 'range', key: 'hipX', ok: 0.15, bad: 0.4, weight: 1 },
      tempo('backMs'),
    ],
  })),
  {
    id: 'plank', kind: 'hold', views: ['side'],
    name: 'Plank', setup: 'Phone on the floor, side on, head to feet in the picture.',
    signal: () => null, rest: 0, peak: 1,
    inPose: b => { const l = sided(b, undefined, x => b.lean('shoulder', 'ankle', x)); return l != null && l > 55 && l < 125 },
    features: (b, s) => ({
      line: sided(b, s, x => hipLine(b, x)),
      elbowUnder: sided(b, s, x => { const l = b.lean('shoulder', 'elbow', x); return l == null ? null : Math.min(l, 180 - l) }),
      neck: sided(b, s, x => neck(b, x)),
    }),
    checks: [
      { id: 'sag', label: 'Hips not sagging', tip: "Don't let your hips sag: squeeze your glutes and abs.", at: 'mean', key: 'line', ok: -0.04, bad: -0.12, weight: 3, warn: ['shoulder', 'hip', 'ankle'] },
      { id: 'pike', label: 'Hips not piking', tip: 'Lower your hips into a straight line.', at: 'mean', key: 'line', ok: 0.06, bad: 0.16, weight: 2, warn: ['shoulder', 'hip', 'ankle'] },
      { id: 'elbows', label: 'Elbows under shoulders', tip: 'Put your elbows right under your shoulders.', at: 'mean', key: 'elbowUnder', ok: 15, bad: 35, weight: 1 },
      { id: 'neck', label: 'Head in line', tip: 'Keep your head in line, eyes to the floor.', at: 'mean', key: 'neck', ok: 150, bad: 125, weight: 1 },
    ],
  },
  {
    id: 'sidePlank', kind: 'hold', views: ['front'],
    name: 'Side plank', setup: 'Phone on the floor facing your chest, head to feet in the picture.',
    signal: () => null, rest: 0, peak: 1,
    inPose: b => { const l = avg(b.lean('shoulder', 'ankle', 'L'), b.lean('shoulder', 'ankle', 'R')); return l != null && l > 45 && l < 135 },
    features: (b, s) => ({ line: avg(hipLine(b, 'L'), hipLine(b, 'R')), neck: sided(b, s, x => neck(b, x)) }),
    checks: [
      { id: 'sag', label: 'Hips up', tip: 'Lift your hips: one straight line from head to feet.', at: 'mean', key: 'line', ok: -0.04, bad: -0.12, weight: 3, warn: ['shoulder', 'hip', 'ankle'] },
      { id: 'pike', label: 'Hips not piking', tip: 'Bring your hips into a straight line.', at: 'mean', key: 'line', ok: 0.08, bad: 0.18, weight: 1 },
    ],
  },
  {
    id: 'wallSit', kind: 'hold', views: ['side'],
    name: 'Wall sit', setup: 'Phone side on, whole body in the picture.',
    signal: () => null, rest: 0, peak: 1,
    inPose: b => { const k = sided(b, undefined, x => knee(b, x)); return k != null && k < 135 },
    features: (b, s) => { const k = sided(b, s, x => knee(b, x)); return { knee: k == null ? null : Math.abs(k - 90), lean: sided(b, s, x => torsoLean(b, x)) } },
    checks: [
      { id: 'depth', label: 'Thighs level', tip: 'Slide down until your thighs are level: knees at 90°.', at: 'mean', key: 'knee', ok: 10, bad: 30, weight: 3, warn: ['hip', 'knee', 'ankle'] },
      { id: 'back', label: 'Back on the wall', tip: 'Keep your back flat against the wall.', at: 'mean', key: 'lean', ok: 10, bad: 25, weight: 1 },
    ],
  },

  // Conditioning ----------------------------------------------------------------------------------
  {
    id: 'jumpingJack', kind: 'reps', views: ['front'], minRepMs: 350,
    name: 'Jumping jack', setup: 'Phone facing you, whole body and hands overhead in the picture.',
    signal: b => avg(armUp(b, 'L'), armUp(b, 'R')), rest: 30, peak: 130,
    features: b => ({ arm: avg(armUp(b, 'L'), armUp(b, 'R')), feet: feetWide(b) }),
    checks: [
      { id: 'arms', label: 'Arms overhead', tip: 'Bring your hands all the way overhead.', at: 'peak', key: 'arm', ok: 150, bad: 115, weight: 2 },
      { id: 'feetOut', label: 'Feet wide', tip: 'Jump your feet wider.', at: 'max', key: 'feet', ok: 1.8, bad: 1.2, weight: 2 },
      { id: 'feetIn', label: 'Feet together', tip: 'Bring your feet back together.', at: 'rest', key: 'feet', ok: 1.3, bad: 1.8, weight: 1 },
    ],
  },
  {
    id: 'burpee', kind: 'reps', views: ['side', 'front'], minRepMs: 1000,
    name: 'Burpee', setup: 'Phone side on from a few metres, standing and lying both in the picture.',
    // How high the shoulders stand over the ankles, in leg lengths: about 1.7 standing, low on the floor.
    signal: (b, s) => sided(b, s, x => { const sh = b.pt('shoulder', x), an = b.pt('ankle', x), L = legLen(b, x); return sh && an && L ? (an.y - sh.y) / L : null }),
    rest: 1.4, peak: 0.6,
    features: (b, s) => ({ line: sided(b, s, x => hipLine(b, x)), hip: sided(b, s, x => hip(b, x)) }),
    checks: [
      { id: 'plank', label: 'Straight plank', tip: 'Land in a straight plank: hips not sagging.', at: 'peak', key: 'line', ok: -0.05, bad: -0.15, weight: 2 },
      { id: 'stand', label: 'Stand tall', tip: 'Stand all the way up between reps.', at: 'rest', key: 'hip', ok: 165, bad: 150, weight: 1 },
    ],
  },
  {
    id: 'mountainClimber', kind: 'reps', views: ['side'], alternating: true, minRepMs: 250,
    name: 'Mountain climber', setup: 'Phone on the floor, side on, head to feet in the picture.',
    signal: (b, s) => (s ? hip(b, s) : sided(b, s, x => hip(b, x))), rest: 160, peak: 110,
    features: (b, s) => ({ hip: sided(b, s, x => hip(b, x)), line: s ? hipLine(b, other(s)) : null }),
    checks: [
      { id: 'drive', label: 'Knee drive', tip: 'Drive your knee further toward your chest.', at: 'peak', key: 'hip', ok: 95, bad: 120, weight: 2 },
      { id: 'pike', label: 'Hips low', tip: 'Keep your hips down, in line with your shoulders.', at: 'max', key: 'line', ok: 0.08, bad: 0.2, weight: 2, warn: ['shoulder', 'hip'] },
    ],
  },
]

export const PATTERNS: Readonly<Record<PatternId, Pattern>> = Object.freeze(Object.fromEntries(P.map(p => [p.id, p])) as Record<PatternId, Pattern>)
export const PATTERN_IDS = P.map(p => p.id)
