# Camera form check for every movement

The squat check (CAMERA_SQUAT.md) grown to the whole exercise library: the phone's camera counts a
set of any movement it can judge (or times a hold), gives each rep a score out of 100 and says the
one thing to fix, in Portuguese or English. Still experimental, behind the `camreps` module.

- **In a workout**: an exercise's ⋯ menu → Count with the camera, on every exercise a movement
  pattern judges (`lib/movement/eligible.ts`). Rep exercises need a row set up for reps, holds
  (plank, side plank, wall sit) a row set up for time. Save writes the count (or the seconds) into
  the first open working set, the score and the main tip into its note, and ticks it. A per-side
  row gets each side's count.
- **On its own**: Stats → Camera check, with every movement to pick from, to practise.

## The rule: the whole skeleton, always

The skeleton is MediaPipe's full body model, **33 points, never fewer than 32**
(`lib/pose/landmarks.ts`: `POSE_POINTS`, `MIN_POSE_POINTS`). A pose with fewer points is not taken
as a body. All 33 are drawn (face, hands and feet included, `SKELETON`), and the screen shows how
many of them the camera sees right now ("33 de 33 pontos do corpo rastreados").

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
itself, the breathing. Thresholds follow common coaching cues and are starting points, to be tuned
on real recordings.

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

## Words

The camera's coaching lines are in `movement-locales/pt.ts` (pt and pt-BR) with English as the
source, like `admin-locales/`; other languages fall back to the main packs, then English
(`lib/movement/copy.ts`). A test keeps every pattern line translated.

## Credits

The same as CAMERA_SQUAT.md: jpodlasnisky/openGym (MediaPipe source, landmarks, drawing),
iamtechnoana/openGym (squat rules, rep counting), Mokedad/BadgeFit (weighted score per rep), all
AGPL-3.0-or-later. MediaPipe is Apache-2.0, by Google. The One Euro filter is Casiez, Roussel and
Vogel (CHI 2012).

## Next

- Record real sets of the most common lifts (a few people, side and front) and tune the thresholds.
- Yoga and stretch holds against a reference pose, once there are reference recordings.
- The score as its own field on the set, charted over time.
