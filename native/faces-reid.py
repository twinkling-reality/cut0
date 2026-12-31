#!/usr/bin/env python3
"""Local-only 512-d AuraFace/ArcFace face re-ID extractor via onnxruntime CoreML EP.

Reads a video or still image locally (or NDJSON batch on stdin), detects faces and
5-point facial landmarks with SCRFD (scrfd_10g_bnkps.onnx), aligns each face to
112x112 canonical ArcFace geometry, and extracts a unit L2-normalized 512-d float32
embedding with AuraFace-v1 (glintr100.onnx). Emits strictly unnamed detections with
base64-encoded float32 embeddings (print_b64), normalized boxes, and capture_quality.
"""
# Parts of this file follow InsightFace (https://github.com/deepinsight/insightface), changed:
#   the five face points       python-package/insightface/utils/face_align.py
#   the overlap filter, the anchors and reading boxes and points back from the detector's output
#                              python-package/insightface/model_zoo/retinaface.py and scrfd.py
# Copyright (c) 2022 Jiankang Deng and Jia Guo. MIT License.
# InsightFace's overlap filter is in turn the one of Fast R-CNN, lib/nms/py_cpu_nms.py
# (https://github.com/rbgirshick/py-faster-rcnn): Copyright (c) 2015 Microsoft Corporation. MIT License.
# Both license texts are in THIRD_PARTY_NOTICES.md.
import argparse
import base64
import json
import os
import signal
import sys
import time
import numpy as np
import cv2
import onnxruntime as ort

# Standard ArcFace 112x112 5-point reference landmarks (left eye, right eye, nose, left mouth, right mouth).
ARCFACE_DST = np.array([
    [38.2946, 51.6963],
    [73.5318, 51.5014],
    [56.0252, 71.7366],
    [41.5493, 92.3655],
    [70.7299, 92.2041],
], dtype=np.float32)

STRIDES = (8, 16, 32)
INPUT_SIZE = 640


def make_session(model_path, use_coreml=True):
    opts = ort.SessionOptions()
    opts.log_severity_level = 3
    avail = ort.get_available_providers()
    providers = []
    if use_coreml and "CoreMLExecutionProvider" in avail:
        providers.append("CoreMLExecutionProvider")
    providers.append("CPUExecutionProvider")
    return ort.InferenceSession(model_path, sess_options=opts, providers=providers)


def nms(boxes, scores, iou_thresh=0.4):
    if len(boxes) == 0:
        return []
    x1, y1, x2, y2 = boxes[:, 0], boxes[:, 1], boxes[:, 2], boxes[:, 3]
    areas = np.maximum(0.0, x2 - x1 + 1.0) * np.maximum(0.0, y2 - y1 + 1.0)
    order = scores.argsort()[::-1]
    keep = []
    while order.size > 0:
        i = order[0]
        keep.append(int(i))
        if order.size == 1:
            break
        xx1 = np.maximum(x1[i], x1[order[1:]])
        yy1 = np.maximum(y1[i], y1[order[1:]])
        xx2 = np.minimum(x2[i], x2[order[1:]])
        yy2 = np.minimum(y2[i], y2[order[1:]])
        w = np.maximum(0.0, xx2 - xx1 + 1.0)
        h = np.maximum(0.0, yy2 - yy1 + 1.0)
        inter = w * h
        ovr = inter / (areas[i] + areas[order[1:]] - inter + 1e-6)
        inds = np.where(ovr <= iou_thresh)[0]
        order = order[inds + 1]
    return keep


