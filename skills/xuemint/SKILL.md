---
name: xuemint
description: Read first to make, edit, animate or render a film with Xuemint — a project-directory video editor driven by the `xuemint` CLI or the Xuemint MCP tools. Covers the project contract, the work loop, the creative registry and how to verify a render against a reference.
---

# Xuemint

Xuemint edits a film as a **project directory**: `project.json` holds the timeline (tracks, clips, text, shapes, grades, keyframes, audio), `assets/` holds the media, and every change is an operation recorded in the project history so `xuemint undo` always works. The same operations drive the CLI, the MCP server and the desktop app.

Run commands as `xuemint <command> [options]` from the project's parent directory, or through the MCP tools (`project_read`, `project_apply`, `clip_add`, `registry_install`, `project_render`, …). Every command accepts `--json` for machine-readable output.

## Contract

1. **Never hand-edit `project.json`.** Every change goes through a command or `xuemint apply <dir> --ops <file.json>` so the revision, history and validation stay consistent.
2. **One project directory per film.** `xuemint new <dir> [--size 1920x1080] [--fps 30]` creates it; `xuemint status <dir> --json` shows tracks, clips, duration and revision.
3. **Assets live under `assets/`.** Import with `xuemint add <dir> --asset <file>` (or `asset_import`); the probe fills duration and dimensions.
4. **Search the registry before hand-building.** `xuemint registry list --q "<what the beat should do>" --json` finds ready-made title looks, VFX, transitions, camera moves, grades, caption styles, templates, speed ramps and multi-layer blocks; install one with `xuemint registry install <dir> <id>`.
5. **Check exit codes and `--json` envelopes.** `0` is success, `1` is an operation error (`{ "ok": false, "code": "...", "message": "..." }`), `2` is a usage error.
6. **Look before you reply.** Render a still with `xuemint still <dir> --at <s> -o <out.png>` or a clip with `xuemint render <dir> -o <out.mp4>`, and compare against a reference with `xuemint compare <dir> --file <out.mp4> --reference <ref.mp4> --json`.

## Work loop

- **New film:** `xuemint new <dir> --name "<title>" --size 1920x1080 --fps 30`; import media with `xuemint add`; place titles with `xuemint text` or `xuemint registry install <dir> <text-preset-id> --at <s> --text "<words>"`.
- **Existing project:** `xuemint status <dir> --json` and `xuemint ops --json` (the full operation catalogue) before editing; `xuemint undo <dir>` reverts the last batch.
- **Dress the film:** `xuemint registry list --kind block` for title cards, lower thirds, end cards, quote cards, stat cards, social bugs and overlays; `--kind component` for VFX, transitions, camera moves, grades, caption styles and speed ramps.
- **Audio:** `xuemint beats <dir> --asset <id> --store` detects tempo and beats; `xuemint audio <dir> -o mix.wav` exports the mix; `xuemint render` masters loudness with `--loudness -14 --true-peak -1.5`.
- **Captions:** `xuemint captions <dir> import --file captions.srt` or `xuemint captions <dir> transcribe --file <audio|video>` fills the caption track; `xuemint recut <dir> --clip <id>` removes long pauses; `xuemint subs <dir> --format srt -o captions.srt` exports the caption track.
- **Interchange:** `xuemint interop <dir> lottie --file anim.json`, `xuemint interop <dir> svg --file art.svg`, and `xuemint interop <dir> fcpxml|otio|edl --out <file>`.
- **Batch and distributed render:** `xuemint batch <dir> --rows rows.json --out "renders/{index}-{name}.mp4"` renders one output per row with row variables applied; `xuemint distribute <dir> -o out.mp4 --queue ./queue --chunks 4` splits the film into chunks for `xuemint worker --queue ./queue` machines and joins the results.
- **Render:** `xuemint render <dir> -o out.mp4 [--format h264|h265|av1|prores|prores4444|dnxhr|webm|gif|png|exr|tiff|targa|jpeg] [--preset 1080p|720p|vertical-1080|square-1080|portrait-1440|landscape-4k|portrait-4k|square-4k] [--range a:b] [--alpha] [--hwaccel] [--fields progressive|upper|lower] [--post-render <cmd>] [--log <file.jsonl>]`.

## What to read

| The request | Read |
| --- | --- |
| Exact CLI commands, flags and exit codes | `/xuemint-cli` |
| Find and install a ready-made block or effect | `/xuemint-registry` |
| Add captions, transcribe speech or remove pauses | `/captions-and-recuts` |
| Shape the sound: presets, carve, leveller, sections | `/audio-fx` |
| Rebuild an existing video as an editable project | `/reverse-any-video` |
| Make a new episode in a proven video style | `/style-sampling` |
| Expressions and After Effects-style scripts | `xuemint expr <dir> --expr "<js>"`, `xuemint script <dir> --file script.js` |
| Plugins and custom VFX | `xuemint plugin list`, `xuemint vfx <dir> list` |

## Keep it editable

- Prefer text, shape, particle and adjustment layers over baked-in footage: they stay editable in the inspector and re-render crisply.
- One idea per track; name tracks (`xuemint set <dir> track <id> --name "Titles"`) and group related clips (`xuemint group <dir> add --name "Lower thirds" --clips a,b`).
- Use `xuemint registry install` for named looks instead of stacking ad-hoc effects; the installed layers are ordinary clips you can restyle with `xuemint set` and `xuemint text`.
- Keep the project's revision moving forward: read `status --json`, apply one batch, re-read before the next batch when working through MCP.
