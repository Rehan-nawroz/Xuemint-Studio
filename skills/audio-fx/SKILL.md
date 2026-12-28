---
name: audio-fx
description: Shape a film's sound with Xuemint — audio FX chain presets and profiles (voice, music, repair, character, utility), voiceover carve (ducking the music under the voice), the leveller (adaptive volume keyframes), section detection, beat analysis and loudness mastering. Use for "clean up the voice", "make the music sit under the voice", "even out the levels", "find the sections", "master the audio".
---

# Audio FX

Xuemint's sound controls live on clips (`eq`, `compressor`, `reverb`, `duck`, `volume`, `pitch`, `fadeIn`, `fadeOut`, `keyframes.volume`) and render through the same FFmpeg graph as the picture. The audio FX presets and profiles expand into those controls, so everything stays editable.

## Find and apply a preset

```bash
xuemint audio-fx list --json
xuemint audio-fx apply <dir> voice-clean [--clip <clipId>] [--profile voice|music|sfx] [--json]
```

- **Presets** cover voice (`voice-clean`, `voice-broadcast`, `voice-warm`), character (`voice-phone`, `voice-radio`, `music-lofi`), repair (`rumble-cut`, `boom-tame`, `harsh-tame`), music (`music-bed`, `music-cinematic`) and utility (`sfx-punch`, `loud`, `quiet`).
- **Profiles** (`voice`, `music`, `sfx`) supply defaults under the preset: the preset's own bands and compressor win, the profile fills the rest.
- Without `--clip` the preset lands on every clip of the audio tracks (or every media clip when there are no audio tracks).

## Voiceover carve

```bash
xuemint carve <dir> --voice <voiceTrackId> [--music <musicTrackId>] [--amount 12] [--attack 15] [--release 250] [--threshold -30] [--json]
```

Ducks the music track (or every other sound track) under the voice track with sidechain ducking: the bed dips by `--amount` dB whenever the voice crosses `--threshold`. Pair it with `music-bed` for a finished mix.

## Even out levels (leveller)

```bash
xuemint leveller <dir> --clip <clipId> [--strength 0.5] [--dry-run] [--json]
```

Measures windowed RMS over the clip's source audio, lifts quiet passages toward the 80th percentile of the speaking windows and holds loud ones down (attack/release smoothed, 12 dB cap), and writes the result as volume keyframes on the clip. `--strength` 0 leaves it alone, 1 is as even as it gets. An already even track reports "Already even: nothing to do" and writes nothing. This is plain windowed RMS, not LUFS normalisation — use `xuemint render --loudness -14 --true-peak -1.5` for platform loudness.

## Sections, beats and loudness

- `xuemint sections <dir> --file <audio|video> [--min-length 4] [--no-snap] --json` detects musical sections (band and chroma features, self-similarity, Foote novelty, boundaries snapped to beats); sections that sound alike share a letter.
- `xuemint audio-analyze <dir> --file <audio|video> --json` reports tempo, beats, onsets, sections and loudness (peak, RMS, crest).
- `xuemint beats <dir> --asset <id> --store --json` stores beat markers for snapping cuts and titles (`--at` on registry installs, `snap: "beat"` on clips).
- `xuemint render <dir> -o out.mp4 --loudness -14 --true-peak -1.5 --master-gain 4` masters the mix on export; `xuemint audio <dir> -o mix.wav` exports the mix alone.

## Work loop

1. `xuemint status <dir> --json` to see tracks and clips; `xuemint audio-analyze` on the music to find sections and tempo.
2. Apply presets: voice track with `voice-clean`, music with `music-bed`, effects with `sfx-punch`.
3. `xuemint carve` the music under the voice; `xuemint leveller` any clip whose levels wander.
4. Check with `xuemint render <dir> -o out.mp4 --range a:b` and listen; adjust `--amount`, `--strength` or the preset.
