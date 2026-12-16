# Camera squat check (prototype)

The phone's camera watches a set of squats, counts the reps and gives each one a score out of
100, with the one thing to fix shown and said out loud. Experimental: behind the `camreps` module
(Settings → Modules, off by default and outside "Everything"). Two ways in:

- **In a workout**: a squat's ⋯ menu → Count with the camera (only on two-legged squats set up for
  plain reps, `lib/squat/eligible.ts`). Finish set shows the count and the average score; Save to
  set writes the reps into the first working set not done yet (adding one when all are done),
  puts "Camera: 82/100. Keep your chest up." in front of that set's note, and ticks it, so the
  rest timer, progression, History, the CSV and the Coach all see it like a hand-logged set.
- **On its own**: Stats → Squat check, to practise without logging anything.

## How it works

```
camera ─► MediaPipe Pose Landmarker (33 points, in the page, WASM)        lib/pose/mediapipe-source.ts
        ─► one frame's squat numbers, side or front view                 lib/squat/geometry.ts
        ─► rep counter (knee signal, hysteresis, smoothing)              lib/squat/rep-counter.ts
        ─► score per rep, worst fault                                    lib/squat/form.ts
        ─► session: view guess, events, red joints                       lib/squat/session.ts
        ─► screen + voice                                                views/SquatCheck.tsx
        ─► the workout's set: reps, note, ticked                         lib/squat/log-set.ts, views/Workout.jsx
```

Nothing leaves the device. The WASM runtime and the pose models are served by the app itself
(`frontend/scripts/mediapipe-assets.mjs` copies the WASM from `@mediapipe/tasks-vision` and
downloads the models once into `frontend/public/mediapipe/`, git-ignored; `npm run dev`, `build`
and `build:mobile` run it first). The picture is read and dropped, never saved.

## The checks

| Check | View | Measured | Full marks | Zero | Weight |
|---|---|---|---|---|---|
| Depth | both | hip height over the knee at the bottom, in standing leg lengths | ≤ 0.03 | ≥ 0.25 | 3 |
| Knees in | front | knee spread ÷ ankle spread, narrowest during the rep | ≥ 0.90 | ≤ 0.65 | 3 |
| Chest (torso lean) | side | shoulder-hip line from vertical at the bottom | ≤ 50° | ≥ 70° | 2 |
| Heels | both | heel lift over standing height, in leg lengths | ≤ 0.03 | ≥ 0.08 | 1 |
| Standing tall | both | knee signal standing before the rep | ≥ 165° | ≤ 150° | 1 |

Each check is graded on a straight line between "full marks" and "zero", and the score is the
weighted average of the checks the view can see (a check it cannot see is left out, not passed).
The tip is the check that cost the most points. Thresholds are starting points and need tuning
against real recordings.

**Views.** From the side the knee's real angle drives the counter. From the front that angle
barely changes, so the counter reads how far the hip has come down toward the knee against the
shin's length, mapped to the same scale (about 180° standing, 90° at thighs level). On Auto, the
view is guessed while the person stands still (shoulders and hips wide apart next to the torso's
height means front) and kept once counting starts.

## Credits

Built on three AGPL-3.0-or-later forks of openGym, with their authors' credit kept in the files:

- [jpodlasnisky/openGym](https://github.com/jpodlasnisky/openGym), branch `feat/camera-reps`: the
  MediaPipe pose source, landmarks, skeleton drawing, asset script and the `camreps` module.
- [iamtechnoana/openGym](https://github.com/iamtechnoana/openGym), branch `kisisel`: the squat
  geometry, the rep counter and the first form rules (depth, lean, heels, lockout).
- [Mokedad/BadgeFit](https://github.com/Mokedad/BadgeFit): the idea of a weighted score per rep
  from the camera form coach.

MediaPipe (`@mediapipe/tasks-vision` and the Pose Landmarker models) is Apache-2.0, by Google.

## Next

- Record real sets (side and front, a few people, phones) and tune the thresholds on them.
- Show the score next to the set as its own field, not only in the note, and chart it over time.
- Every other movement now runs on the movement engine: docs/dev/CAMERA_MOVEMENT.md.
