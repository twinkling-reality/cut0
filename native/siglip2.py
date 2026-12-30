#!/usr/bin/env python3
"""
Local SigLIP 2 SO400M ONNX vision + text embedding worker for cut0.
100% local, zero network calls.

Modes:
  --info        Print model & onnxruntime info as JSON and exit.
  --text-worker Persistent NDJSON stdin/stdout text encoder worker:
                  in:  {"q": "sunset over turquoise lake"}
                  out: {"ok": true, "model": "...", "dim": 1152, "vec_b64": "<f32>", "ms": 48.2}
  --embed-batch Persistent NDJSON stdin/stdout video/image keyframe encoder worker:
                  in:  {"file": "/abs/path.mp4", "timestamps": [0.5, 1.5, ...], "is_image": false, "batch_size": 8}
                  out: {"ok": true, "model": "...", "dim": 1152, "frames": [{"t": 0.5, "vec_f16_b64": "..."}], "ms": ...}
"""
import argparse
import base64
import io
import json
import os
import sys
import time

import cv2
import numpy as np
import onnxruntime as ort
import sentencepiece as spm
from PIL import Image, ImageCms, ImageOps

MODEL_NAME = "siglip2-so400m-patch14-384"
IMG_SIZE = 384
MAX_TEXT_LEN = 64
EOS_TOKEN_ID = 1


def find_vision_onnx(models_dir: str) -> str:
    for rel in ("onnx/vision_model.onnx", "onnx/vision_model_fp16.onnx", "vision_model.onnx", "vision_model_fp16.onnx"):
        p = os.path.join(models_dir, rel)
        if os.path.exists(p):
            return p
    raise FileNotFoundError(f"SigLIP 2 vision ONNX model not found in {models_dir}")


def find_text_onnx(models_dir: str) -> str:
    for rel in ("onnx/text_model_int8.onnx", "onnx/text_model.onnx", "text_model_int8.onnx", "text_model.onnx"):
        p = os.path.join(models_dir, rel)
        if os.path.exists(p):
            return p
    raise FileNotFoundError(f"SigLIP 2 text ONNX model not found in {models_dir}")


def select_providers(use_coreml: bool = False, device: str | None = None, cache_dir: str | None = None):
    mode = (device if device is not None else os.environ.get("CUT0_SIGLIP_DEVICE", "auto")).strip().lower()
    if mode not in ("auto", "coreml", "cpu"):
        mode = "auto"
    avail = ort.get_available_providers()
    if use_coreml and mode != "cpu" and "CoreMLExecutionProvider" in avail:
        coreml_opts = {"MLComputeUnits": "ALL", "ModelFormat": "MLProgram"}
        if cache_dir:
            try:
                os.makedirs(cache_dir, exist_ok=True)
                if os.access(cache_dir, os.W_OK):
                    coreml_opts["ModelCacheDirectory"] = cache_dir
            except OSError:
                pass
        return [("CoreMLExecutionProvider", coreml_opts), "CPUExecutionProvider"]
    return ["CPUExecutionProvider"]


def make_session(model_path: str, threads: int, use_coreml: bool = False, cache_dir: str | None = None, device: str | None = None) -> ort.InferenceSession:
    so = ort.SessionOptions()
    so.intra_op_num_threads = max(1, threads)
    so.inter_op_num_threads = 1
    so.log_severity_level = 3
    providers = select_providers(use_coreml=use_coreml, device=device, cache_dir=cache_dir)
    if providers[0] != "CPUExecutionProvider":
        try:
            return ort.InferenceSession(model_path, sess_options=so, providers=providers)
        except Exception:
            pass
    return ort.InferenceSession(model_path, sess_options=so, providers=["CPUExecutionProvider"])


def preprocess_rgb(rgb: np.ndarray) -> np.ndarray:
    im = Image.fromarray(rgb)
    if im.size != (IMG_SIZE, IMG_SIZE):
        im = im.resize((IMG_SIZE, IMG_SIZE), Image.Resampling.BILINEAR)
    arr = np.asarray(im, dtype=np.float32)
    arr = (arr / 255.0 - 0.5) / 0.5
    return np.transpose(arr, (2, 0, 1))


