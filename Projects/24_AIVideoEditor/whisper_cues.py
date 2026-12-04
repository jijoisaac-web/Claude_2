import json
import subprocess
import sys
import numpy as np
from faster_whisper import WhisperModel

def decode_wav_ffmpeg(wav_path: str, sample_rate: int = 16000) -> np.ndarray:
    cmd = [
        "ffmpeg",
        "-nostdin",
        "-i", wav_path,
        "-f", "f32le",
        "-acodec", "pcm_f32le",
        "-ac", "1",
        "-ar", str(sample_rate),
        "pipe:1",
    ]
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True)
    audio = np.frombuffer(proc.stdout, dtype=np.float32)
    if audio.size == 0:
        raise RuntimeError(f"FFmpeg decoded 0 audio samples from {wav_path}")
    return audio

def main():
    if len(sys.argv) < 3:
        print("Usage: python whisper_cues.py <input.wav> <output.json>")
        sys.exit(1)

    wav_path = sys.argv[1]
    out_path = sys.argv[2]

    audio = decode_wav_ffmpeg(wav_path)
    model = WhisperModel("base", device="cpu", compute_type="int8")
    segments, _ = model.transcribe(audio, beam_size=5)

    cues = []
    for seg in segments:
        txt = seg.text.strip()
        if txt:
            start = round(float(seg.start), 2)
            end = round(float(seg.end), 2)
            print(f"{start:.2f}s -> {end:.2f}s : {txt}")
            cues.append({
                "startSec": start,
                "endSec": end,
                "text": txt,
            })

    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(cues, f, indent=2, ensure_ascii=False)

    print(f"Wrote {len(cues)} cues to {out_path}")

if __name__ == "__main__":
    main()
