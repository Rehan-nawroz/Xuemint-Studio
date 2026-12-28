---
name: captions-and-recuts
description: Add captions to a talking-head, interview or podcast clip and tighten the cut by removing long pauses — import SRT/VTT/JSON captions, transcribe speech locally with `xuemint captions`, style the caption track, and recut with `xuemint recut`. Use for "add captions", "auto-captions", "remove pauses", "cut the silences", "transcribe".
---

# Captions and recuts

Xuemint captions are ordinary text clips on a caption track, so they stay editable in the inspector and export as SRT/VTT. Recuts remove long pauses from a media clip by joining the kept stretches end to end.

## Order of work

**Cut first, then caption.** Captions are timed to the clip as it is; if you remove pauses after captioning, the captions drift off the words.

1. **Tighten the cut:** `xuemint recut <dir> --clip <clipId> --min-pause 0.6 --padding 0.08 --dry-run --json` shows the kept ranges and how many seconds would go; drop `--dry-run` to apply. `--noise -35` sets the silence threshold in dB, `--no-ripple` keeps later clips where they are. The clip is replaced by its kept pieces joined end to end (`clip.recut`), and clips starting at or after the original end shift earlier by the removed time.
2. **Transcribe or import captions:**
   - `xuemint captions <dir> transcribe --file <audio|video> --language en --out captions.srt --json` runs local speech-to-text and places the cues on the caption track. Engines: ffmpeg's `whisper` filter with a whisper.cpp model (`--model <ggml.bin>` or `XUEMINT_WHISPER_MODEL`), `whisper-cli`, `whisper`, or any external program (`--command <prog> --command-args "<args>"` with `{input}`, `{output}`, `{language}`, `{model}` placeholders). `--engine auto` picks the first available.
   - `xuemint captions <dir> import --file captions.srt --json` reads SRT, WebVTT or transcript JSON (whisper segments, transcription timestamps, word timings or a cue list).
3. **Style the track:** pass `--style caption-clean` (or any `caption-*` registry id) on import, or install one later with `xuemint registry install <dir> caption-bold`. Caption presets set font, outline, box, reveal and position on the track.
4. **Fix words and timing:** edit a cue with `xuemint text <dir> --clip <clipId> --text "<corrected words>"`, move it with `xuemint mv <dir> --clip <clipId> --to <s>`, or trim it with `xuemint trim <dir> --clip <clipId> --duration <s>`. `--replace` on a re-import clears the track's old captions first; `--max-chars` and `--max-duration` split long cues.
5. **Export sidecars:** `xuemint subs <dir> --format srt -o captions.srt` or `--format vtt`.

## Review what matters

- Names, product terms and numbers are correct; fix them in the text clips.
- Captions follow the spoken words and clear before the video ends.
- Captions stay inside the title-safe area and avoid faces and on-screen text.
- The video works with sound and muted.
- After a recut, check the remaining pieces line up: `xuemint status <dir> --json` and a still at each seam (`xuemint still <dir> --at <s> -o seam.png`).

## Common mistakes

- **Captioning before cutting** — recut first, then transcribe or import.
- **Leaving long cues** — pass `--max-chars 42 --max-duration 4` so each cue reads as one line.
- **Recutting a clip with no sound** — `recut` needs a media clip with an audio stream; silent clips report nothing to remove.
