---
name: style-sampling
description: Make a new episode in a proven video style — its structure, pacing, look, graphics and sound — on the person's topic, using Xuemint. Use for "an episode of", "in the style of", "sample this style". One video to copy frame by frame is `/reverse-any-video`.
---

# A new episode from a style

A good episode is one the series' own viewers would take for the next upload: its structure, pacing, look, graphics and sound, on a new topic, in the person's voice. Never use a creator's face, voice, footage, logo or show name.

## Sample the style first

1. **Run the style sampler:** `xuemint style-sample <dir> --file <reference> --write --json` measures pacing (shot count, average/shortest/longest shot, cuts per minute, cut times), look statistics (luma, contrast, saturation, black-and-white share, warmth), the dominant palette, audio tempo and how many cuts land on beats, suggests registry entries, and writes `STYLE.md`.
2. **Read the frames:** extract stills with `ffmpeg -ss <t> -i <reference> -frames:v 1 frame.png` at each shot's midpoint and look at them. Note the typeface weight/case (bold uppercase, serif quotes, boxed captions) and the layout of each graphic.
3. **Graphics inventory:** list every recurring graphic — lower thirds, title cards, chapter cards, stat cards, progress bars, captions, transitions, grain/vignette. Map each to a registry entry: `xuemint registry list --q "<graphic>" --json`.
4. **Finish the style sheet** in `STYLE.md`: add font families and sizes, the graphic list with timings and the audio plan. No creator names, faces, logos or show names in the sheet or the episode.

## Build the episode

1. `xuemint new <dir> --name "<episode>" --size <w>x<h> --fps <rate>` matching the reference's canvas.
2. Import the person's footage and voice with `xuemint add <dir> --asset <file>`; place each shot at the sampled cut times.
3. Install the mapped blocks and presets: `xuemint registry install <dir> <id> --at <t> --duration <s> --text "<words>"`; restyle colours and fonts with `xuemint text` / `xuemint set`.
4. Grade the footage to the sampled palette: `xuemint registry install <dir> filter-<name>` or `xuemint set <dir> clip <id> --grade '<json>'`.
5. Add captions with `xuemint text` on a caption track or style the caption track with a `caption-*` registry entry; export with `xuemint subs <dir> --format srt -o captions.srt`.
6. Add music and sound: `xuemint beats <dir> --asset <music> --store` to mark beats, then place hits on the cuts.

## Check and deliver

- Render stills at each shot's midpoint (`xuemint still <dir> --at <t> -o check.png`) and compare against the sampled frames.
- Run the lint gate before rendering: `xuemint lint <dir> --ready --json` (no blocking errors) and `xuemint lint <dir> --strict` (no warnings) — it checks dangling references, missing files, text overflow, contrast, shape bounds, track/asset kind mismatch, unbundled fonts, caption overlaps and motion sanity.
- Render the episode: `xuemint render <dir> -o episode.mp4 --format h264 --loudness -14 --true-peak -1.5`.
- Compare pacing: `xuemint compare <dir> --file episode.mp4 --cuts --json` and check the shot rhythm matches the style sheet.
- Report what was sampled, what was substituted (fonts, footage) and the final render's numbers.
