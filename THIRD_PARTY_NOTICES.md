# Third-party notices

Xuemint Studio includes code adapted from open-source projects. This file lists every
borrowed component, its source repository, the license it is used under, and the changes
made when adapting it. The full license texts follow the component list.

Only code under the Apache License 2.0 or the MIT License is used. Brand assets, trademarks
and third-party bundled material under other licenses are not taken.

## HyperFrames

- Repository: https://github.com/heygen-com/hyperframes (commit `24d6e14a12860d9c538c83027d4905c6eaa68d77`)
- Copyright: Copyright 2026 HeyGen, Inc.
- License: Apache License, Version 2.0 (see below)
- Changes: ported from TypeScript to Xuemint Studio's packages, adapted to Xuemint's project
  schema and renderer, and covered by Xuemint's own tests. Each borrowed file is listed in the
  table below with the Xuemint file it lives in.

| HyperFrames file | Xuemint file | What was taken |
|---|---|---|
| `docs/guides/performance.mdx` | `docs/gpu.md` | Performance guidance on hardware encode/decode and what remains CPU-bound, adapted to Xuemint's FFmpeg renderer. |
| `docs/guides/rendering.mdx`, `docs/guides/4k-rendering.mdx` | `packages/render/src/presets.ts`, `packages/schema/src/export-format.ts` | The 4K delivery presets (`landscape-4k`, `portrait-4k`, `square-4k`) and the delivery format coverage (GIF, image sequences, AV1), reimplemented on Xuemint's preset and export format tables. |
| `skills/{hyperframes,hyperframes-cli,hyperframes-registry,reverse-any-video,style-sampling}/SKILL.md` | `skills/xuemint/SKILL.md`, `skills/xuemint-cli/SKILL.md`, `skills/xuemint-registry/SKILL.md`, `skills/reverse-any-video/SKILL.md`, `skills/style-sampling/SKILL.md` | The agent skill pack structure (frontmatter name/description, work loop, contract, registry search-before-building, reverse-a-video and style-sampling workflows), rewritten for Xuemint's project directories, CLI verbs, MCP tools and registry; HyperFrames branding, usage notes, billing and HeyGen-specific steps removed. Task 55 rank 2: added the lint gate (`xuemint lint <dir> --ready`, `--strict`) to the check-once workflow in both skills. |
| `plugin.json`, `skills/.claude-plugin/plugin.json`, `gemini-extension.json` | `plugin.json`, `skills/.claude-plugin/plugin.json`, `gemini-extension.json` | The coding-agent plugin manifest layout (agent-plugins.org schema, Claude Code plugin manifest, Gemini extension manifest), rewritten with Xuemint's name, description, version, author and license. |
| `packages/cli/src/commands/batchRender.ts`, `docs/concepts/variables.mdx`, `docs/guides/deploy.mdx`, `docs/deploy/templates-on-lambda.mdx`, `docs/deploy/gcp-cloud-run.mdx` | `packages/schema/src/{batch,variables}.ts`, `packages/render/src/{batch,bundle,distributed}.ts`, `packages/cli/src/commands/{render,batch}.ts`, `packages/mcp/src/tools.ts`, `packages/aws-lambda/src/{handler,sdk}.ts`, `packages/gcp-cloud-run/src/{server,sdk}.ts`, `docs/deploy.md` | The batch render design (rows file, `{index}`/`{key}` output templates, collision checks, per-row manifest with resume and fail-fast, variable validation against template properties), reimplemented in TypeScript with Xuemint's template values and `{{key}}` text placeholders, plus a shared-queue distributed render protocol. Task 55 rank 10 adds HyperFrames' declared-variable model: seven variable kinds (string, number, color, boolean, enum, font, image), labels, descriptions, roles, portrays metadata, defaults, enum options, number bounds, strict validation rejecting undeclared keys, a 256 KiB JSON-safe variables payload cap, JSONL batch rows with outputKey/variables/executionName, CLI `render --variables`/`--variables-file`/`--strict-variables` and `batch --batch`, MCP `project_render`/`batch_render` variables, and cloud handler/SDK variables plus bounded-concurrency JSONL batch renders on Lambda and Cloud Run. Not adopted: HTML data-var bindings, the browser variable editor, Step Functions and container deployment recipes. |
| `packages/core/src/audioSections.ts`, `packages/core/src/audioLeveller.ts`, `packages/core/src/audioFxPresets.ts`, `packages/core/src/audioFxProfiles.ts`, `docs/guides/voice-and-audio.mdx`, `docs/guides/music-to-video.mdx` | `packages/render/src/audio-analysis.ts`, `packages/schema/src/audio-fx.ts`, `packages/core/src/audio-fx.ts`, `skills/audio-fx/SKILL.md` | The section-detection design (band and chroma block features, self-similarity, Foote checkerboard novelty, beat snapping, section labels), the adaptive leveller (windowed RMS, 80th-percentile target, attack/release smoothing, move-only points, 12 dB caps), and the audio FX preset/profile idea (voice, music, repair, character, space, utility presets layered over profiles), reimplemented in TypeScript on Xuemint's clip sound controls and FFmpeg renderer. |
| `packages/core/src/audioRhythm.ts`, `packages/core/src/audioSnap.ts`, `packages/core/src/audioSteps.ts`, `packages/core/src/audioResample.ts` | `packages/render/src/rhythm.ts`, `packages/render/src/audio-analysis.ts`, `packages/cli/src/commands/audio-fx.ts`, `packages/mcp/src/tools.ts` | The rhythm analysis ported to TypeScript on FFmpeg-decoded PCM: log-band spectral-flux onset curves, autocorrelation tempo with a log-normal prior, Ellis (2007) dynamic-programming beat placement with local period tracking, downbeat meter/phase from low-end hits and harmonic change, the tempo curve, local beat evidence, the windowed-sinc resampler, and the `snapper` that moves section boundaries onto beats and reports how far they moved. Generators were flattened to synchronous functions; the CLI `rhythm` verb and MCP `audio_rhythm` tool expose it. |
| `packages/core/src/audioCarve.ts` | `packages/render/src/carve.ts`, `packages/schema/src/audio.ts`, `packages/render/src/filtergraph.ts`, `packages/core/src/audio-fx.ts`, `packages/cli/src/commands/audio-fx.ts`, `packages/mcp/src/tools.ts` | The voiceover carve by band dip: strength-to-profile curve, legacy settings normalisation, track-name classification hints, clip overlap and source mixing, Welch power spectrum band selection with the intelligibility bias, per-band dynamic envelopes, the level duck envelope with attack/release smoothing and tail release, and the summary; reimplemented as peaking `eqBands` and volume keyframes on the bed clip (`carve --strength`, MCP `carve` `strength`). The Web Audio FX-chain node model was not ported. |
| `packages/core/src/audioFx.ts`, `packages/core/src/audioFxEq.ts`, `packages/core/src/audioFxJobs.ts`, `packages/core/src/audioFxPresets.ts`, `packages/core/src/audioFxProfiles.ts` | `packages/schema/src/audio.ts`, `packages/schema/src/audio-fx.ts`, `packages/core/src/ops/clip-update.ts`, `packages/core/src/audio-fx.ts`, `packages/render/src/filtergraph.ts`, `packages/cli/src/commands/audio-fx.ts`, `packages/mcp/src/tools.ts` | The audio FX chain catalogue adapted to Xuemint's clip sound controls: parametric EQ bands (`eqBands`: peaking, low/high shelf, highpass/lowpass) rendered as FFmpeg filters, the named peaking jobs (tame-boominess, reduce-mud, reduce-boxiness, add-clarity, soften-harshness), the 3-band and 5-band EQ band tables, and the character/space presets (megaphone, lofi-tape, pa-system, intercom, chipmunk, giant, monster, room-tight, room-natural, hall, slap-echo, dub-throw) mapped onto EQ, compressor, reverb, pitch and volume. Presets that need a gate, saturator, bitcrusher or chorus node were left out rather than faked. |
| `packages/studio-server/src/helpers/loudness.ts`, `packages/core/src/audioGain.ts`, `packages/cli/src/commands/normalize-audio.ts` | `packages/render/src/loudness.ts`, `packages/cli/src/commands/audio-fx.ts`, `packages/mcp/src/tools.ts` | The loudness normalisation design: FFmpeg `ebur128=peak=true:dualmono=true` measurement over the played window (input-side `-ss`/`-t`), the EBU R128 summary parser, absolute LUFS and reference-clip normalisation plans fitted under the +12 dB authoring ceiling and the -1.5 dBFS true-peak ceiling, and the matched/held/change outcome, reimplemented for Xuemint clips (`normalize-audio`, MCP `normalize_audio`). |
| `docs/guides/captions-and-recuts.mdx` | `skills/captions-and-recuts/SKILL.md`, `packages/schema/src/captions.ts`, `packages/core/src/captions.ts`, `packages/core/src/ops/recut.ts`, `packages/render/src/transcribe.ts` | The captions-and-recuts workflow design (transcribe to SRT/VTT, cut before captioning, remove long pauses, review checklist and common mistakes), reimplemented for Xuemint's caption tracks, local transcription engines and the `clip.recut` operation. |
| `packages/cli/src/measure/look.ts`, `packages/cli/src/commands/measure/probe.ts`, `packages/cli/src/measure/cuts.ts` | `packages/render/src/measure.ts` | The look statistics (mean luma and contrast, HSV saturation, black-and-white share, warmth), look comparison tolerances, probe report fields and cut-detection design, reimplemented in TypeScript on Xuemint's FFmpeg helpers together with palette sampling, the reverse rebuild plan and the style sheet. |
| `packages/lint/src/rules/*`, `packages/core/src/compositionReadiness.ts`, `packages/cli/README.md` | `packages/core/src/lint.ts`, `packages/cli/src/commands/lint.ts`, `packages/mcp/src/tools.ts` | The lint/check gate idea (static structure checks plus contrast, layout and motion checks) reimplemented as a static project-document linter with dangling-reference, missing-file, text-overflow, WCAG contrast, shape-bounds, caption-overlap and motion-sanity rules, exposed through the CLI and MCP. Task 55 rank 2 additions: the media-rule idea (tag and file kind disagreeing) as `track-kind-mismatch` (silent picture on an audio track, audio-only asset on a video track), the font-availability idea as `font-unbundled` (info when a text clip names a family not bundled in `project.fonts` and not a common system family), and the composition-readiness idea as `renderReadiness` (blocking errors, warnings and clip/asset/missing-file/unbundled-font counts) exposed through `xuemint lint --ready` and the MCP `project_lint` `ready` flag. |
| `docs/concepts/determinism.mdx`, `docs/concepts/compositions.mdx` | `packages/schema/src/time.ts` | The integer frame-clock determinism rule (`floor(seconds × fps)` with an epsilon so exact frame boundaries stay put), reimplemented as `frameClock`/`frameClockSeconds`. |
| `packages/player/src/hyperframes-player.ts`, `packages/share/src`, `docs/guides/export-and-share.mdx` | `packages/core/src/share.ts`, `packages/ui/src/player/xuemint-player.ts`, `packages/studio/src/routes/share.ts`, `packages/cli/src/commands/share.ts` | The embeddable web component player, share page and publish flow design reimplemented as a lightweight `<xuemint-player>` custom element (poster, captions, scrubber, mute, fullscreen), Studio share links at `/share/<token>`, and CLI `share`/`publish` pages and static publish folders. |

