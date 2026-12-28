---
name: xuemint-cli
description: The `xuemint` command-line reference — every verb, the flags that matter, JSON envelopes, exit codes, author attribution and the batch `apply` workflow. Use alongside `/xuemint` when driving Xuemint from a shell or a script.
---

# Xuemint CLI

`xuemint <command> [options]` edits a project directory in place. Run `xuemint help` for the one-line usage of every verb and `xuemint ops --json` for the full operation catalogue (each operation carries its name, description and JSON schema).

## Conventions

- **Project directory:** the first positional argument for project verbs (`xuemint status ./film`). `library list` and `registry list` need no project.
- **JSON output:** pass `--json` to get one JSON object on stdout. Success envelopes are `{ "ok": true, ... }`; failures are `{ "ok": false, "code": "<ERROR_CODE>", "message": "...", "details": {...} }`.
- **Exit codes:** `0` success, `1` operation or I/O error, `2` usage error (unknown verb, missing flag, bad flag value).
- **Author:** set `XUEMINT_AUTHOR=user:ana` or `XUEMINT_AUTHOR=agent:claude` so history records who made each change (default `user:cli`).
- **Batches:** `xuemint apply <dir> --ops ops.json [--base-revision <n>]` applies an array of `{ "op": "...", "args": {...} }` in one revision bump. `--base-revision` refuses a stale batch with `STALE_REVISION`.
- **Undo:** `xuemint undo <dir>` reverts the last batch.

## Project and timeline

| Task | Command |
| --- | --- |
| Create | `xuemint new <dir> [--name <name>] [--size 1920x1080] [--fps 30] [--transparent] [--proxies] [--color-working ...] [--color-output ...] [--float]` |
| Inspect | `xuemint status <dir> [--json]` |
| Import media | `xuemint add <dir> --asset <file> [--track <id>] [--at 0] [--duration <s>]` |
| Import a composition | `xuemint add <dir> --comp <id> [--track <id>] [--at 0] [--in 0] [--duration <s>]` |
| Tracks | `xuemint track <dir> add <video\|audio\|caption> [--name <name>] [--comp <id>]` · `xuemint track <dir> rm <id> [--force]` |
| Move / trim / split / remove | `xuemint mv <dir> --clip <id> [--to <s>] [--track <id>]` · `xuemint trim <dir> --clip <id> [--start <s>] [--duration <s>]` · `xuemint split <dir> --clip <id> --at <s>` · `xuemint rm <dir> --clip <id>` |
| Duplicate | `xuemint dup <dir> <clipId> [--at <s>]` |
| Clear | `xuemint clear <dir> [--keep-tracks]` |
| Compositions | `xuemint comp <dir> add <name>` · `list` · `rename <id> <name>` · `rm <id> [--force]` |
| Groups | `xuemint group <dir> add [--name <name>] [--clips a,b]` · `update` · `assign` · `rm` |
| Links and generators | `xuemint link <dir> add --target clip:<clipId>:<property> --source '<json>'` · `list` · `update` · `rm` |
| Data | `xuemint data <dir> set <key> '[0.2, 0.8]'` · `list` · `rm <key>` |

## Layers

| Task | Command |
| --- | --- |
| Text | `xuemint text <dir> --text "<words>" [--at 0] [--duration 2] [--animation rise] [--fill gradient] [--reveal words] [--glow 0.5] [--extrude 0.2] ...` |
| Shape | `xuemint shape <dir> add [--kind rect\|ellipse\|polygon\|path] [--at 0] [--duration 3]` · `set <clipId> --shape '<json>'` · `show <clipId>` |
| Particles | `xuemint particles <dir> add [--preset dust\|sparks\|snow\|confetti\|smoke\|trail\|crowd] [--at 0] [--duration 4]` · `set` · `show` |
| Adjustment layer | `xuemint adjust <dir> [--track <id>] [--at 0] [--duration 2] [--above-text]` |
| Null object | `xuemint null <dir> [--track <id>] [--at 0] [--duration 2] [--x 0.5] [--y 0.5]` |
| 3D model | `xuemint model <dir> set <clipId> [--yaw 0] [--pitch 0] [--roll 0] [--size 0.8]` · `show` · `key add/rm` |
| Camera and lights | `xuemint camera <dir> [--x 0.5] [--y 0.5] [--z 1] [--fov 53.13] [--keys '<json>'] [--projection perspective\|orthographic]` · `show` · `light add/update/rm` · `view --view front\|top\|left\|right\|custom` |
| Clip properties | `xuemint set <dir> clip <id> [--x 0.5] [--y 0.5] [--scale 1] [--rotation 0] [--opacity 1] [--speed 1] [--volume 1] [--effects '<json>'] [--transition '<json>'] [--keyframes '<json>'] [--grade '<json>'] [--masks '<json>'] [--matte <clipId>] [--eq '<json>'] [--reverb '<json>'] [--compressor '<json>'] [--parent <clipId>] [--adjustment] [--null] ...` |
| Track properties | `xuemint set <dir> track <id> [--name <name>] [--index 0] [--locked] [--hidden] [--muted]` |
| Fonts and LUTs | `xuemint font <dir> add <file.ttf>` · `list` · `rm` · `xuemint lut <dir> add <file.cube>` · `list` · `rm` |

