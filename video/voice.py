"""The intro video's narration, spoken by Kokoro (an open text-to-speech model, Apache 2.0, run on this computer).

  python video/voice.py speak MODEL_DIR   every caption in scenes.mjs -> video/voice/*.wav and clips.json
  python video/voice.py mix               the clips at the times the recorder noted -> video/frames/narration.wav

MODEL_DIR holds kokoro-v1.0.*onnx and voices-v1.0.bin (github.com/thewh1teagle/kokoro-onnx, release
model-files-v1.0; pip install kokoro-onnx). Only captions whose text changed are spoken again.
"""
import hashlib
import json
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
OUT = HERE / "voice"
RATE = 24000  # Hz, the model's
VOICE, SPEED = "bf_emma", 1.0
# Written one way, said another.
SAY = {
    "ⓘ": "info button", " — ": ", ", " – ": ", ", "“": "", "”": "", "wger": "vayga", "EMG": "E.M.G.", "musculoskeletal": "musculo-skeletal", "MIT-licensed": "M.I.T. licensed",
    "CC-BY-SA": "Creative Commons, attribution, share alike", "ARMS": "arms", "3D": "three D",
}


def spoken(text):
    for written, said in SAY.items():
        text = text.replace(written, said)
    return text


def write_wav(path, samples):
    with wave.open(str(path), "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(RATE)
        f.writeframes((np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())


def read_wav(path):
    with wave.open(str(path), "rb") as f:
        return np.frombuffer(f.readframes(f.getnframes()), "<i2").astype(np.float32) / 32767


def trimmed(samples, floor=0.01):
    """Without the silence at both ends."""
    loud = np.flatnonzero(np.abs(samples) > floor)
    return samples[loud[0]:loud[-1] + int(0.08 * RATE)] if loud.size else samples


def speak(model_dir):
    from kokoro_onnx import Kokoro

    models = sorted(Path(model_dir).glob("kokoro-v1.0*.onnx"))
    if not models:
        sys.exit(f"no kokoro-v1.0*.onnx in {model_dir}")
    kokoro = Kokoro(str(models[0]), str(Path(model_dir) / "voices-v1.0.bin"))
    code = "import('./scenes.mjs').then((m) => console.log(JSON.stringify(m.T)))"
    texts = json.loads(subprocess.run(["node", "-e", code], cwd=HERE, capture_output=True, check=True).stdout.decode("utf-8"))
    OUT.mkdir(exist_ok=True)
    clips = {}
    for name, text in texts.items():
        said = spoken(text)
        path = OUT / f"{name}-{hashlib.sha256(f'{VOICE}{SPEED}{said}'.encode()).hexdigest()[:8]}.wav"
        if not path.exists():
            samples, rate = kokoro.create(said, voice=VOICE, speed=SPEED, lang="en-gb")
            if rate != RATE:
                sys.exit(f"the model speaks at {rate} Hz, expected {RATE}")
            write_wav(path, trimmed(samples))
        clips[text] = {"file": path.name, "seconds": round(len(read_wav(path)) / RATE, 3)}
        print(f"{name}: {clips[text]['seconds']:.1f} s")
    (OUT / "clips.json").write_text(json.dumps(clips, ensure_ascii=False, indent=1), encoding="utf-8")


def mix():
    frames = HERE / "frames"
    voice = json.loads((frames / "voice.json").read_text(encoding="utf-8"))
    if not voice:
        sys.exit("no narration noted: run voice.py speak, then record.mjs")
    track = np.zeros(int((max(v["at"] + v["seconds"] for v in voice) + 1) * RATE), np.float32)
    for v in voice:
        clip, start = read_wav(OUT / v["file"]), int((v["at"] + 0.25) * RATE)  # a moment after the caption appears
        track[start:start + len(clip)] += clip[:len(track) - start]
    write_wav(frames / "narration.wav", track * (0.89 / max(1e-6, float(np.abs(track).max()))))


if __name__ == "__main__":
    if sys.argv[1:2] == ["speak"] and len(sys.argv) == 3:
        speak(sys.argv[2])
    elif sys.argv[1:] == ["mix"]:
        mix()
    else:
        sys.exit(__doc__)
