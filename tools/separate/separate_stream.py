"""Split mono 48 kHz sound into speech, music and effects with Bandit-v2, window by window, over
pipes: nothing is read from or written to disk but the model's own code and weights.

The model and its chunked inference come from the Bandit-v2 code (Apache-2.0) in CODE_DIR; its
training stack (Lightning, Librosa, tqdm) is replaced by the few names the model code imports.

Protocol, little-endian throughout:
  stdin   a window: u32 n, then n float32 samples. n = 0 ends.
  stdout  for each window: u32 n, then n float32 of speech, n of music, n of effects.
  stderr  log lines; the first is "ready" once the model is loaded.

usage: python -I separate_stream.py CODE_DIR CHECKPOINT [mps|cpu]
"""
import importlib.machinery
import os
import struct
import sys
import types

import numpy as np
import torch
from torch import nn

FS = 48000
STEMS = ["speech", "music", "sfx"]
CHUNK_S = 8.0
HOP_S = 4.0  # the paper's setting is 1.0, four times slower
MAX_N = 60 * FS
MODEL = dict(  # configs/models/bandit-mus64.yaml
    in_channels=1, band_type="musical", n_bands=64, normalize_channel_independently=False,
    treat_channel_as_feature=True, n_sqm_modules=8, emb_dim=128, rnn_dim=256,
    bidirectional=True, rnn_type="GRU", mlp_dim=512, hidden_activation="Tanh",
    hidden_activation_kwargs=None, complex_mask=True, use_freq_weights=True, n_fft=2048,
    win_length=2048, hop_length=512, window_fn="hann_window", wkwargs=None, power=None,
    center=True, normalized=True, pad_mode="reflect", onesided=True,
)


def shim(name, **attrs):
    mod = types.ModuleType(name)
    mod.__spec__ = importlib.machinery.ModuleSpec(name, None)
    mod.__dict__.update(attrs)
    sys.modules[name] = mod


def read_exact(f, n):
    buf = bytearray()
    while len(buf) < n:
        part = f.read(n - len(buf))
        if not part:
            return None
        buf += part
    return bytes(buf)


def main():
    code, ckpt = sys.argv[1:3]
    device = sys.argv[3] if len(sys.argv) > 3 else "cpu"
    # The binary stream keeps the real stdout; anything the model code prints goes to stderr.
    out = os.fdopen(os.dup(1), "wb")
    os.dup2(2, 1)
    sys.stdout = sys.stderr
    stdin = sys.stdin.buffer

    shim("pytorch_lightning", LightningModule=nn.Module)
    shim("librosa",
         hz_to_midi=lambda f: 12 * (np.log2(np.asarray(f, dtype=float)) - np.log2(440.0)) + 69,
         midi_to_hz=lambda m: 440.0 * 2.0 ** ((np.asarray(m, dtype=float) - 69) / 12))
    shim("tqdm", tqdm=lambda it, **_: it)
    try:
        import torchaudio.io  # noqa: F401
    except ImportError:
        shim("torchaudio.io", StreamReader=None)

    sys.path.insert(0, code)
    from src.models.bandit.bandit import Bandit
    from src.system.inference_handler import StandardTensorChunkedInferenceHandler

    model = Bandit(stems=STEMS, fs=FS, **MODEL)
    state = torch.load(ckpt, map_location="cpu", weights_only=True)["state_dict"]
    weights = {k[len("model."):]: v for k, v in state.items() if k.startswith("model.")}
    missing, unexpected = model.load_state_dict(weights, strict=False)
    if missing or unexpected:
        print(f"weights do not match the model: {len(missing)} missing, {len(unexpected)} unexpected", file=sys.stderr)
        sys.exit(2)
    model.float().to(device).eval()
    handler = StandardTensorChunkedInferenceHandler(
        chunk_size_seconds=CHUNK_S, hop_size_seconds=HOP_S, inference_batch_size=10, fs=FS)
    print("ready", file=sys.stderr, flush=True)

    while True:
        head = read_exact(stdin, 4)
        if head is None:
            break
        (n,) = struct.unpack("<I", head)
        if n == 0:
            break
        if n > MAX_N:
            print(f"a window of {n} samples is longer than {MAX_N}", file=sys.stderr)
            sys.exit(2)
        raw = read_exact(stdin, 4 * n)
        if raw is None:
            break
        x = torch.from_numpy(np.frombuffer(raw, dtype="<f4").copy())[None, None, :].to(device)
        with torch.inference_mode():
            result = handler(x, model)
        out.write(struct.pack("<I", n))
        for stem in STEMS:
            y = result["estimates"][stem]["audio"][0, 0, :n].float().cpu().numpy().astype("<f4")
            out.write(y.tobytes())
        out.flush()


if __name__ == "__main__":
    main()