def upright_srgb(im):
    # As a person sees it: the way up it says it has, and its own colours as sRGB.
    icc = im.info.get("icc_profile")
    im = ImageOps.exif_transpose(im)
    if icc and im.mode in ("RGB", "L", "CMYK"):
        try:
            return ImageCms.profileToProfile(im, ImageCms.ImageCmsProfile(io.BytesIO(icc)), ImageCms.createProfile("sRGB"), outputMode="RGB")
        except ImageCms.PyCMSError:
            pass  # a profile that does not fit its picture: the colours as they are written
    return im.convert("RGB")


def decode_frames(media_path: str, timestamps, is_image: bool):
    if is_image:
        with Image.open(media_path) as im:
            rgb = np.asarray(upright_srgb(im))
        return [(0.0, preprocess_rgb(rgb))]

    cap = cv2.VideoCapture(media_path)
    if not cap.isOpened():
        raise RuntimeError(f"cannot open media: {media_path}")
    fps = cap.get(cv2.CAP_PROP_FPS) or 0.0
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    dur = (total / fps) if (fps > 0 and total > 0) else 0.0

    ts_list = sorted(set(round(max(0.0, float(t)), 3) for t in (timestamps or [])))
    if not ts_list:
        if dur > 0:
            n = max(1, int(dur) + 1)
            ts_list = [round(min(dur - 0.05, float(i)), 3) for i in range(n)]
        else:
            ts_list = [0.0]

    out = []
    try:
        # Sequential read when timestamps are dense (1 fps) is much faster than repeated seeks.
        if fps > 0 and total > 0 and len(ts_list) >= 4 and (ts_list[-1] - ts_list[0]) / max(1, len(ts_list)) <= 2.5:
            target_frames = [(t, min(max(0, int(round(t * fps))), max(0, total - 1))) for t in ts_list]
            # Deduplicate identical frame indices while keeping requested timestamp
            idx_map = {}
            for t, fi in target_frames:
                idx_map.setdefault(fi, []).append(t)
            wanted = sorted(idx_map.keys())
            wi = 0
            cur = 0
            if wanted[0] > 30:
                cap.set(cv2.CAP_PROP_POS_FRAMES, wanted[0])
                cur = wanted[0]
            while wi < len(wanted):
                ok = cap.grab()
                if not ok:
                    break
                if cur == wanted[wi]:
                    ok2, bgr = cap.retrieve()
                    if ok2 and bgr is not None:
                        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
                        chw = preprocess_rgb(rgb)
                        for t in idx_map[cur]:
                            out.append((t, chw))
                    wi += 1
                cur += 1
        else:
            for t in ts_list:
                cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000.0)
                ok, bgr = cap.read()
                if not ok or bgr is None:
                    continue
                rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
                out.append((t, preprocess_rgb(rgb)))
    finally:
        cap.release()
    return out


def embed_frames(v_sess: ort.InferenceSession, decoded, batch_size: int = 8):
    if not decoded:
        return []
    out = []
    bs = max(1, min(16, int(batch_size or 8)))
    for i in range(0, len(decoded), bs):
        chunk = decoded[i : i + bs]
        px = np.stack([x[1] for x in chunk], axis=0).astype(np.float32, copy=False)
        vecs = v_sess.run(["pooler_output"], {"pixel_values": px})[0]
        norms = np.linalg.norm(vecs, axis=-1, keepdims=True)
        norms = np.where(norms > 1e-9, norms, 1.0)
        vecs = (vecs / norms).astype(np.float16)
        for (t, _), v16 in zip(chunk, vecs):
            out.append({
                "t": round(float(t), 3),
                "vec_f16_b64": base64.b64encode(v16.tobytes()).decode("ascii"),
            })
    return out