class AuraFaceExtractor:
    def __init__(self, models_dir, score_thresh=0.5, nms_thresh=0.4, use_coreml=True):
        det_path = os.path.join(models_dir, "scrfd_10g_bnkps.onnx")
        rec_path = os.path.join(models_dir, "glintr100.onnx")
        if not os.path.isfile(det_path) or not os.path.isfile(rec_path):
            raise FileNotFoundError(f"AuraFace models not found in {models_dir}")
        self.det = make_session(det_path, use_coreml=use_coreml)
        self.rec = make_session(rec_path, use_coreml=use_coreml)
        self.det_in = self.det.get_inputs()[0].name
        self.rec_in = self.rec.get_inputs()[0].name
        self.score_thresh = score_thresh
        self.nms_thresh = nms_thresh
        self.providers = list(self.rec.get_providers())
        self._anchors = {}
        for stride in STRIDES:
            h = INPUT_SIZE // stride
            w = INPUT_SIZE // stride
            ac = np.stack(np.mgrid[:h, :w][::-1], axis=-1).astype(np.float32)
            ac = (ac * stride).reshape((-1, 2))
            ac = np.stack([ac, ac], axis=1).reshape((-1, 2))  # 2 anchors per cell
            self._anchors[stride] = ac

    def detect(self, bgr):
        h, w = bgr.shape[:2]
        if h < 16 or w < 16:
            return [], [], []
        im_ratio = float(h) / float(w)
        if im_ratio > 1.0:
            new_h = INPUT_SIZE
            new_w = max(1, int(new_h / im_ratio))
        else:
            new_w = INPUT_SIZE
            new_h = max(1, int(new_w * im_ratio))
        det_scale = float(new_h) / float(h)
        resized = cv2.resize(bgr, (new_w, new_h), interpolation=cv2.INTER_LINEAR)
        canvas = np.zeros((INPUT_SIZE, INPUT_SIZE, 3), dtype=np.uint8)
        canvas[:new_h, :new_w, :] = resized
        # SCRFD expects RGB normalized by (x - 127.5) / 128.0 in NCHW float32.
        rgb = cv2.cvtColor(canvas, cv2.COLOR_BGR2RGB).astype(np.float32)
        blob = ((rgb - 127.5) / 128.0).transpose(2, 0, 1)[None, ...]
        outs = self.det.run(None, {self.det_in: blob})
        fmc = len(STRIDES)
        scores_list, bboxes_list, kpss_list = [], [], []
        for idx, stride in enumerate(STRIDES):
            scores = outs[idx].reshape(-1)
            bbox_preds = outs[idx + fmc].reshape(-1, 4) * stride
            kps_preds = outs[idx + fmc * 2].reshape(-1, 10) * stride
            pos = np.where(scores >= self.score_thresh)[0]
            if pos.size == 0:
                continue
            ac = self._anchors[stride][pos]
            b = bbox_preds[pos]
            x1 = ac[:, 0] - b[:, 0]
            y1 = ac[:, 1] - b[:, 1]
            x2 = ac[:, 0] + b[:, 2]
            y2 = ac[:, 1] + b[:, 3]
            boxes = np.stack([x1, y1, x2, y2], axis=-1) / det_scale
            k = kps_preds[pos].reshape(-1, 5, 2)
            k[:, :, 0] += ac[:, 0:1]
            k[:, :, 1] += ac[:, 1:2]
            k /= det_scale
            scores_list.append(scores[pos])
            bboxes_list.append(boxes)
            kpss_list.append(k)
        if not scores_list:
            return [], [], []
        all_scores = np.concatenate(scores_list)
        all_boxes = np.concatenate(bboxes_list, axis=0)
        all_kpss = np.concatenate(kpss_list, axis=0)
        keep = nms(all_boxes, all_scores, self.nms_thresh)
        return all_boxes[keep], all_scores[keep], all_kpss[keep]

    def embed_frame(self, bgr, max_faces=8):
        h, w = bgr.shape[:2]
        boxes, scores, kpss = self.detect(bgr)
        if len(boxes) == 0:
            return []
        faces = []
        order = np.argsort(-scores)[:max_faces]
        for idx in order:
            box = boxes[idx]
            score = float(scores[idx])
            kps = kpss[idx].astype(np.float32)
            x1 = max(0.0, min(float(w), float(box[0])))
            y1 = max(0.0, min(float(h), float(box[1])))
            x2 = max(0.0, min(float(w), float(box[2])))
            y2 = max(0.0, min(float(h), float(box[3])))
            bw = x2 - x1
            bh = y2 - y1
            if bw < 20 or bh < 20:
                continue
            M, _ = cv2.estimateAffinePartial2D(kps, ARCFACE_DST, method=cv2.LMEDS)
            if M is None:
                continue
            aligned = cv2.warpAffine(bgr, M, (112, 112), borderValue=0.0)
            # Compute local face quality: detection score + sharpness + frontalness from eye-nose symmetry.
            gray = cv2.cvtColor(aligned, cv2.COLOR_BGR2GRAY)
            sharp = float(cv2.Laplacian(gray, cv2.CV_64F).var())
            sharp_norm = min(1.0, sharp / 350.0)
            eye_dist = max(1.0, float(np.linalg.norm(kps[1] - kps[0])))
            nose_rel = float((kps[2][0] - kps[0][0]) / eye_dist)
            frontal = max(0.0, 1.0 - abs(nose_rel - 0.5) * 2.0)
            quality = round(float(min(1.0, 0.45 * score + 0.35 * sharp_norm + 0.20 * frontal)), 3)

            rgb = cv2.cvtColor(aligned, cv2.COLOR_BGR2RGB).astype(np.float32)
            blob = ((rgb - 127.5) / 127.5).transpose(2, 0, 1)[None, ...]
            emb = self.rec.run(None, {self.rec_in: blob})[0].reshape(-1).astype(np.float32)
            norm = float(np.linalg.norm(emb))
            if not np.isfinite(norm) or norm <= 1e-8:
                continue
            emb = (emb / norm).astype("<f4")
            print_b64 = base64.b64encode(emb.tobytes()).decode("ascii")
            faces.append({
                "box": [round(x1 / w, 4), round(y1 / h, 4), round(bw / w, 4), round(bh / h, 4)],
                "det_score": round(score, 3),
                "capture_quality": quality,
                "print_b64": print_b64,
            })
        return faces

    def process_media(self, media_path, timestamps=None, step=1.0, max_frames=90, is_image=False):
        if not os.path.isfile(media_path):
            return {"frames": [], "error": "file not found"}
        if is_image:
            img = cv2.imread(media_path)
            if img is None:
                return {"frames": [], "error": "cannot read image"}
            faces = self.embed_frame(img)
            return {"frames": ([{"t": 0.0, "faces": faces}] if faces else [])}

        cap = cv2.VideoCapture(media_path)
        if not cap.isOpened():
            return {"frames": [], "error": "cannot open video"}
        try:
            fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
            nframes = cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0.0
            dur = (nframes / fps) if (fps > 0 and nframes > 0) else 0.0
            if timestamps is not None and len(timestamps) > 0:
                ts_list = sorted(set(round(float(t), 3) for t in timestamps if t is not None and float(t) >= 0))
                if len(ts_list) > max_frames:
                    # Uniformly thin while keeping ends
                    idxs = np.linspace(0, len(ts_list) - 1, max_frames).round().astype(int)
                    ts_list = [ts_list[i] for i in idxs]
            else:
                if dur <= 0:
                    ts_list = [0.0]
                else:
                    eff_step = max(float(step), dur / float(max_frames))
                    ts_list = []
                    t = min(0.5, dur * 0.5)
                    while t < dur - 0.05 and len(ts_list) < max_frames:
                        ts_list.append(round(t, 3))
                        t += eff_step
                    if not ts_list:
                        ts_list = [0.0]

            out_frames = []
            for t in ts_list:
                cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000.0)
                ok, frame = cap.read()
                if not ok or frame is None:
                    continue
                faces = self.embed_frame(frame)
                if faces:
                    out_frames.append({"t": round(float(t), 3), "faces": faces})
            return {"frames": out_frames, "sampled": len(ts_list)}
        finally:
            cap.release()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", required=True)
    ap.add_argument("--video", default=None)
    ap.add_argument("--image", default=None)
    ap.add_argument("--timestamps", default=None)
    ap.add_argument("--step", type=float, default=1.0)
    ap.add_argument("--max-frames", type=int, default=90)
    ap.add_argument("--score-thresh", type=float, default=0.5)
    ap.add_argument("--cpu-only", action="store_true")
    ap.add_argument("--batch", action="store_true")
    ap.add_argument("--info", action="store_true")
    args = ap.parse_args()

    # Told to end, it ends as usual: only then CoreML takes away the models it laid down in the temporary folder.
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))

    t0 = time.monotonic()
    ext = AuraFaceExtractor(args.models, score_thresh=args.score_thresh, use_coreml=not args.cpu_only)
    load_ms = round((time.monotonic() - t0) * 1000.0, 1)

    if args.info:
        print(json.dumps({
            "model": "auraface-v1",
            "dim": 512,
            "onnxruntime": ort.__version__,
            "providers": ext.providers,
            "load_ms": load_ms,
        }))
        return

    if args.batch:
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            req = json.loads(line)
            st = time.monotonic()
            res = ext.process_media(
                req["path"],
                timestamps=req.get("timestamps"),
                step=float(req.get("step", args.step)),
                max_frames=int(req.get("max_frames", args.max_frames)),
                is_image=bool(req.get("is_image", False)),
            )
            res["id"] = req.get("id")
            res["ms"] = round((time.monotonic() - st) * 1000.0, 1)
            sys.stdout.write(json.dumps(res) + "\n")
            sys.stdout.flush()
        return

    ts = None
    if args.timestamps:
        ts = [float(x) for x in args.timestamps.split(",") if x.strip()]
    media_path = args.image or args.video
    if not media_path:
        sys.stderr.write("error: give --video, --image, --batch, or --info\n")
        sys.exit(2)
    res = ext.process_media(media_path, timestamps=ts, step=args.step, max_frames=args.max_frames, is_image=bool(args.image))
    res["model"] = "auraface-v1"
    res["dim"] = 512
    res["providers"] = ext.providers
    print(json.dumps(res))


if __name__ == "__main__":
    main()
