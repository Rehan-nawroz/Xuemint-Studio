---
name: xuemint-registry
description: About 490 ready-made blocks, presets and components installed into a Xuemint project as editable layers — title looks, text effects, VFX, transitions, camera moves, colour grades, caption styles, whole-film templates, speed ramps and multi-layer blocks (lower thirds, title cards, end cards, chapter cards, quote cards, stat cards, countdowns, progress bars, social bugs, watermarks, letterbox bars, colour wash, film grain, vignette). Use it before hand-building any named visual.
---

# Xuemint registry

Starting from a registry entry is faster and usually better than building the effect by hand, and an installed entry is ordinary editable source in the project: restyle it, trim it, move it or delete it.

## Find and install

```bash
xuemint registry list --q "<what the beat should do, in English>" --json
xuemint registry install <dir> <id> [--at 0] [--duration 3] [--text "<words>"] [--clip <id>] [--json]
```

Through MCP the same calls are `registry_list` and `registry_install`.

- **Search is local and offline.** Words match ids, names, descriptions, tags and categories; every word must match somewhere. Narrow with `--kind block|component`, `--tag <tag>` or `--category <category>`.
- **Install prints the created ids.** `--json` returns `{ ok, id, kind, ops, trackId?, clipId?, start?, revision }`; the created layers are ordinary clips you can edit with `xuemint set`, `xuemint text`, `xuemint mv`, `xuemint trim` and `xuemint rm`.
- **`--at` and `--duration`** place composite blocks on the timeline (default `0` and `3` seconds). `--text` sets the words of a text-bearing block. `--clip` aims a clip-scoped preset (VFX, transition, camera move, grade, speed ramp) at one clip instead of every picture clip.

## What's in it

| Kind | What it holds | Examples |
| --- | --- | --- |
| `block` | Self-contained scenes and title layers | `lower-third`, `title-card`, `end-card`, `chapter-card`, `quote-card`, `stat-card`, `countdown`, `progress-bar`, `subscribe-bug`, `social-handle`, `watermark`, `letterbox-bars`, `template-*`, `text-*` |
| `component` | Effects merged into existing clips or tracks | `vfx-*` (glitch, light, blur, stylize, distort, film), `trans-*` (fades, slides, wipes, zoom, energy, matte), `fx-*` (camera moves), `filter-*` (grades), `caption-*` (caption styles), `ramp-*` (speed ramps), `color-wash`, `film-grain-overlay`, `vignette-overlay` |

Categories include `titles`, `kinetic`, `cinematic`, `neon`, `retro`, `social`, `minimal`, `subtitles`, `lower`, `outro`, `glow`, `outline`, `shadow`, `extrude`, `chroma`, `texture`, `mask`, `blend`, `motion`, `glitch`, `light`, `blur`, `stylize`, `distort`, `film`, `fades`, `slides`, `wipes`, `zoom`, `energy`, `matte`, `pan`, `whip`, `shake`, `beat`, `tilt`, `drift`, `mood`, `mono`, `vivid`, `basic`, `boxed`, `bold`, `promo`, `music`, `ramp`, `overlay`, `title-card`, `frame`, `grade`.

## Wiring

- **Composite blocks** create their own layers: a video track for shape backdrops and bars, a caption track for text. Multi-text blocks (end card, chapter card, quote card, stat card) put both lines on one caption track at the same start.
- **Adjustment overlays** (`color-wash`, `film-grain-overlay`, `vignette-overlay`) add an adjustment layer above the video stack so they grade everything beneath them; shorten or trim the layer to scope the look.
- **Preset entries** expand through the same catalogues the inspector uses: `text-*` dresses a title at `--at` with `--text`; `vfx-*`, `trans-*`, `fx-*`, `filter-*` and `ramp-*` land on `--clip` or every picture clip; `caption-*` styles the caption track; `template-*` dresses the whole film.
- **Beat-synced placement:** get beat times with `xuemint beats <dir> --asset <id> --json` and pass the beat time to `--at`.
- **Keep installed ids** when you restyle a block so two blocks cannot collide; edit words with `xuemint text` or `set clip` and colours with `set clip --grade` / `set clip --effects`.