def run_text_worker(models_dir: str, threads: int):
    t_path = find_text_onnx(models_dir)
    sp = spm.SentencePieceProcessor(model_file=os.path.join(models_dir, "tokenizer.model"))
    t_sess = make_session(t_path, threads)
    dim = int(t_sess.get_outputs()[1].shape[-1]) if len(t_sess.get_outputs()) > 1 else 1152

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        t0 = time.perf_counter()
        try:
            req = json.loads(line)
            q = str(req.get("q") or "").strip()
            if not q:
                raise ValueError("empty query")
            ids = sp.encode(q.lower(), out_type=int)[: MAX_TEXT_LEN - 1] + [EOS_TOKEN_ID]
            arr = np.zeros((1, MAX_TEXT_LEN), dtype=np.int64)
            arr[0, : len(ids)] = ids
            vec = t_sess.run(["pooler_output"], {"input_ids": arr})[0][0].astype(np.float32)
            norm = float(np.linalg.norm(vec))
            if norm > 1e-9:
                vec = vec / norm
            resp = {
                "ok": True,
                "model": MODEL_NAME,
                "dim": int(vec.shape[0]),
                "vec_b64": base64.b64encode(vec.tobytes()).decode("ascii"),
                "ms": round((time.perf_counter() - t0) * 1000.0, 2),
            }
        except Exception as e:
            resp = {"ok": False, "error": str(e)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


def run_embed_batch(models_dir: str, threads: int, default_bs: int, device: str = "auto"):
    v_path = find_vision_onnx(models_dir)
    use_coreml = device != "cpu"
    cache_dir = os.path.join(models_dir, ".coreml-cache")
    v_sess = make_session(v_path, threads, use_coreml=use_coreml, cache_dir=cache_dir, device=device)
    dim = 1152
    for o in v_sess.get_outputs():
        if o.name == "pooler_output" and o.shape and isinstance(o.shape[-1], int):
            dim = int(o.shape[-1])

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        t0 = time.perf_counter()
        try:
            req = json.loads(line)
            media_path = req["file"]
            timestamps = req.get("timestamps")
            is_image = bool(req.get("is_image", False))
            bs = int(req.get("batch_size") or default_bs)
            decoded = decode_frames(media_path, timestamps, is_image)
            try:
                frames = embed_frames(v_sess, decoded, batch_size=bs)
            except Exception:
                if "CoreMLExecutionProvider" not in v_sess.get_providers():
                    raise
                v_sess = make_session(v_path, threads, use_coreml=False)
                frames = embed_frames(v_sess, decoded, batch_size=bs)
            resp = {
                "ok": True,
                "model": MODEL_NAME,
                "dim": dim,
                "frames": frames,
                "count": len(frames),
                "providers": list(v_sess.get_providers()),
                "ms": round((time.perf_counter() - t0) * 1000.0, 1),
            }
        except Exception as e:
            resp = {"ok": False, "error": str(e)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


def main():
    env_device = os.environ.get("CUT0_SIGLIP_DEVICE", "auto").strip().lower()
    if env_device not in ("auto", "coreml", "cpu"):
        env_device = "auto"
    ap = argparse.ArgumentParser()
    ap.add_argument("--models-dir", required=True)
    ap.add_argument("--info", action="store_true")
    ap.add_argument("--text-worker", action="store_true")
    ap.add_argument("--embed-batch", action="store_true")
    ap.add_argument("--threads", type=int, default=min(12, os.cpu_count() or 8))
    ap.add_argument("--batch-size", type=int, default=8)
    ap.add_argument("--device", choices=("auto", "coreml", "cpu"), default=env_device)
    args = ap.parse_args()

    if args.info:
        v_path = find_vision_onnx(args.models_dir)
        t_path = find_text_onnx(args.models_dir)
        avail = list(ort.get_available_providers())
        providers = (
            ["CoreMLExecutionProvider", "CPUExecutionProvider"]
            if (args.device != "cpu" and "CoreMLExecutionProvider" in avail)
            else ["CPUExecutionProvider"]
        )
        print(json.dumps({
            "model": MODEL_NAME,
            "dim": 1152,
            "vision_onnx": os.path.basename(v_path),
            "text_onnx": os.path.basename(t_path),
            "onnxruntime": ort.__version__,
            "available_providers": avail,
            "providers": providers,
        }))
        return

    if args.text_worker:
        run_text_worker(args.models_dir, threads=min(8, args.threads))
        return

    if args.embed_batch:
        run_embed_batch(args.models_dir, threads=args.threads, default_bs=args.batch_size, device=args.device)
        return

    ap.error("specify one of --info, --text-worker, or --embed-batch")


if __name__ == "__main__":
    main()