## EffectCraft

- Repository: https://github.com/storytold/effectcraft (commit `b2af70654a77dcfcf7dec2526006582ea5bb81d5`)
- Copyright: Copyright (c) 2026 ArtCraft Team and the EffectCraft contributors
- License: MIT License (see below), at Xuemint's option under the project's MIT OR Apache-2.0 dual license
- Changes: algorithms and designs reimplemented in TypeScript for Xuemint Studio's schema,
  renderer, CLI and MCP surfaces, with Xuemint's own tests.

| EffectCraft file | Xuemint file | What was taken |
|---|---|---|
| `crates/effects/src/catalog.rs`, `docs/effects.md` | `packages/schema/src/effects.ts`, `packages/render/src/vfx.ts` | Effect names, categories and parameter intent for the layer styles (Drop Shadow, Inner/Outer Glow, Bevel, Satin, Stroke), time effects (Echo, Posterize Time, Time Displacement), Keylight and simulation effects (Rainfall, Caustics, Wave World, Shatter), plus the blend mode names pinlight, subtract, divide, grainmerge and grainextract; reimplemented as FFmpeg filter chains in TypeScript. |
| `crates/effects/src/catalog.rs`, `docs/effects.md`, `crates/engine/src/cmd/styles.rs`, `crates/color/src/blend.rs` | `packages/schema/src/vfx-registry.ts`, `packages/cli/src/commands/vfx.ts`, `packages/mcp/src/tools.ts`, `packages/ui/src/inspector/FinishingSection.tsx` | The effect registry metadata carried as data for Xuemint's VFX catalogue: the 308 EffectCraft effects (ids, display names, categories, parameter counts, GPU and 32-bit flags, partial status), the 21 category names, the 9 layer style names, the 38 blend mode names, and the coverage/roadmap idea (covered vs missing effects, prioritised gaps); reimplemented as TypeScript metadata with Xuemint's own 62 VFX specs, CLI `vfx registry`, MCP `vfx_list` and inspector labels. |
| `crates/expr/src`, `crates/script/src`, `docs/scripting-parity.md` | `packages/render/src/expressions.ts`, `packages/render/src/scripting.ts` | The JavaScript expression and scripting object-model semantics (`time`, `value`, `wiggle`, `loopOut`/`loopIn`, `thisComp.layer`, `thisLayer`, `thisProperty`, `linear`/`ease`, vector maths; `app.project`, comps, layers, properties, `setValue`) reimplemented in TypeScript on a `node:vm` sandbox with code generation disabled. |
| `crates/expr/src/{rewrite.rs,prelude.js,noise.rs,runtime.rs}`, `docs/scripting-parity.md` | `packages/render/src/expression-rewrite.ts`, `packages/render/src/expressions.ts`, `packages/cli/src/commands/expr.ts`, `packages/cli/src/run.ts`, `packages/mcp/src/tools.ts` | The expression engine semantics ported to TypeScript: the array-maths source rewriter (binary `+ - * /`, unary `-` and compound assignments become `__add`/`__sub`/`__mul`/`__div`/`__neg` helper calls; strings, templates and regexes stay untouched; `%` and `**` stay native; 32-level nesting limit), last-statement completion value, and the expression prelude behaviour: array-aware operators, vector maths (`add`/`sub`/`mul`/`div`, `clamp`, `dot`, `cross`, `length`, `normalize`, `lookAt`), `linear`/`ease`/`easeIn`/`easeOut`/`bezier` (3- and 5-argument forms, reversed/equal times, arrays, cubic-Bezier easing with Newton/bisection), deterministic SplitMix64 `seedRandom`/`random`/`gaussRandom`/`noise` and octave `wiggle`/`temporalWiggle`/`smooth`, time helpers (`timeToFrames` absolute/duration rounding, `framesToTime`, `timeToTimecode`, `timeToFeetAndFrames`, `timeToCurrentFormat`, `posterizeTime`), colour helpers (`rgbToHsl`/`hslToRgb`/`hexToRgb`), property methods (`valueAtTime`, `velocityAtTime`, `speedAtTime`, `key`, `nearestKey`, `numKeys`, `loopOut`/`loopIn`/`loopOutDuration`/`loopInDuration` including `continue`), the layer/comp model (transform, width/height, `sourceRectAtTime`, `text.sourceText`, `effect(name)(param)`, `property(name)` with project keyframes, `toComp`/`fromComp`/`toWorld`/`fromWorld` and vec variants, global layer shortcuts), and project layer properties sampled at the evaluation time. Not adopted: the inline expression editor, pick-whip UI, ScriptUI dialogs/panels, and a JS expression link source in the FFmpeg renderer (property links stay declarative). |
| `docs/control-protocol.md`, `crates/automation/src/{server.rs,tools.rs,control_token.rs,bridge.rs}` | `packages/studio/src/control-server.ts`, `packages/studio/src/main.ts`, `packages/studio/src/start.ts`, `packages/render/src/page-automation.ts`, `packages/core/src/commands.ts`, `packages/mcp/src/tools.ts`, `packages/ui/src/timeline/{ClipView,TrackHeader}.tsx` | The local automation control channel design, reimplemented for Xuemint's Studio: a TCP JSON-lines server on 127.0.0.1 (`--control PORT` or `XUEMINT_CONTROL_PORT`) with one JSON object per line, persistent ordered connections, a 4 MiB line cap, a 16-connection cap and connection closing on malformed requests; a per-launch 256-bit token written to `<tokenDir>/<port>.token` (mode 0600, with `<port>.pid`; `XUEMINT_CONTROL_TOKEN`/`XUEMINT_CONTROL_DIR` overrides; removed on close) and the `auth` token or `auth.challenge` HMAC-SHA256 challenge/proof handshake; the method set `engine.commands`, `engine.describe`, `engine.execute`, `project.state`, `get_state`, `script.run`, `render.frame`, `ui.inspect`, `ui.elements`, `ui.click`, `ui.type`, `ui.key`, `ui.screenshot` and `app.quit`; headless-Chrome page automation over the DevTools protocol by `data-automation-id` (element list, click by id or coordinates, type, key combos, full/element screenshots); the EffectCraft-named stable command ids `layer.newSolid`, `prop.set` and `keys.easyEase`; and the MCP tool names `list_commands`, `describe_command`, `execute_command`, `run_script`, `get_state`, `render_frame` and `screenshot` as thin wrappers over the same catalog and project operations. Not adopted: egui/desktop-specific UI methods (docking, workspaces, menus, ScriptUI panels, playback, viewer locate/hit, native window control) and the UI-thread request scheduler. |
| `crates/lottie/src`, `crates/svg/src`, `crates/interchange/src`, `docs/file-format-parity.md` | `packages/core/src/interop.ts` | The interchange format coverage and conversion design: Lottie shape/solid/text layers to editable shape and text layers, SVG rect/circle/ellipse/polygon/polyline/path to shape items, and FCPXML 1.9 / OpenTimelineIO / CMX3600 EDL timeline export; reimplemented in TypeScript. |
| `crates/lottie/src/{lib,export,import,anim,shapes,text,zip}.rs`, `docs/file-format-parity.md` | `packages/core/src/interop.ts`, `packages/cli/src/commands/interop.ts`, `packages/cli/src/run.ts`, `packages/mcp/src/tools.ts` | The full Lottie document model reimplemented in TypeScript: export of shape layers (rectangles, ellipses, paths with cubic handles, fills, strokes, gradient fills, trim paths, repeaters, path keyframes), text layers (font list, size, colour, tracking, line height, justification, outline, anchor), embedded base64 still-image assets, null objects with parenting, layer blend modes, clip transforms and x/y/scale/rotation/opacity keyframes with normalised Bezier `o`/`i` tangents and hold keys, markers list and a capped deduplicated warnings list for unsupported features; import of gradient fills (`gf`), trim paths (`tm`), path keyframes, document font families (`fonts.list`) and text justification (`j`); dotLottie `.lottie` ZIP reading (stored/deflated entries) and writing (`manifest.json` + `animations/<id>.json`); CLI `interop lottie-export` and MCP `interop` action `lottie-export`. Compositions become hidden null layers with a warning rather than precomp assets. |
| `crates/interchange/src/{lib,import,export}.rs`, `docs/file-format-parity.md` | `packages/core/src/timeline-import.ts`, `packages/cli/src/commands/interop.ts`, `packages/cli/src/run.ts`, `packages/mcp/src/tools.ts` | The interchange reader design reimplemented in TypeScript: FCPXML 1.9-1.11, OpenTimelineIO, CMX3600 EDL, AAF and OMF import into tracks and clips; the XML reader rejects `<!ENTITY` declarations and caps nesting at 256 elements; OTIO JSON nesting is capped at 256 levels; EDL timecodes convert at the configured frame rate with drop-frame and transition warnings; missing media is reported as warnings and skipped; AAF is read from compound-file properties streams (composition, master and source mobs, CDCI descriptors, locators, weak data definitions, slot rates, fillers) and OMF from Bento objects (CMOB, MMOB, SMOB, SEQU, SCLP, FILL, gain EFFE, WAVD, TCCP). Not adopted: FCP7 XML import, embedded AAF/OMF audio extraction and placeholder media clips. |
| `crates/engine/src`, `docs/architecture.md` | `packages/schema/src/scene3d.ts`, `packages/core/src/ops/scene3d.ts` | The orthographic projection mode and named Front/Top/Left/Right editing views from the 3D compositor design, reimplemented on Xuemint's 2.5D camera model. |
| `docs/hardware-parity.md` | `packages/schema/src/export-format.ts`, `packages/render/src/encoder.ts`, `packages/render/src/filtergraph.ts`, `docs/gpu.md` | The hardware-encoder preference order (NVENC/QSV/AMF/Media Foundation/VideoToolbox) and hardware decode option design, reimplemented on Xuemint's FFmpeg encoder selection. |
| `crates/export/src/{lib,encode,hevc_av1,exr_out,webm,webm_av1}.rs`, `docs/architecture.md` | `packages/schema/src/export-format.ts`, `packages/render/src/encoder.ts`, `packages/render/src/audio-export.ts`, `packages/render/src/render-log.ts`, `packages/render/src/render.ts` | The delivery format list and options: AV1, GIF, EXR/TIFF/Targa/JPEG image sequences, WAV/AIFF audio export, field rendering, post-render actions and render logs, reimplemented with FFmpeg in TypeScript. |
| `crates/export/src/{pipeline,out}.rs`, `crates/project/src/{render_queue,render_templates}.rs`, `docs/architecture.md` | `packages/schema/src/export-format.ts`, `packages/render/src/{mfr,encoder,render,filtergraph,cache}.ts`, `packages/cli/src/commands/render.ts`, `packages/mcp/src/tools.ts` | The Output Module additions reimplemented with FFmpeg in TypeScript: crop/ROI (`ExportCrop`) and resize (`ExportResize` with low bilinear / high bicubic quality) as the `crop`/`scale` output stage, the 3:2 pulldown cadences (`wwssw`/`wssww` mapped to FFmpeg `telecine` patterns 23/32 at 5/4 the film rate with upper/lower field order; the other three cadence rotations are not offered), the built-in output module templates (`EXPORT_TEMPLATES`: web, master, frames and EXR presets), OpenEXR compression modes (FFmpeg's none/RLE/ZIP1/ZIP16) and half/float bit depth, the render log levels' settings summary in the start event, and the render settings/output module template idea exposed as `render --template` and the MCP `project_render` `template` field. |
| `crates/sam2/src`, `crates/segment/src`, `crates/track/src`, `docs/external-helpers.md` | `packages/render/src/graph-cut.ts`, `packages/render/src/matte-helper.ts`, `packages/render/src/subject.ts`, `docs/matte-helper.md` | The classical graph-cut (s-t min-cut) matte refinement and the external model-helper process protocol, reimplemented in TypeScript for Xuemint's subject isolation pipeline. |
| `docs/control-protocol.md`, `crates/automation/src` | `packages/core/src/commands.ts`, `packages/studio/src/routes/control.ts`, `packages/cli/src/commands/control.ts`, `packages/mcp/src/tools.ts`, `packages/render/src/html-art.ts`, `packages/ui/src/app/App.tsx` | The external control channel design: a stable command catalog with JSON-Schema descriptions, project state queries, command execution against the open project, and page screenshots over the DevTools protocol; reimplemented as an HTTP route set, CLI verb, MCP tool and `data-automation-id` hooks. |
| `docs/testing.md`, `docs/ci-runbook.md`, `docs/target-app-parity.md` | `packages/render/test/parity.test.ts`, `packages/core/test/parity.test.ts` | The parity harness and fixture-corpus design reimplemented as a composition corpus that round-trips through the schema, lints clean and compiles deterministically, plus a surface-parity test comparing direct operations with control commands. |
| `crates/keyframe/src/lib.rs`, `crates/geom/src/lib.rs` | `packages/schema/src/keyframes.ts`, `packages/schema/src/time.ts`, `packages/render/src/filtergraph.ts`, `packages/ui/src/inspector/KeyframeSection.tsx` | Roving keys (re-timing by value distance or motion-path arc length), spatial Bezier tangents and Catmull-Rom auto tangents, the arc-length table with Gauss-Legendre arc and Newton refinement, and keyframe velocity/influence (speed and influence sides, linear side influence 1/6, velocity-to-bezier conversion), reimplemented in TypeScript on Xuemint's seconds-based keyframes and compiled into ffmpeg expressions. Task 55 rank 11 adds the EffectCraft/AEP tick constant and conversions (`TICKS_PER_SECOND` 254016000000, `secondsToTicks`, `ticksToSeconds`), side mirroring and swapping (`mirrorEase`, `mirrorBezier`, `swapKeySides`, `mirrorKeySides`, `flipKeyEaseSpeeds`), `reverseKeyframesTime` (Time-Reverse Keyframes with mirrored arrival eases/Bezier handles and signed speed flips), numeric central-difference velocity/speed, `keyframeIndexAt`/`setKeyframe`, `velocityEaseProgress`/`velocitySegmentProgress` (EffectCraft `ease_progress` with overlapping influences), and the 3D Orientation quaternion arc/slerp (`orientationArcDeg`, `orientationSlerp`, `evaluateOrientation`). The Keyframe Velocity dialog in the inspector reimplements EffectCraft's velocity/influence side editor (speed and influence fields, Hold sides, Apply/Close). Not adopted: a tick-based project storage model, the Rust desktop dialog chrome and the keyframe crate's rich-text document model. |
| `crates/effects/src/textfx.rs` | `packages/schema/src/time.ts`, `packages/ui/src/preview/timecode.ts`, `packages/cli/src/commands/timecode.ts`, `packages/mcp/src/tools.ts` | The SMPTE drop-frame timecode label algorithm for nominal 30/60 rates and the rational NTSC frame rates (24000/1001, 30000/1001, 60000/1001), reimplemented with parsing, formatting and the CLI/MCP `timecode` surfaces. |
| `crates/plugin/src`, `docs/plugins.md` | `packages/plugins/src/wasm.ts`, `packages/plugins/src/wasm-sandbox.ts`, `packages/cli/src/commands/plugin.ts` | The WebAssembly effect ABI 1/2 (no imports, `ec_api_version`, `ec_manifest_ptr`/`ec_manifest_len`, `ec_alloc`, `ec_render`/`ec_render2`, premultiplied RGBA f32 pixels processed in place, flattened parameters, neighbouring frames with flags) and the effect manifest shape, reimplemented on Node's WebAssembly with a hand-built test module. Task 55 rank 9 adds the sandbox design: a module memory-section rewriter that adds or clamps a maximum page count (refusing shared, 64-bit and oversized memories), a 1 GiB memory cap, 64 MiB module cap and 2^28-pixel frame cap, a wall-clock budget per startup and render, a worker-thread isolation boundary that terminates a trapping or hanging module and restarts it from the original bytes on the next render, and the CLI `--sandbox` switch. Not adopted: the Rust plug-in API, wasmi and fuel-metered execution. |
| `crates/helper-host`, `docs/external-helpers.md` | `packages/render/src/effect-helper.ts`, `packages/render/src/helper-host.ts`, `packages/cli/src/commands/plugin.ts` | The external effect helper process protocol v1: a child process started with a helper flag, JSON lines on stdin/stdout with prefixed replies, a frame exchange file addressed by image refs, and the hello/describe/render/destroy/ping/shutdown messages, reimplemented in TypeScript with a fixture helper. Task 55 rank 9 adds the `load` and `padding` messages, the render-time callbacks (`input_at`, `layer_input` answered with images stacked above the frame in the exchange file, `params_at` answered with flattened values and texts), the 4096-pixel padding cap, the persistent `helper_blocklist.txt` with comment header, 1 MiB read cap, crash counting and a 3-crash block limit, restart bookkeeping capped at 5 respawns per minute, the 30 s idle heartbeat ping with 10 s timeout, replay of loaded bundles after a restart, refused-versus-broken error handling, and managed helper status. |
| `crates/segment/src/{lib.rs,mobilesam.rs,mediapipe.rs,face.rs}`, `crates/track/src/{lib.rs,solve.rs,fit.rs,klt.rs}` | `packages/render/src/mobile-sam.ts`, `packages/render/src/face-landmarker.ts`, `packages/render/src/motion-solve.ts`, `packages/render/src/tracking.ts`, `packages/render/src/subject.ts`, `packages/render/src/onnx.ts`, `packages/render/src/learned.ts`, `packages/cli/src/commands/subject.ts`, `packages/cli/src/commands/tracking.ts`, `packages/mcp/src/tools.ts` | The learned-model pipeline designs reimplemented in TypeScript on Xuemint's pure-TypeScript ONNX engine. MobileSAM promptable segmentation: the 1024-long-side encoder input contract, point labels 0 (background), 1 (foreground), 2 and 3 (box top-left and bottom-right) and -1 (padding), the 256x256 mask prior with has_mask_input, orig_im_size [h, w] output resizing, mask logits thresholded at 0, IoU prediction, low-resolution mask reuse and the per-image embedding cache idea; the encoder and decoder graphs are loaded from the ONNX exports below. MediaPipe Face Landmarker pipeline: the 128x128 -1..1 BlazeFace letterbox input, 896 SSD anchors (stride 8: 16x16 cells with two anchors; stride 16: 8x8 cells with six anchors), box and six-keypoint decoding, weighted NMS at IoU 0.3, the square 1.5x face ROI rotated by the eye line, the 256x256 0..1 mesh crop, sigmoid presence score, the optional second mesh pass refined from the first mesh's eye line, the face-oval outline indices, named mesh landmarks (eyebrows, eyes, pupils, nose, mouth) and iris points 468-477. Motion solves and tracking: Gaussian elimination with partial pivoting, 2-point similarity, 3-point affine and normalised-DLT 4-point homography, least-squares fits for translation, translation-scale, similarity, affine and homography, deterministic RANSAC with adaptive iteration count and consensus refits, angle/unwrap helpers, the half-resolution gray pyramid, pyramidal Lucas-Kanade translation tracking with a forward-backward check, coarse-to-fine normalised cross-correlation with parabola sub-pixel refinement, and the forward-additive Lucas-Kanade gain/bias alignment of template samples used to refine `trackRegion` sub-pixel centres, scale and rotation. ONNX engine additions: ConvTranspose, a corrected batched MatMul and a corrected Where operator. Not adopted: the SAM 2.1 Hiera video tracker and streaming memory, the TFLite interpreter and PyTorch checkpoint reader (our models are ONNX), the Rust neural-network kernels and rayon parallelism, and the desktop UI integration. |
## pyaaf2

- Repository: https://github.com/markreidvfx/pyaaf2 (version 1.7.1)
- Copyright: Copyright (c) 2017 Mark Reid
- License: MIT License (see below)
- Changes: the AAF MetaDictionary and Header/Dictionary property-definition subtree was
  extracted from a minimal AAF file written by pyaaf2, compressed and embedded as a static
  template (`packages/core/src/aaf-dictionary.ts`); Xuemint's own object-graph writer
  (`packages/core/src/aaf.ts`) builds the rest of the file.

| pyaaf2 file | Xuemint file | What was taken |
|---|---|---|
| `src/aaf2/model/metadict.py`, `src/aaf2/model/header.py`, `src/aaf2/model/dictionary.py` | `packages/core/src/aaf-dictionary.ts` | The AAF MetaDictionary-1 and Header-2/Dictionary-3b04 property-definition entries (names, pids, types, type definitions) as serialized in an AAF file, stored as a zlib-compressed base64 template. |

## FilmCraft CFB

- Source: crates.io `filmcraft-cfb` 0.9.0
- Copyright: Copyright (c) the FilmCraft contributors
- License: MIT OR Apache-2.0 (see below), used under the MIT License
- Changes: ported from Rust to TypeScript for Xuemint Studio's compound file reader and writer.

| filmcraft-cfb file | Xuemint file | What was taken |
|---|---|---|
| `src/lib.rs` | `packages/core/src/cfb.ts` | The [MS-CFB] compound file writer and reader: header, FAT, DIFAT, mini stream and miniFAT, directory entries with balanced red-black sibling trees, and name validation; reimplemented in TypeScript. |

## FilmCraft Interchange

- Source: crates.io `filmcraft-interchange` 0.9.0
- Copyright: Copyright (c) the FilmCraft contributors
- License: MIT OR Apache-2.0 (see below), used under the MIT License
- Changes: ported from Rust to TypeScript for Xuemint Studio's OMF export.

| filmcraft-interchange file | Xuemint file | What was taken |
|---|---|---|
| `src/omf.rs`, `src/bento.rs` | `packages/core/src/omf.ts` | The Bento container reader/writer and the OMF 2.0 writer (HEAD, CMOB, SEQU, SCLP, FILL, EFFE/CVAL/ESLT gain, MMOB, SMOB, WAVD descriptor, locators, DDEF/EDEF/IDNT); reimplemented in TypeScript. |

## Boltframe AEP parser reference

- Source: Boltframe's AEP parser reference (repository name omitted)
- Copyright: Copyright (c) 2020 Boltframe
- License: MIT License (see below)
- Changes: used as a reference for the AEP project chunk layout; the parser in
  `packages/core/src/aep.ts` is written from scratch in TypeScript.

| Boltframe parser file | Xuemint file | What was taken |
|---|---|---|
| `parser/*.go` | `packages/core/src/aep.ts` | The RIFX `Egg!` chunk layout and the offsets of composition, layer and property-group fields used as a reference for the parser. |

## dot-aep

- Repository: https://github.com/virtualritz/dot-aep
- Copyright: Copyright (c) 2025 dot-aep contributors
- License: Apache License, Version 2.0 OR MIT License (see below), used under the MIT License
- Changes: used as a reference for AEP property offsets; the parser in
  `packages/core/src/aep.ts` is written from scratch in TypeScript.

| dot-aep file | Xuemint file | What was taken |
|---|---|---|
| `src/` | `packages/core/src/aep.ts` | The AEP composition and layer property offsets used as a reference for the parser. |

## HyperFrames (BM4 additions)

- Repository: https://github.com/heygen-com/hyperframes (commit `24d6e14a12860d9c538c83027d4905c6eaa68d77`)
- Copyright: Copyright 2026 HeyGen, Inc.
- License: Apache License, Version 2.0 (see below)
- Changes: design reference only; the Figma importer is written from scratch in TypeScript.

| HyperFrames file | Xuemint file | What was taken |
|---|---|---|
| `packages/figma/src` | `packages/core/src/figma.ts` | The Figma REST API import design (file/nodes response walking, frame flattening, fill and text style mapping) as a reference. |

## EffectCraft (BM4 additions)

- Repository: https://github.com/storytold/effectcraft (commit `b2af70654a77dcfcf7dec2526006582ea5bb81d5`)
- Copyright: Copyright (c) 2026 ArtCraft Team and the EffectCraft contributors
- License: MIT License (see below), at Xuemint's option under the project's MIT OR Apache-2.0 dual license
- Changes: design reference only; the PSD and PDF/EPS importers are written from scratch in TypeScript.

| EffectCraft file | Xuemint file | What was taken |
|---|---|---|
| `crates/psd/src`, `crates/pdf/src`, `docs/file-format-parity.md` | `packages/core/src/psd.ts`, `packages/core/src/pdf.ts` | The PSD/PSB and PDF/AI/EPS import coverage (layer records, text and solid-colour descriptors, content stream operators) as a reference. |

## BM8 learned models (task 54)

- Xuemint files: `packages/render/src/onnx.ts`, `packages/render/src/learned.ts`, `packages/render/src/subject.ts`
- Changes: the ONNX protobuf parser and CPU inference engine are written from scratch in TypeScript
  from the public ONNX operator specification (https://onnx.ai/onnx/operators/, ONNX is Apache-2.0).
  No third-party inference code is bundled. The model presets are not bundled either: they are
  downloaded on demand from the repositories below and cached in the project directory.

| Model preset | Source | Copyright / license | What was taken |
|---|---|---|---|
| `u2netp` (background matte) | https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx (rembg release of U^2-Net by Xuebin Qin, https://github.com/xuebinqin/U-2-Net) | Copyright 2020 Xuebin Qin; Apache License, Version 2.0 (see below) | The model URL, SHA-256 checksum and ImageNet input normalisation used by `MODEL_PRESETS.u2netp`; weights are downloaded on demand, not redistributed. |
| `face-mesh` (face landmarks) | https://github.com/yakhyo/mediapipe-face-mesh-onnx/releases/download/weights/face_mesh_Nx3x192x192.onnx (MediaPipe Face Mesh by Google, https://github.com/google-ai-edge/mediapipe) | Copyright Google LLC; Apache License, Version 2.0 (see below) | The model URL, SHA-256 checksum and 192x192 RGB 0..1 input normalisation used by `MODEL_PRESETS["face-mesh"]` (task 55 rank 8 corrected the normalisation from -1..1 to 0..1 to match the export); weights are downloaded on demand, not redistributed. |

| `face-landmarker` (478 face landmarks) | https://github.com/yakhyo/mediapipe-face-mesh-onnx/releases/download/weights/face_landmarker_Nx3x256x256.onnx (MediaPipe Face Landmarker by Google, https://github.com/google-ai-edge/mediapipe) | Copyright Google LLC; Apache License, Version 2.0 (see below) | The model URL, SHA-256 checksum (111795f8703cdeb6d0c68a9f3cc966a0f23f8786bb00f4577a11f461fc4276ac) and 256x256 RGB 0..1 input used by `MODEL_PRESETS["face-landmarker"]`; weights are downloaded on demand, not redistributed. |
| `face-detector` (BlazeFace short-range) | https://github.com/yakhyo/mediapipe-face-mesh-onnx/releases/download/weights/face_detection_short_range.onnx (MediaPipe BlazeFace by Google, https://github.com/google-ai-edge/mediapipe) | Copyright Google LLC; Apache License, Version 2.0 (see below) | The model URL, SHA-256 checksum (2f2689b040becf555706d2cb978d2f0e3296ea82413734fba9a856c66c5f2b17) and 128x128 RGB -1..1 input used by `MODEL_PRESETS["face-detector"]`; weights are downloaded on demand, not redistributed. |
| `mobile-sam-encoder` (MobileSAM TinyViT-5M) | https://huggingface.co/t9749/mobilesam-onnx/resolve/main/mobile_sam_image_encoder.onnx (MobileSAM by Chaoning Zhang et al., https://github.com/ChaoningZhang/MobileSAM; ONNX export by Acly, https://huggingface.co/Acly/MobileSAM) | Copyright the MobileSAM authors; Apache License, Version 2.0 for the weights; MIT License for the ONNX export (see below) | The model URL, SHA-256 checksum (580f5fb648ea1062c0aabc26217aed56921985f03f0cbbd852bba81d760cc749) and HxWx3 RGB 0..255 long-side-1024 input contract used by `MODEL_PRESETS["mobile-sam-encoder"]`; weights are downloaded on demand, not redistributed. |
| `mobile-sam-decoder` (MobileSAM prompt decoder) | https://huggingface.co/t9749/mobilesam-onnx/resolve/main/sam_mask_decoder_single.onnx (MobileSAM by Chaoning Zhang et al.; ONNX export by Acly, mirrored by t9749/mobilesam-onnx) | Copyright the MobileSAM authors; Apache License, Version 2.0 for the weights; MIT License for the ONNX export (see below) | The model URL, SHA-256 checksum (93915fc7c993ab9d59ab8c9ccd3bce37f7509c81ab4150a74abd4d2abbd8570d) and the prompt decoder input/output contract (image_embeddings, point_coords, point_labels, mask_input, has_mask_input, orig_im_size [h, w]; masks, iou_predictions, low_res_masks) used by `MODEL_PRESETS["mobile-sam-decoder"]`; weights are downloaded on demand, not redistributed. |
### Apache License 2.0 (U^2-Net, MediaPipe Face Mesh, Face Landmarker, BlazeFace and MobileSAM)

The Apache License, Version 2.0 text below (as reproduced for HyperFrames) also covers the
U^2-Net, MediaPipe Face Mesh, Face Landmarker and BlazeFace model weights and the MobileSAM
weights downloaded by the BM8 presets.
## BM13 cloud render and web build (task 54)

- Xuemint files: `packages/render/src/bundle.ts`, `packages/aws-lambda/`, `packages/gcp-cloud-run/`, `packages/core/src/browser.ts`, `packages/ui/src/web/`, `packages/ui/vite.web.config.ts`, `public/web-sw.js`
- Changes: design reference only; the project bundle format, the SigV4 S3/Lambda clients, the Cloud Run HTTP service and the browser build (in-browser project store, media cache, service worker, hand-assembled wasm compositing kernel and MediaRecorder export) are written from scratch in TypeScript with Xuemint's own tests. No third-party code is bundled.

| Reference | Source | License | What was taken |
|---|---|---|---|
| HyperFrames AWS Lambda package | https://github.com/heygen-com/hyperframes (packages/aws-lambda) | Apache License, Version 2.0 (see below) | The render design (S3 project bundle in, S3 render out, Node SDK with deploySite/renderToLambda) as a reference; our handler, SigV4 signer and SDK are written from scratch. Task 55 rank 10 adds the variables and JSONL batch ideas from HyperFrames' template-on-Lambda guide: declared-variable validation and defaults in the handler, `renderToLambda` variables with a 256 KiB JSON-safe payload cap, and `renderBatchToLambda` with `parseLambdaBatchRows`, bounded concurrency and per-row results. |
| HyperFrames GCP Cloud Run package | https://github.com/heygen-com/hyperframes (packages/gcp-cloud-run) | Apache License, Version 2.0 (see below) | The render design (HTTP service, GCS bundle in/out, Node SDK with deploySite/renderToCloudRun) as a reference; our service, GCS client and SDK are written from scratch. Task 55 rank 10 adds the variables and JSONL batch ideas from HyperFrames' Cloud Run guide: declared-variable validation and defaults in the render app, `renderToCloudRun` variables with a 256 KiB JSON-safe payload cap, and `renderBatchToCloudRun` with `parseCloudRunBatchRows`, bounded concurrency and per-row results. |
| EffectCraft web app | https://github.com/storytold/effectcraft (apps/effectcraft-web, docs/web.md) | MIT License (see below), at Xuemint's option under the project's MIT OR Apache-2.0 dual license | The browser-build design (static site, wasm kernel, service worker caching, in-browser storage and rendering) as a reference; our build uses the existing React editor with a browser Studio API adapter and a hand-assembled wasm compositing kernel. |
## License texts

### Apache License 2.0 (HyperFrames)

```
Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to the Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by the Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding any notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   Copyright 2026 HeyGen, Inc.

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
```

### MIT License (EffectCraft)

```
MIT License

Copyright (c) 2026 ArtCraft Team and the EffectCraft contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### MIT License (pyaaf2)

```
The MIT License (MIT)

Copyright (c) 2017 Mark Reid

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

### MIT License (FilmCraft CFB and FilmCraft Interchange)

```
MIT License

Copyright (c) the FilmCraft contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### MIT License (Boltframe AEP parser reference)

```
MIT License

Copyright (c) 2020 Boltframe

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### MIT License (dot-aep)

```
MIT License

Copyright (c) 2025 dot-aep contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### MIT License (Acly MobileSAM ONNX export)

The MobileSAM ONNX export scripts and graphs by Acly (https://huggingface.co/Acly/MobileSAM,
mirrored by https://huggingface.co/t9749/mobilesam-onnx) are distributed under the MIT License.

```
MIT License

Copyright (c) the Acly/MobileSAM ONNX export authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
