---
name: audio-fx
description: Shape a film's sound with Xuemint — audio FX chain presets, profiles and jobs (voice, music, repair, character, space, utility), parametric EQ bands, voiceover carve (sidechain ducking or measured band dips), the leveller (adaptive volume keyframes), rhythm/downbeat/tempo analysis, section detection, beat analysis and loudness normalisation. Use for "clean up the voice", "make the music sit under the voice", "even out the levels", "find the sections", "normalise the loudness", "master the audio".
---

# Audio FX

Xuemint's sound controls live on clips (`eq`, `eqBands`, `compressor`, `reverb`, `duck`, `volume`, `pitch`, `fadeIn`, `fadeOut`, `keyframes.volume`) and render through the same FFmpeg graph as the picture. The audio FX presets, profiles and jobs expand into those controls, so everything stays editable.

## Find and apply a preset or job

```bash
xuemint audio-fx list --json
xuemint audio-fx apply <dir> voice-clean [--clip <clipId>] [--profile voice|music|sfx] [--json]
xuemint audio-fx apply <dir> add-clarity --clip <clipId> --json
```

- **Presets** cover voice (`voice-clean`, `voice-broadcast`, `voice-warm`), character (`voice-phone`, `voice-radio`, `music-lofi`, `megaphone`, `lofi-tape`, `pa-system`, `intercom`, `chipmunk`, `giant`, `monster`), repair (`rumble-cut`, `boom-tame`, `harsh-tame`), space (`room-tight`, `room-natural`, `hall`, `slap-echo`, `dub-throw`), music (`music-bed`, `music-cinematic`) and utility (`sfx-punch`, `loud`, `quiet`).
- **Profiles** (`voice`, `music`, `sfx`) supply defaults under the preset: the preset's own bands and compressor win, the profile fills the rest.
- **Jobs** are single peaking bands with the frequency already chosen for a complaint: `tame-boominess` (200 Hz −4 dB), `reduce-mud` (250 Hz −3 dB), `reduce-boxiness` (400 Hz −3 dB), `add-clarity` (3000 Hz +2.5 dB), `soften-harshness` (3200 Hz −3 dB). Applying a job adds (or replaces) its band in the clip's `eqBands`; up to 8 bands per clip.
- `eqBands` are parametric bands `{kind: peaking|lowshelf|highshelf|highpass|lowpass, hz, gain, q}` rendered as `equalizer` / `bass` / `treble` / `highpass` / `lowpass`. `AUDIO_FX_EQ_3` and `AUDIO_FX_EQ_5` are ready-made band tables (bass/middle/treble; bass/warmth/middle/clarity/air).
- Without `--clip` the preset lands on every clip of the audio tracks (or every media clip when there are no audio tracks).

## Voiceover carve

```bash
xuemint carve <dir> --voice <voiceTrackId> [--music <musicTrackId>] [--amount 12] [--attack 15] [--release 250] [--threshold -30] [--json]
xuemint carve <dir> --voice <voiceTrackId> [--music <musicTrackId>] --strength 0.25 [--json]
```

- **Without `--strength`** it ducks the music track (or every other sound track) under the voice track with sidechain ducking: the bed dips by `--amount` dB whenever the voice crosses `--threshold`. Pair it with `music-bed` for a finished mix.
- **With `--strength` (0..1, default 0.25)** it measures the voice and bed audio: `analyseCarveBands` picks up to six bands (third-octave centres 160 Hz–6 kHz, biased toward speech intelligibility at 2 kHz) and writes them as peaking `eqBands` on the bed clip, and the level duck envelope (attack 50 ms, release 2.4 s, capped by `duckDb` and aiming `headroomDb` under the voice) becomes `keyframes.volume`. Strength 0.25 gives 6 dB max cut, 3 bands, Q 1.4, 6 dB duck, 9 dB headroom; 1 gives 18 dB, 6 bands, Q 2.3, 24 dB duck, 18 dB headroom. This is spectral carving: it dips only where the voice sits, so the bed stays intact elsewhere.

## Even out levels (leveller)

```bash
xuemint leveller <dir> --clip <clipId> [--strength 0.5] [--dry-run] [--json]
```

Measures windowed RMS over the clip's source audio, lifts quiet passages toward the 80th percentile of the speaking windows and holds loud ones down (attack/release smoothed, 12 dB cap), and writes the result as volume keyframes on the clip. `--strength` 0 leaves it alone, 1 is as even as it gets. An already even track reports "Already even: nothing to do" and writes nothing.

## Normalise loudness

```bash
xuemint normalize-audio <dir> --clip <clipId> [--lufs -16] [--reference <clipId>] [--tolerance 0.5] [--dry-run] [--json]
```

Measures the clip's played window with FFmpeg `ebur128` (integrated LUFS and true peak) and writes the clip `volume` that reaches `--lufs` (default −16) or matches `--reference`'s played loudness. The gain is fitted under the +12 dB authoring ceiling and a −1.5 dBFS true-peak ceiling; the report names `limitedBy` (`gain-ceiling` or `true-peak`) and the outcome (`matched`, `held`, `change`). A clip already within `--tolerance` LU writes nothing.

## Rhythm, sections, beats and loudness

- `xuemint rhythm <dir> --file <audio|video> [--start 0] [--end] --json` reports beats with a confidence (log-band spectral flux, autocorrelation tempo with a log-normal prior, Ellis dynamic-programming beat placement), downbeats with a meter (3 or 4 beats per bar) from low-end hits and harmonic change, and a tempo value plus a curve over ±4 s windows.
- `xuemint sections <dir> --file <audio|video> [--min-length 4] [--no-snap] --json` detects musical sections (band and chroma features, self-similarity, Foote novelty, boundaries snapped to rhythm beats with a snap report); sections that sound alike share a letter.
- `xuemint audio-analyze <dir> --file <audio|video> --json` reports tempo, beats, onsets, sections and loudness (peak, RMS, crest).
- `xuemint beats <dir> --asset <id> --store --json` stores beat markers for snapping cuts and titles (`--at` on registry installs, `snap: "beat"` on clips).
- `xuemint render <dir> -o out.mp4 --loudness -14 --true-peak -1.5 --master-gain 4` masters the mix on export; `xuemint audio <dir> -o mix.wav` exports the mix alone.

## MCP tools

`audio_fx` (list/apply presets and jobs), `carve` (duck or `strength` band dip), `leveller`, `normalize_audio`, `audio_rhythm`, `audio_sections`, `audio_beats`.

## Work loop

1. `xuemint status <dir> --json` to see tracks and clips; `xuemint audio-analyze` and `xuemint rhythm` on the music to find sections, beats, downbeats and tempo.
2. Apply presets or jobs: voice track with `voice-clean`, music with `music-bed`, effects with `sfx-punch`, then fix specific complaints with jobs.
3. `xuemint carve --strength` the music under the voice (band dips + duck envelope); `xuemint leveller` any clip whose levels wander; `xuemint normalize-audio` clips that sit too loud or too quiet against the rest of the mix.
4. Check with `xuemint render <dir> -o out.mp4 --range a:b` and listen; adjust `--amount`, `--strength` or the preset.
