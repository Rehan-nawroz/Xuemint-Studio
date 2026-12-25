# `@xuemint/render`

The ffmpeg renderer behind Xuemint Studio: turns a project document into an mp4 (or a single
still) and measures rendered films. Everything here is private to the workspace but exported from
the package root (`packages/render/src/index.ts`), shared by Studio, the MCP server, the CLI and
the desktop app.

## Rendering — `renderProject`

```ts
import { renderProject, type RenderProgress, type RenderOptions, type RenderResult } from '@xuemint/render';

const result = await renderProject(project, {
  projectDir,
  outPath,
  preset: '720p',              // optional; PRESETS keys include 1080p, 720p, vertical-1080, square-1080, portrait-1440
  loudness: -14,               // optional LUFS target (values above -5 are mastered by our own stage)
  truePeak: -1.5,              // optional dBTP ceiling
  masterGain: 4,               // optional final trim in dB before the limiter
  range: { start: 2, end: 5 }, // optional half-open span in seconds; the film still renders from frame 0
  onProgress: (progress) => {
    // progress: { frame: number; outTime: number }
    // frame = output frames encoded so far
    // outTime = output seconds since the start of the exported span (0 = start of range or film)
  },
  signal: abortController.signal,
});
// result: { outPath: string; duration: number; frames: number }
// duration is the rendered span length in seconds; frames is the frame count for that span.
```

- `RenderOptions` — only `projectDir` and `outPath` are required; `preset`, `loudness`, `truePeak`,
  `masterGain`, `range`, `ffmpegPath`, `encoder`, `onProgress` and `signal` are optional.
- `RenderProgress` — `{ frame, outTime }`, delivered through `onProgress` many times per second as
  ffmpeg prints its progress.
- `RenderResult` — `{ outPath, duration, frames }`.
- Failures are `XuemintError`s: `INVALID_ARGS` (range/mastering), `ASSET_UNREADABLE`,
  `ENCODER_MISSING`, `FFMPEG_MISSING`, `RENDER_FAILED` (ffmpeg error or cancellation).
- The output is written to `<outPath>.part` and renamed into place only when the whole render
  succeeds; the caption document and temporary filter script/cube files are cleaned up either way.

## Inspecting a film — `inspectFilm`

```ts
import { inspectFilm, type InspectFilmOptions, type InspectFilmReport } from '@xuemint/render';

const report = await inspectFilm({
  file: absoluteMp4Path,
  times: [0.04, 0.5, 0.96],          // optional sample points; defaults to first/last/evenly spaced
  sheetPath: join(projectDir, 'out', 'inspect-sheet.png'), // optional; omit to skip the sheet
});
```

`InspectFilmReport` returns:

- `decodeOk`, `duration`, `width`, `height`, `fps`, `videoCodec`, `audioCodec`
- `audio: { present, integratedLufs, truePeakDbtp, headroomOk }` (ebur128 measurements).
  `headroomOk` is a true-peak check only: `truePeakDbtp !== null && truePeakDbtp <= -0.5`.
  Loudness is reported separately and gets its own warnings, so a loud (for example -5.5 LUFS)
  but peak-safe master can be clean without hiding a real loudness problem.
- `frames: Array<{ t, meanLuma, contrast, looksBlank, diffFromPrev }>`
- `sheetPath`: the contact sheet actually written, or `null`
- `warnings: string[]`: blank/frozen-frame, audio and decode notes

`InspectFilmOptions` is `{ file, times?, sheetPath? }`. `inspectFilm` is shared by the Studio chat
tool and the MCP `film_inspect` tool; MCP writes its sheet to `out/inspect-sheet.png` by default
and accepts `sheetPath` (project-relative) to choose another place.

## Other exports

- `PRESETS`, `presetCanvas`, `exportStill` — canvas presets and poster stills (`still.ts`, `presets.ts`).
- `compile`, `AudioMaster`, `CompiledRender` — the ffmpeg filtergraph builder (`filtergraph.ts`).
- `resolveFfmpeg`, `resolveEncoder` — locating the bundled ffmpeg and picking a working encoder.
- `synthesizeScore` (`score.ts`) — stereo motion-graphics score synthesis.
- `inspectFilm` (`inspect.ts`) — the measurement report above.
