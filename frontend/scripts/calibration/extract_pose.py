#!/usr/bin/env python3
"""Turn exercise videos into pose tracks for the camera calibration (README.md beside this file).

Runs MediaPipe Pose Landmarker (the full model, the one the app uses) over every video under a
folder and writes one gzipped JSON track per video: the 33 picture landmarks and the 33 world
landmarks of each sampled frame. Only these numbers leave the machine; the videos stay where they
are and are never copied into the repository.

    pip install mediapipe opencv-python-headless
    python extract_pose.py VIDEO_DIR OUT_DIR [--fps 15] [--model PATH]

Track format (gzip JSON): {"src": relative path, "w", "h", "fps", "frames": [[t_ms, lm, world]]}
where lm and world are 33 x [x, y, z, visibility] flattened, or null when no body was found.
"""
import argparse
import gzip
import json
import os
import sys
import urllib.request

import cv2
import mediapipe as mp
from mediapipe.tasks.python import BaseOptions, vision

MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task'
VIDEO_EXT = ('.mp4', '.mov', '.avi', '.mkv', '.webm', '.m4v')


def flat(points, digits=3):
    out = []
    for p in points:
        out += [round(p.x, digits), round(p.y, digits), round(p.z, digits), round(getattr(p, 'visibility', 1.0) or 0.0, 2)]
    return out


def model_path(given):
    if given:
        return given
    here = os.path.dirname(os.path.abspath(__file__))
    for cand in (os.path.join(here, '..', '..', 'public', 'mediapipe', 'models', 'pose_landmarker_full.task'),
                 os.path.join(here, 'pose_landmarker_full.task')):
        if os.path.exists(cand):
            return cand
    dest = os.path.join(here, 'pose_landmarker_full.task')
    print('downloading the pose model...', file=sys.stderr)
    urllib.request.urlretrieve(MODEL_URL, dest)
    return dest


def track(path, model, fps):
    opts = vision.PoseLandmarkerOptions(base_options=BaseOptions(model_asset_path=model),
                                        running_mode=vision.RunningMode.VIDEO, num_poses=1)
    cap = cv2.VideoCapture(path)
    src_fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)); h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    step = max(1, round(src_fps / fps))
    frames = []
    with vision.PoseLandmarker.create_from_options(opts) as lm:
        i = 0
        while True:
            ok = cap.grab()
            if not ok:
                break
            if i % step == 0:
                ok, bgr = cap.retrieve()
                if not ok:
                    break
                t = int(round(i * 1000.0 / src_fps))
                img = mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB))
                res = lm.detect_for_video(img, t)
                if res.pose_landmarks:
                    pic = res.pose_landmarks[0]
                    world = res.pose_world_landmarks[0] if res.pose_world_landmarks else None
                    # World points carry the picture visibility, as lib/pose/landmarks.ts does.
                    wl = None
                    if world:
                        wl = flat(world)
                        for k, p in enumerate(pic):
                            wl[k * 4 + 3] = round(getattr(p, 'visibility', 1.0) or 0.0, 2)
                    frames.append([t, flat(pic), wl])
                else:
                    frames.append([t, None, None])
            i += 1
    cap.release()
    return {'w': w, 'h': h, 'fps': round(src_fps / step, 2), 'frames': frames}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('video_dir'); ap.add_argument('out_dir')
    ap.add_argument('--fps', type=float, default=15.0)
    ap.add_argument('--model')
    a = ap.parse_args()
    model = model_path(a.model)
    vids = []
    for root, _, files in os.walk(a.video_dir):
        vids += [os.path.join(root, f) for f in files if f.lower().endswith(VIDEO_EXT)]
    vids.sort()
    print(f'{len(vids)} videos', file=sys.stderr)
    for n, v in enumerate(vids, 1):
        rel = os.path.relpath(v, a.video_dir)
        out = os.path.join(a.out_dir, os.path.splitext(rel)[0] + '.json.gz')
        if os.path.exists(out):
            continue
        os.makedirs(os.path.dirname(out), exist_ok=True)
        try:
            t = track(v, model, a.fps)
        except Exception as e:  # one bad file must not stop the run
            print(f'[{n}/{len(vids)}] {rel}: {e}', file=sys.stderr)
            continue
        t['src'] = rel.replace(os.sep, '/')
        with gzip.open(out + '.part', 'wt', encoding='utf-8') as f:
            json.dump(t, f, separators=(',', ':'))
        os.replace(out + '.part', out)
        seen = sum(1 for fr in t['frames'] if fr[1])
        print(f'[{n}/{len(vids)}] {rel}: {seen}/{len(t["frames"])} frames with a body', file=sys.stderr)


if __name__ == '__main__':
    main()
