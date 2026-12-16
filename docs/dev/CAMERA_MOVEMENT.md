# Camera form check for every movement

The squat check (CAMERA_SQUAT.md) grown to the whole exercise library: the phone's camera counts a
set of any movement it can judge (or times a hold), gives each rep a score out of 100 and says the
one thing to fix, in Portuguese or English. The `camreps` module is on by default (it can be
turned off in Settings → Modules, and every preset keeps it).

- **In a workout**: an exercise's ⋯ menu → Count with the camera, on every exercise a movement
  pattern judges (`lib/movement/eligible.ts`). Rep exercises need a row set up for reps, holds
  (plank, side plank, wall sit) a row set up for time. Save writes the count (or the seconds) into
  the first open working set, the score and the main tip into its note, and ticks it. A per-side
  row gets each side's count.
- **On its own**: Home → Camera form check (`/camera-check`). First a searchable list of every
  movement it judges, with the side it is best filmed from; then the camera. The person films a
  few reps live, or sends a video already on the phone ("Send a video": played once at normal
  speed, read like the camera, its end ends the set). "See my score" (or the clip's end) shows
  the summary: the average score, the top three faults with how many reps had them, the checks
  that went well, then film again or pick another exercise.

### Fitting the body in the picture

When the room is small the body gets cut off, so the camera screen has a zoom slider and a lens
picker. The slider drives the camera's own zoom (`applyConstraints({ advanced: [{ zoom }] })`)
where the browser reports a zoom range in `getCapabilities()` (Chrome on Android, many webcams);
values under 1× reach the ultra-wide view on phones that expose it that way. Where there is more
than one camera, each is a chip, opened by `deviceId`, so the wide lens can be picked directly. A
zoom the person picks is kept when the camera restarts (a new set, the lighter model); a lens
change starts from that lens's own zoom. A browser that reports no zoom range shows no slider;
the lens chips and stepping back are left there.

## Fewest and most points

The skeleton is MediaPipe's full body model, **33 points: that is the most** (`lib/pose/landmarks.ts`,
`POSE_POINTS`). All 33 are read and drawn (face, hands and feet included, `SKELETON`). The fewest
is per movement (`lib/movement/keypoints.ts`): the joints its count is measured on, on one side
of the body. A curl needs shoulder, elbow and wrist; a squat hip, knee and ankle; a deadlift
shoulder, hip and knee. They are read off each pattern's own count signal, never listed by hand.
Joints the checks use beyond those make the score fuller when seen; a check whose joints are
missing is left out of the score. The screen shows "Pontos-chave visíveis (3 de 3) · 27 de 33 no
corpo", or which key point is missing ("Falta ver: tornozelo"), and the setup line says which
points the movement needs.

Until December 2026 the rule was "at least 32 of 33 seen", read as a count of points on screen.
In practice that made the camera stall: MediaPipe's visibility for a knee or an ankle flickers
under the trust mark for a frame at a time, and each flicker restarted the getting-ready clock.
Replayed on the 1,042 calibration videos with that flicker simulated (15% of frames per point),
85% of sets counted no rep at all. Three changes brought that to 14%, close to the 12% of the
untouched videos: visibility falls no faster than 1.5 per second (`VIS_FALL_PER_S` in
`lib/pose/smooth.ts`), so a dip under a quarter second is bridged; a gap under half a second
while getting ready keeps the clock (`SETUP_GAP_MS`, `setupGapMs`); and a side view reads the far
side when the near one misses a point, a front squat one leg when the other is cut off.

More points were considered: MediaPipe's hand (21 per hand) and face models add points the
movements here do not use, and would slow the phone. The body's 33 cover every joint the
patterns measure.

## Precision

- **3D joint angles.** MediaPipe also gives each point in metres around the hips (world
  landmarks). Joint angles (elbow, knee, hip, shoulder) are measured in 3D on those, so a knee reads
  the same from the side, from the front or anywhere between. Leans, heights and body lines are read
  in the picture, where down is the floor while the phone stands upright.
- **Steady points.** A One Euro filter (`lib/pose/smooth.ts`) on each coordinate of every point:
  hard smoothing on a still body, little on a fast move, so a jittery point does not shake an angle
  and a quick rep is not cut short.