## Creative registry and presets

- `xuemint registry list [--q words] [--kind block|component] [--tag tag] [--category category] [--json]`
- `xuemint registry install <dir> <id> [--at 0] [--duration 3] [--text "<words>"] [--clip <id>] [--json]`
- `xuemint template <dir> list | add <comp> --name <name> --properties <json> | update | rm | set <clipId> --values <json>`
- `xuemint vfx <dir> list [--root <workspace>]` lists plugin VFX contributions.

## Analysis, scripting and interchange

- `xuemint beats <dir> (--file <audio> | --asset <id>) [--start <s>] [--end <s>] [--store] [--json]` — tempo, beats and onsets.
- `xuemint expr <dir> --expr "<javascript>" [--time <s>] [--value <n|a,b>] [--clip <id>] [--property <name>] [--json]` — evaluate an expression.
- `xuemint script <dir> (--file <script.js> | --code "<javascript>") [--dry-run] [--json]` — run an After Effects-style script (`app.project`, layers, `property(name).value/setValue`).
- `xuemint interop <dir> lottie --file <x.json>` · `svg --file <x.svg>` · `fcpxml|otio|edl [--out <file>]`.
- `xuemint tracking <dir> add <clipId> ...` · `stabilize <dir> apply <clipId>` · `subject <dir> apply <clipId> [--refine] [--helper <cmd>]` · `warp <dir> apply <clipId> ...`.
- `xuemint library list [--q words] [--kind image|video|audio] [--tag whoosh] [--category drums] [--bpm 120] [--json]` · `library import <dir> <id>`.
- `xuemint proxy <dir> build|show|clear` · `xuemint cache <dir> show|clear`.

## Output

| Task | Command |
| --- | --- |
| Still frame | `xuemint still <dir> --at <s> -o <out.png> [--width <px>] [--no-cache]` |
| Render | `xuemint render <dir> -o <out> [--format h264\|h265\|av1\|prores\|prores4444\|dnxhr\|webm\|gif\|png\|exr\|tiff\|targa\|jpeg] [--preset ...] [--range a:b] [--alpha] [--loudness -14] [--true-peak -1.5] [--workers 1..8] [--hwaccel] [--fields progressive\|upper\|lower] [--post-render <cmd>] [--post-render-args "<args>"] [--log <file.jsonl>]` |
| Captions | `xuemint subs <dir> [--format srt\|vtt] [-o <out>]` |
| Audio mix | `xuemint audio <dir> -o <out.wav\|out.aiff> [--format wav\|aiff] [--sample-rate 44100\|48000\|96000]` |
| Compare with a reference | `xuemint compare <dir> --file <out.mp4> [--reference <ref.mp4>] [--cuts] [--match-source <src.mp4> --at <s>] [--fps 10] [--start <s>] [--end <s>] [--json]` |
| Import and reframe | `xuemint import <dir> <file> [--trim-start 0] [--trim-end 2.5] [--aspect 9:16] [--focus-x 0.5] [--focus-y 0.5]` |

## Batch, distributed render and workers

| Task | Command |
| --- | --- |
| Batch / personalisation render | `xuemint batch <dir> --rows <rows.json> --out "renders/{index}-{name}.mp4" [--format h264] [--preset ...] [--workers 1..8] [--concurrency 1..4] [--fail-fast] [--resume] [--manifest <file>] [--json]` |
| Distributed render (coordinator) | `xuemint distribute <dir> -o <out.mp4> --queue <dir> [--chunks 4] [--format h264] [--preset ...] [--workers 1..8] [--local] [--timeout 600] [--json]` |
| Render worker | `xuemint worker --queue <dir> [--max-jobs 1] [--poll 250] [--json]` |

Rows are a JSON array of objects (or `{ "rows": [...] }`). Row keys matching template property ids set those values on template clips; `{{key}}` tokens in text clips are replaced with the row value. `docs/deploy.md` covers the container image and the shared-queue protocol.

## Plugins

`xuemint plugin list` · `plugin install <folder> [--enable] [--grant project.read,...]` · `plugin remove <id>` · `plugin enable <id>` · `plugin disable <id>` · `plugin run <id> <action> [--input '{}'] [--project <dir>] [--confirm]`.
