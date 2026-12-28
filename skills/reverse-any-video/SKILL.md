---
name: reverse-any-video
description: Rebuild any video file as an editable Xuemint project — motion graphics, talking heads, live action or AI-generated footage — checked against the original frame by frame with `xuemint compare`. Use to reverse, recreate, remake, replicate or copy a video.
---

# Reverse a video

The result is a Xuemint project directory whose render matches the original frame for frame and stays editable: titles, shapes, captions, grades and effects are layers, not baked pixels. Work with `xuemint`, ffmpeg/ffprobe and your own eyes. Reverse videos the person has the right to use.

## The original decides the frame

1. **Probe the original** with `ffprobe -v error -select_streams v:0 -show_entries stream=width,height,r_frame_rate,duration -of json <video>`. Create the project at that exact size and rate: `xuemint new <dir> --size <w>x<h> --fps <rate>`. Keep NTSC rates as fractions (`30000/1001` → `--fps 29.97` is close; prefer the exact rational when the project supports it).
2. **Measure the cuts:** `xuemint compare <dir> --file <video> --cuts --json` lists every hard cut with its time. Every shot starts at its listed time; write times as frame ÷ fps rounded down (frame 83 at 30 fps is `2.766666`).
3. **The sound is the original's:** import the video with `xuemint add <dir> --asset <video>` and keep its audio on the timeline (or `xuemint audio <dir> -o mix.wav` to check the mix); mute or trim clips as needed.
4. **Read consecutive frames wherever something changes:** `xuemint still <dir> --at <t> -o frame.png` renders a frame from the project; `ffmpeg -ss <t> -i <video> -frames:v 1 frame.png` reads the original. Look at each cut, entrance, exit and transition a few frames either side — sheets a second apart miss 1–3-frame timing, which way things enter and leave, and one-frame flashes.

## Every layer

- **A component** (text, captions, stickers, cards, UI, charts) is rebuilt as a Xuemint layer: `xuemint text`, `xuemint shape`, `xuemint particles`, or a registry block (`xuemint registry install <dir> lower-third --at <t> --text "<words>"`).
- **A sub-asset** placed inside the frame (a photo, a clip, an album cover, a logo) is cut from the original on its own box with ffmpeg and imported with `xuemint add <dir> --asset <file> --at <t> --duration <s>`.
- **A person on screen** stays as footage: import the clip and cut it to the shot; do not draw a person by hand.
- **An animated or painted film:** rebuild vector art with `xuemint shape` or `xuemint interop <dir> svg --file art.svg` / `lottie --file anim.json`.
- **Never play the original's whole frame** as the finished film; the project must be editable.

## Match what decides whether drawn things match

- **Text** sized from its ink: measure the cap height in the original frame and set `fontSize` so the rendered still matches (`xuemint still` then compare).
- **Colours** sampled from the original frame: set text `color`, shape `fill`, and clip `--grade` / `--look` to match.
- **Timing** from the cut list and frame-by-frame reads: place each layer at its exact start and duration; use `--animation` and `--exit` for entrances and exits.
- **Motion** from the original: camera moves via `xuemint set <dir> clip <id> --motion <fx-id> --motion-strength <n>` or keyframes; speed changes via `xuemint set <dir> clip <id> --keyframes '{"speed":[...]}'`.
- **Look** from the original: `xuemint registry list --q "film grain"` / `--q "vignette"` / `--q "teal orange"` and install the matching grade or adjustment overlay.

## Check once, at the end

1. While building, check a few moments without rendering: `xuemint still <dir> --at <t> -o check.png` and compare with the original frame.
2. When every shot has content: `xuemint render <dir> -o out.mp4 --format h264` and `xuemint compare <dir> --file out.mp4 --reference <original> --json`. The comparison reports per-frame difference, the duration, and the worst moments.
3. Fix what it names that you can see: a missing cut or element, a wrong time, size, weight or colour. Render and compare once more, then stop.
4. Write a short `REVERSE.md` in the project directory: what is rebuilt, what is approximate (a substituted font), and the last comparison's numbers.

Work alone: one agent holding the whole film beats subagents that each re-watch it.
