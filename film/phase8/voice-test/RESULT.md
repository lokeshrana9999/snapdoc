# Phase 8 voice test

**Start with Fenrir, then compare the Lokesh clone.** Both passed a local Whisper base.en check of all four sentences, including the name and product. Fenrir had the widest estimated pitch range and the clone had the narrowest. Check the clone against the original for resemblance and listen for flat delivery before considering it for the film.

I could not listen to the audio here. Scores are provisional estimates from pacing, pitch variation and transcription accuracy. They cannot establish human naturalness or speaker similarity.

| Sample file | Engine and voice | Installed size / setup | Synthesis | Estimated naturalness | Licence or terms | Two-minute script |
|---|---|---|---|---|---|---|
| sample-1-kokoro-am_michael.wav | Kokoro Michael, US | 576 MB / 6m 27s | 10.6s | 3.5/5 | Apache 2.0 weights | Yes, check the name |
| sample-2-kokoro-am_fenrir.wav | Kokoro Fenrir, US | Same install | 11.0s | 4/5 | Apache 2.0 weights | Yes, vary pauses by section |
| sample-3-kokoro-bm_george.wav | Kokoro George, UK | Same install | 14.2s | 3/5 | Apache 2.0 weights | Yes, review the extra mid-sentence pause |
| sample-4-pocket-lokesh-clone.wav | Kyutai Pocket TTS, synthetic Lokesh clone | +510 MB / 1m 54s | 12.5s | 3/5 | CC BY 4.0 weights, consent required | Possible, review each sentence for omissions and tone |
| No WAV | Hosted Mira Ankit, Indian English | Browser only | No download | Unrated | Free trial, publication via API | Outside this brief |
| No WAV | Edge Read Aloud, Prabhat | Skipped | n/a | Unrated | Could not verify permission for third-party export | Unverified |

All four 24 kHz mono WAVs measured -16.0 LUFS integrated with FFmpeg ebur128, with true peaks at or below -1.2 dBTP. Durations in order were 15.52, 14.27, 16.39 and 14.27 seconds. Sentence gaps measured 0.52 to 0.70 seconds. Kokoro speeds were 0.95, 1.01, 0.97 and 0.99. Pocket used its own prosody. Synthesis times exclude model loading and mastering. Approximate decimal sizes include unpacked models and installed packages, excluding downloads, caches and verification tools. Setup overlapped and Pocket used shared NumPy and SoundFile dependencies.

Whisper returned “Locush” for Michael and George, a pronunciation flag that needs a listener. The estimated 10th to 90th percentile pitch spans were 94–151, 99–208, 114–180 and 74–89 Hz respectively. Pitch tracking can miss octaves. The first clone attempts had transcription errors. Switching to seconds 13–25 of morning-01.m4a and spelling snapdoc as “Snap Doc” gave the cleanest clone transcript. The recording stayed local.

[Hexgrad Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) ran via [kokoro-onnx](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0). The clone used [Kyutai Pocket TTS](https://huggingface.co/kyutai/pocket-tts) via the [sherpa-onnx export](https://github.com/k2-fsa/sherpa-onnx/releases/tag/tts-models), conditioned on the owner's recording. Credit Kyutai and retain [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) attribution for reused model materials. Identify the voice as synthetic.

[Voice Infra](https://voice.miraiminds.co/tools/text-to-speech-indian-english) received only the supplied intro for the Ankit demo. Two browser attempts timed out before a download appeared. The provider directs published voice-overs to its API. [Microsoft's Read Aloud documentation](https://learn.microsoft.com/en-us/deployedge/microsoft-edge-browser-policies/readaloudenabled) describes in-browser listening. I did not use edge-tts.

Only section 1 was generated. WAVs and tools are local and ignored.
