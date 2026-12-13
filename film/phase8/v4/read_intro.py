from pathlib import Path

lines = [
    "Snapdoc is a local-first Markdown and screenshot editor for writing guides.",
    "I'll mark up a screenshot, review an AI draft before I add it, and export the guide as a PDF for a colleague.",
    "My colleague needs to check whether a credit actually came off an invoice. I'll start with the heading.",
]

if __name__ == "__main__":
    from kokoro_onnx import Kokoro
    import soundfile as sf
    models = Path("../voice-test")
    engine = Kokoro(str(models/"kokoro-v1.0.onnx"), str(models/"voices-v1.0.bin"))
    for i, line in enumerate(lines):
        audio, rate = engine.create(line, voice="am_fenrir", speed=1.0, lang="en-us")
        sf.write(f"out/voice/intro{i}.wav", audio, rate, subtype="PCM_16")
        print(i, len(audio)/rate, flush=True)