- **The full model.** The more precise `full` pose model runs first; a phone that takes more than
  70 ms a frame on it drops to `lite`, since a rep missed between frames costs more.
- **Visibility.** A point under 0.55 visibility is not used; a check whose points are not seen is
  left out of the score, never passed.
- **Hysteresis and settle.** A rep starts at 65 % of the way to the far end and ends back under
  40 %; the frames just after still belong to it, so a lockout finishing a deadlift counts.

What 33 body points cannot see is not judged at all: the curve of the spine, the grip, the bar
itself, the breathing. Thresholds follow common coaching cues, checked on filmed sets (below).

## How it works

```
camera ─► MediaPipe Pose Landmarker, full model (33 points + 33 world points)   lib/pose/mediapipe-source.ts
        ─► One Euro smoothing                                                    lib/pose/smooth.ts
        ─► one frame's body: 3D angles, leans, lines, near side, view guess      lib/movement/body.ts
        ─► the exercise's pattern: count signal, features, checks                lib/movement/patterns.ts
        ─► reps (progress 0..1, hysteresis, settle) or holds (time, live tips)   lib/movement/session.ts
        ─► score per rep, worst fault, red joints                                lib/movement/session.ts
        ─► screen + voice                                                        views/MovementCheck.tsx
        ─► the workout's set                                                     views/Workout.jsx
```

The squat keeps its own tuned engine (`lib/squat`), behind the same face (`lib/movement/camera.ts`).

## The patterns

Each catalogue exercise is matched to a pattern by its English name, equipment and category
(`lib/movement/classify.ts`); a custom exercise by its own name, in English or Portuguese. One-arm
and one-leg variants are read one side at a time: the side that moves is the side judged.

| Pattern | Counts on | What is judged |
|---|---|---|
| Squat (own engine) | knee | depth, knees caving in, chest, heels, standing tall |
| Lunge, split squat | knee, each leg | depth, back knee, torso upright, knee in line, standing tall |
| Deadlift | hip | lockout, knees at the top, bar close, head in line, lowering |
| Romanian deadlift, good morning | hip | hinge depth, knees soft not squatting, head, weight close, lockout, tempo |
| Hip thrust, glute bridge | hip | hips all the way up, shins upright, no arching, tempo |
| Leg press, leg extension, leg curl | knee | depth or extension, full range, knees in line, hips down, tempo |
| Calf raise (standing, seated) | heel height | height, knees straight, tempo |
| Push-up, knee push-up | elbow | depth, lockout, hips sagging, hips piking, head, elbows in (front) |
| Bench and chest press | elbow | depth, lockout, forearms vertical, weight over shoulders, hips on the bench, even sides, tempo |
| Overhead press | elbow | lockout, full range, weight over head, no leaning back, even sides |
| Dip | elbow | depth, lockout, body still, tempo |
| Fly, reverse fly, pec deck | arms opening | full range, elbows fixed, even sides, tempo |
| Pull-up, chin-up | elbow | chin over the bar, full hang, no swinging, even sides, lowering |
| Pulldown | elbow | bar to the chest, full stretch, torso steady, even sides, tempo |
| Row (bent-over, seated, one-arm, inverted) | elbow | full pull, full stretch, body still, head, tempo |
| Upright row, shrug | elbow height, shoulder lift | height, not too high, arms straight, body still |
| Biceps curl, preacher curl | elbow | full curl, full extension, elbows still, body still, tempo |
| Triceps pushdown, kickback, extensions | elbow | full extension, full range, upper arms still, tempo |
| Lateral and front raise | shoulder | height, not too high, arms long, body still, even sides, tempo |
| Crunch, sit-up | torso lift | height, neck, all the way down, knees bent, tempo |
| Leg raise, knee raise | hip | height, legs straight, no swinging, tempo |
| Plank, side plank, wall sit (holds) | time in position | hips sagging or piking, elbows under shoulders, head, thighs level, back on the wall |
| Jumping jack, burpee, mountain climber | arms, shoulder height, hip | arms overhead, feet wide and together, straight plank, stand tall, knee drive, hips low |

About 1,690 of the 5,632 catalogue exercises are judged (December 2026): the common gym lifts and
body-weight moves and their variants. Left out on purpose, and the app says so: stretches, yoga,
mobility, rehab, Pilates, combat, Olympic lifts, cardio machines, carries and walks, jumps and
throws, twists and rotations, one-leg balance work, two movements in one ("squat to press"), and a
rep exercise done as a still hold. A score that means nothing is worse than none.

