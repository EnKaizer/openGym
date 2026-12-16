# Camera calibration

Tools to check the camera form check (docs/dev/CAMERA_MOVEMENT.md) against filmed exercises with
good and bad form, and to tune its thresholds on numbers instead of guesses.

1. `extract_pose.py` runs MediaPipe Pose Landmarker (the full model, as the app) over a folder of
   videos and writes one small gzipped track per video: the 33 picture points and the 33 world
   points of each frame, 15 frames a second. Only these numbers are kept; the videos never enter
   the repository.

       pip install mediapipe opencv-python-headless
       python extract_pose.py VIDEO_DIR TRACKS_DIR

2. `replay.ts` plays the tracks through the app's own engine (lib/movement, lib/squat), exactly as
   the phone would, and writes a report per exercise and view: reps counted, scores of good and bad
   videos, and for every check the values on good and on bad reps, with how well that check tells
   them apart (AUC: 0.5 is a coin toss, 1 is perfect).

       node scripts/calibration/replay.ts TRACKS_DIR --out report.md --json results.json

   `labels.ts` reads the exercise, the form label and the view from each video's name. Node 22.18
   or later runs .ts files as they are; older 22.x needs `--experimental-strip-types`.

   `fixtures/` holds two tracks of the dataset (one person's good squats, front and side) that
   `replay.test.ts` plays on every test run. The full set of tracks is on the fork's
   `calibration-tracks` branch; the results are in docs/dev/CAMERA_MOVEMENT.md, "Calibration".

## Dataset

"A Multi-View Raw Video Dataset of Seven Fitness Exercises with Good/Bad Form Labels", Mendeley
Data, version 3, doi:10.17632/kgbb3yn47p.3, licence CC BY 4.0
(https://data.mendeley.com/datasets/kgbb3yn47p/3). 26 people filmed in a gym from the front, the
side and a diagonal: dumbbell side bend, bent-over dumbbell row, alternating dumbbell curl,
push-up, standing dumbbell shoulder press, bodyweight squat and overhead dumbbell triceps
extension. The side bend is not judged by the camera and is skipped.

The site asks a person to download it (there is a browser check), so it is fetched by hand and
processed on that machine. Pose tracks derived from it are shared under the same CC BY 4.0 terms
with this attribution.

Other datasets looked at (December 2026): Fit3D (registration and its own licence), Fitness-AQA
(by request), RepCount / RepCountA (counting only, licence unclear), Countix (YouTube ids only).
