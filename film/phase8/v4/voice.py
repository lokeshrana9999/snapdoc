from pathlib import Path

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

root = Path(__file__).resolve().parent
models = root.parent / "voice-test"
output = root / "out" / "voice"
output.mkdir(parents=True, exist_ok=True)
rows = [s.split("|") for s in (root / "VISION.md").read_text(
    encoding="utf-8-sig").splitlines() if s.startswith("|") and s[1].isdigit()]
if len(rows) != 18:
    raise ValueError(f"Expected 18 reads, found {len(rows)}")

with (output.parent / "helper2.md").open("w", encoding="utf-8") as report:
    def log(message):
        print(message, file=report, flush=True)
        print(message, flush=True)

    log("# Fenrir narration\n\nKokoro am_fenrir, US English, speed 1.0. Mono PCM16 at 24 kHz. "
        "Durations measured from saved files. Starts are planning times.\n")
    log("|File|Planned start (s)|Duration (s)|\n|---|---:|---:|")
    engine = Kokoro(str(models / "kokoro-v1.0.onnx"), str(models / "voices-v1.0.bin"))
    total = 0
    for index, (_, start, _, line, _) in enumerate(rows):
        audio, rate = engine.create(line, voice="am_fenrir", speed=1.0, lang="en-us")
        path = output / f"{index}.wav"
        sf.write(path, audio, rate, subtype="PCM_16")
        samples, hz = sf.read(path)
        if hz != 24000 or samples.shape != (len(audio),) or not np.any(samples):
            raise ValueError(f"Invalid audio in {path}")
        total += len(samples)
        log(f"|voice/{path.name}|{start}|{len(samples)/hz:.3f}|")
    log(f"\nVerified all 18 reads. Combined duration without gaps is {total/24000:.3f} seconds.")