## Calibration on filmed sets

The engine was played over 1,042 filmed sets with good and bad form: "A Multi-View Raw Video
Dataset of Seven Fitness Exercises with Good/Bad Form Labels" (Mendeley Data v3,
doi:10.17632/kgbb3yn47p.3, CC BY 4.0; 26 people, front, side and diagonal). The videos stay off the
repository: `frontend/scripts/calibration/` turns them into 33-point tracks and replays the tracks
through the same code the phone runs, smoothing included (README there). The tracks themselves
are on the fork's `calibration-tracks` branch.

What changed (December 2026):

- **Squats were not counted.** The counter waited for two seconds of standing still before the
  first rep, and the sets started mid-movement; it now starts once the body has been seen for two
  seconds and stood tall at least once. From the front the hip barely dropped toward the knee in
  the picture, so the front view now counts on the knees' 3D angle from the world points and
  reads depth in 3D. 0 reps a set before, 11 to 12 now, front and side.
- **Good form lost points.** Where people with good form routinely missed a mark, because
  MediaPipe reads a joint a little short (a straight arm near 155 to 165°, the hip point above the
  crease), the mark moved to what good form measured: curl squeeze and elbow drift, push-up depth,
  lockout and head line, overhead press lockout, row head line, triceps extension, squat depth,
  the lowering pace (400 ms). Push-up body line and head only count from the side.
- **Sets with no rep counted.** MediaPipe reads the far end of a push-up, a row and a curl short
  of the real angle, so some whole sets never crossed the counting mark. The marks now sit where
  9 in 10 filmed sets count (push-up and row 110°, curl 80°); how deep each rep went is still
  judged by its own check. Sets with no rep, side on: push-up 9 to 6, row 6 to 4, curl 4 to 3,
  most of those left being bad sets of half reps.
- **Overhead triceps extension**: the elbow behind the head is half hidden, so upper arm drift is
  loose and weighs less.

Score of good and bad sets in the views each exercise asks for (median score per rep; AUC is how
often a good rep outscores a bad one, 0.5 a coin toss):

| Exercise, view | Good before → after | Bad after | AUC before → after |
|---|---|---|---|
| Squat, side | no reps → 86 | 85 | - → 0.57 |
| Squat, front | no reps → 93 | 76 | - → 0.67 |
| Curl, side | 72 → 94 | 87 | 0.58 → 0.62 |
| Curl, front | 63 → 87 | 79 | 0.68 → 0.67 |
| Push-up, side | 78 → 94 | 88 | 0.57 → 0.64 |
| Overhead press, front | 89 → 93 | 92 | 0.59 → 0.56 |
| Row, side | 85 → 92 | 84 | 0.63 → 0.62 |
| Triceps overhead, side | 42 → 83 | 80 | 0.53 → 0.56 |

What it does not show: the dataset's "bad" sets mix several faults, often ones 33 points cannot
see (grip, wrist, breathing), so a check that separates good from bad only a little is not
necessarily wrong. Separating good from bad better needs recordings labelled by fault. The
dataset has none of the other 30 patterns; they keep the coaching values.

## Words

The camera's coaching lines are in `movement-locales/pt.ts` (pt and pt-BR) with English as the
source, like `admin-locales/`; other languages fall back to the main packs, then English
(`lib/movement/copy.ts`). Tests keep every pattern line and every `camT('...')` written in the source translated
(`lib/movement/copy.test.js`).

## Credits

The same as CAMERA_SQUAT.md: jpodlasnisky/openGym (MediaPipe source, landmarks, drawing),
iamtechnoana/openGym (squat rules, rep counting), Mokedad/BadgeFit (weighted score per rep), all
AGPL-3.0-or-later. MediaPipe is Apache-2.0, by Google. The One Euro filter is Casiez, Roussel and
Vogel (CHI 2012).

## Next

- Recordings labelled by fault (knees caving, hips sagging...) to tune each check on its own, and
  sets of the patterns the dataset lacks (deadlift, lunge, bench, pull-up).
- Yoga and stretch holds against a reference pose, once there are reference recordings.
- The score as its own field on the set, charted over time.
