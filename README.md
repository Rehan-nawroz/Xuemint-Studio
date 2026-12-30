<p align="center">
  <sub><strong>Read this README in your language:</strong></sub><br/>
  <strong>English</strong> · <a href="translations/README.zh.md">简体中文</a> · <a href="translations/README.es.md">Español</a> · <a href="translations/README.ru.md">Русский</a> · <a href="translations/README.ar.md">العربية</a> · <a href="translations/README.hi.md">हिन्दी</a> · <a href="translations/README.pt.md">Português</a> · <a href="translations/README.fr.md">Français</a> · <a href="translations/README.de.md">Deutsch</a> · <a href="translations/README.ja.md">日本語</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/xuemint-lockup-white-1200.png" />
    <img alt="Xuemint Studio" src="assets/brand/xuemint-lockup-black-1200.png" width="560" />
  </picture>
</p>

<p align="center"><strong>A real video editor with an AI agent at its core.</strong><br/>
Type a sentence. Watch the timeline build itself. Stay the director.</p>

<p align="center">
  <a href="https://github.com/Rehan-nawroz/Xuemint-Studio/releases/latest"><img src="https://img.shields.io/github/v/release/Rehan-nawroz/Xuemint-Studio?label=download&color=D6336C" alt="Download the latest release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-EULA-blue" alt="License: EULA" /></a>
  <img src="https://img.shields.io/badge/tests-3146-blue" alt="Tests: 3,146" />
  <img src="https://img.shields.io/badge/Electron-44-47848F?logo=electron&logoColor=white" alt="Electron 44" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white" alt="TypeScript 5.9" />
  <img src="https://img.shields.io/badge/Node-%E2%89%A522-339933?logo=node.js&logoColor=white" alt="Node 22 or newer" />
  <img src="https://img.shields.io/badge/pnpm-9-F69220?logo=pnpm&logoColor=white" alt="pnpm 9" />
  <img src="https://img.shields.io/badge/platform-Windows-0078D6?logo=windows&logoColor=white" alt="Platform: Windows" />
</p>

<p align="center">
  <img src="assets/readme/xuemint-promo.gif" alt="18-second Xuemint Studio promo: type a sentence, the timeline builds itself, live editing, a promo rendered by the agent, stats, and the end card" width="100%" />
</p>

<p align="center"><sub><strong>18-second promo</strong> — every frame is captured from Xuemint Studio or rendered by Xuemint's own motion pipeline.</sub></p>

---

Xuemint Studio is a desktop video editor — timeline, live preview, tracks, effects, filters, captions, and a real renderer that exports finished video — where **every editing action is also a tool an AI agent can call**. The agent doesn't click around a screen. It plans a cut, places clips, grades the picture, drops in a title, and renders, through a clean, revision-checked set of operations it can verify as it goes.

It runs entirely on your machine: your key, your footage, your film — in ten languages, including right-to-left Arabic, and in a projects folder you choose.

## Contents

- [Why we built it](#why-we-built-it)
- [What you can do](#what-you-can-do)
- [Screenshots](#screenshots)
- [How it works](#how-it-works)
- [The agent's tools](#the-agents-tools)
- [Connect an external agent (MCP)](#connect-an-external-agent-mcp)
- [Bring your own key](#bring-your-own-key)
- [Tech stack](#tech-stack)
- [Repository layout](#repository-layout)
- [Getting started](#getting-started)
- [Rendering and export](#rendering-and-export)
- [Quality and testing](#quality-and-testing)
- [The demo](#the-demo)
- [Contributing](#contributing)
- [License](#license)
- [Third-party notices](#third-party-notices)
- [Acknowledgements](#acknowledgements)

## Why we built it

Open any editing timeline today and you'll see the same thing: someone dragging clips frame by frame, hunting for the beat, tweaking a grade by eye. Video editing is powerful — but it's slow, manual, and expensive, and it only gets harder the moment you want a polished, finished film.

So we rebuilt that process around an agent. Not a toy, not a wrapper: a working editor where the agent does the editing and you stay the director. One sentence in, a finished film out — and every step the agent takes is visible, revision-checked, and undoable.

Xuemint Studio is our answer to that: take something slow, manual, and expensive, and let an agent actually do the work.

## What you can do

- **Edit for real.** Multi-track timeline, live preview, clip trimming/splitting/slipping, overlapping clips on lanes, transitions, fades, keyframed motion with bezier curves and speed ramps, text, vector shape, particle, adjustment, 3D model, and HTML/WebGL layers, compositions, layer groups, null objects, expressions, captions, and a full inspector.
- **Finish picture and sound.** Advanced grade editor with LUT import and scopes, managed color (working and output spaces, HDR10/HLG, float), 62 visual effects, motion tracking, stabilisation, subject isolation (graph-cut, MobileSAM prompts, face landmarks), and puppet/liquify warps; audio FX chain presets, parametric EQ, levelling, voiceover carving, beat and section detection, and loudness/true-peak mastering.
- **Captions and recuts.** Import SRT/VTT/JSON captions, transcribe speech locally with Whisper, style the caption track, recut a clip to remove long pauses, and cut the timeline to ranges.
- **Move work between tools.** Import Lottie, SVG, PSD, PDF, AI, EPS, AEP, and Figma files as editable layers; export Lottie/dotLottie; and import or export FCPXML, OpenTimelineIO, EDL, AAF, and OMF, plus a Blender camera script.
- **Choose where your films live.** Pick your projects folder during setup, on first launch, or later in **Settings → Projects folder**. Each new film gets its own folder inside it — media, edits, renders, and motion workspace together — so the agent always works in one place and you always know where everything is.
- **Direct an agent in chat.** The built-in **Xuemint Editor** persona lives in the chat panel: streamed replies, human-labelled tool steps, a live "what it's doing right now" status, approvals for risky operations, and an honest summary of what changed. Skills in the composer's `+` menu add whole production playbooks — **Integration promo**, audio FX, captions and recuts, style sampling, reverse-any-video, and the creative registry — and the agent can also record voice-overs and generate images through your provider.
- **Let outside agents drive.** A first-class MCP server (stdio and Streamable HTTP, 79 tools) exposes the same operations to any MCP-capable agent host.
- **Plan on a canvas.** A node board for notes, shots, image prompts, voice lines, links, and media — with wires, inline editing, and drag-and-drop attachment. Agents can read and write the board too.
- **Use a creative catalog.** About 490 ready-made blocks and presets — text looks, stickers, picture effects, film grades, caption styles, speed ramps, multi-layer blocks, and whole-film templates — the same catalog in the panel and in the agent's catalog tools, so they can never drift.
- **Bring your own key.** Plug-and-play presets for OpenAI, Anthropic, Google Gemini, Groq, OpenRouter, Mistral, DeepSeek, xAI, Together, Fireworks, Cerebras, or any custom OpenAI-compatible/Anthropic endpoint. Keys stay local.
- **Render and export.** A real FFmpeg pipeline exports H.264, H.265, AV1, ProRes, ProRes 4444, DNxHR, WebM, GIF, and PNG/EXR/TIFF/Targa/JPEG sequences with alpha, loudness and true-peak targets, aspect presets, variable-driven templates, batch/personalised renders, distributed render queues, poster stills, and SRT/VTT/ASS sidecars. The same core runs as AWS Lambda and Google Cloud Run handlers, and a browser/wasm build runs the editor and export entirely in the browser.
- **Make motion graphics.** Remotion compositions live inside the project. The agent can research a product site or local software folder, write a storyboard and shot list, build a kinetic-typography scene, stage brand assets, synthesise a frame-synced score, render stills or the film, and inspect the result for blank frames, loudness, and true-peak headroom — then the finished clip joins the timeline like any other source.
- **Extend it.** A permissioned plugin system with a catalog, GitHub installs pinned to a commit, per-plugin access review, WASM effect plugins in a worker sandbox with memory and time caps, and external effect helpers over a JSON-lines pipe. Local agents can also join a review room over the Agent Client Protocol (ACP).
- **Make it yours.** Settings has a grouped, searchable sidebar and card-based pages. **Appearance** controls theme mode (Dark, Light, or System), four palettes (Forest, Mint, Bee, Parchment), monitor theme, the built-in browser for external links, language, font style (Sans or Serif), text size (Small, Medium, or Large), content width (Standard, Wide, or Full), file icon style (Studio, Rounded, or Minimal), and blur and glass effects — changes apply immediately, stay on this machine, and older theme preferences migrate automatically.
- **Work your way.** Ten languages including right-to-left Arabic, keyboard shortcuts throughout, cloud-drive and stock-media imports, self-updating builds, and a CLI that speaks the same operations.

## Screenshots

### The agent edits, live

One prompt in the chat panel; the agent lays the five shots on the beat, grades them cool, places the title card, lifts a lower third over the larches, and trims the music bed to picture. The timeline below is the result of that single turn.

![The Xuemint Editor agent completing an edit in the chat panel](assets/screenshots/chat-agent.png)

### A canvas for the plan

Notes, shots, image prompts, and media on a node board — the place an agent (or you) thinks before cutting. Double-click to edit in place; drag media straight onto cards.

![The Canvas board with shot, note, and image nodes connected by wires](assets/screenshots/canvas.png)

### A creative catalog, not a settings maze

Grades, effects, text looks, stickers, captions, and templates with live previews — one click in the panel, one call for the agent.

![The Filters panel showing grade presets with previews](assets/screenshots/filters.png)

### Appearance in Settings

Settings has a grouped, searchable sidebar and card-based pages. **Appearance** puts theme mode, palette cards, font style, text size, content width, file icons, and blur and glass effects in one place — every choice applies right away and stays on this machine.

![The Appearance page in Settings showing theme mode, palette cards, and display controls](assets/screenshots/settings-appearance.png)

### Your key, your model

Pick a service, paste a key, done — the endpoint and a sensible first model are filled in. Providers live in their own section of Settings, with a card for each saved provider; models are fetched live from the provider and the chat sends your chosen provider and model with every turn.

![Settings showing two saved provider cards](assets/screenshots/settings-providers.png)

### A home for your films

<p>
  <img src="assets/screenshots/home.png" alt="Project library in dark theme" width="49%" />
  <img src="assets/screenshots/home-light.png" alt="Project library in light theme" width="49%" />
</p>

## How it works

The key rule: **every change goes through one operation layer**, whether it comes from the UI, the chat, MCP, or the CLI. The operation layer is the only place that validates input, checks revisions, writes the undo log, and notifies the UI. Every entry point is a thin adapter over it.

```
                     +-----------------------------+
 External agents     |  MCP server (stdio / HTTP)  |
 (any MCP client)    +--------------+--------------+
                                    |
 In-app chat ------> Agent loop ----+----> Operation layer (typed ops, revisions, undo log)
 (BYO key)                          |            |
                                    |            v
 Editor UI (React) <--- state sync -+      Project store (JSON timeline + assets)
        |                                        |
        v                                        v
 Live preview (Chromium)              Render pipeline: FFmpeg filtergraph -> H.264 MP4
```

- **Typed operations.** Each edit (`clip.add`, `clip.trim`, `clip.update`, `track.add`, `project.render`, …) is defined once with a Zod schema. Clips are addressed by stable id, never by array position.
- **Revision-checked batches.** Every project carries a revision number. An agent's batch names the revision it was based on; stale writes are replayed by id or rejected with a clear error, so a person and an agent can edit the same film at the same time.
- **An honest history.** Every applied operation is written to an undo log with its author (`user`, `agent:<name>`, or `chat`) — undo, history, and an audit trail for free.
- **One definition, three surfaces.** MCP tools, in-app model tools, and CLI commands are generated from the same operation registry, so they cannot drift apart.
- **A separate canvas revision.** The planning board has its own revision chain, so canvas edits never break the film's.
- **One folder per film.** A projects root (chosen during setup, on first launch, or in Settings — its own `.xuemint/` holds your providers and keys) holds each film in its own folder: `project.json`, `assets/`, `out/` renders, and `.xuemint/` chats, board, and undo history, plus a `motion/` Remotion workspace when it uses motion graphics — so the library, the agent, and the renderer all work in the same place.

## The agent's tools

| Tool | What it does |
| --- | --- |
| `project_read` | Read the whole project document. The only tool that cannot change anything. |
| `project_apply` | Apply several editing operations as one revision-checked batch. |
| `project_undo` | Undo the most recent change; the revision still moves forward. |
| `project_render` | Render the film to MP4 and report the output path, frame count, and duration. |
| `preset_apply` | Apply one named creative preset: text looks, stickers, effects, grades, caption styles, templates. |
| `canvas_read` | Read the planning board. |
| `canvas_apply` | Write the planning board under its own revision check. |
| `motion_init` | Start a Remotion motion-graphics workspace in the project, with starter compositions to copy (or none). |
| `motion_write` | Write one motion-graphics composition — its whole scene source, or targeted `edits` — and its place in the manifest. |
| `motion_list` | List the motion-graphics compositions: ids, sizes, lengths, and whether the source is there. |
| `motion_remove` | Drop a composition from the manifest, optionally deleting its scene file. |
| `motion_stage` | Copy a project asset or an allowed file into the motion workspace's `public/` for `staticFile()`. |
| `motion_still` | Render selected frames or timestamps to PNG/JPEG without rendering the whole composition. |
| `motion_score` | Synthesise a frame-synced stereo score and cues to a WAV asset under `motion/public/audio/`. |
| `motion_render` | Render a composition to MP4 — reporting the true output size when scaled — and import it as an asset and/or place it on the timeline. |
| `film_inspect` | Inspect a rendered film: decode, blank or frozen frames, loudness, true peak, and a contact sheet. |

Under those, the regular editing operations (`clip.add`, `clip.trim`, `clip.update`, `track.add`, …) are generated as individual tools from the same registry, along with any enabled plugin actions — **79 tools** on the default MCP surface. In the app's chat, the agent additionally gets `web_read` and `directory_inspect` to research a product site or local folder for a promo, and `voice_over` / `image_generate` to make spoken audio or picture assets through your provider.

Tools are annotated honestly (`readOnlyHint`, `destructiveHint`), and destructive operations can require your approval before they run.

## Connect an external agent (MCP)

The MCP server speaks the same operations as the app. Two transports:

- **stdio** — for agent hosts that start the server as a child process:

  ```json
  {
    "mcpServers": {
      "xuemint": {
        "command": "node",
        "args": ["packages/mcp/dist/stdio.js"],
        "env": { "XUEMINT_AUTHOR": "agent:my-agent" }
      }
    }
  }
  ```

- **Streamable HTTP** — bound to loopback with a bearer token (`xuemint-mcp-http`), and the Studio itself mounts the same MCP handler so a running studio is already connectable.

Pass a project directory and a base revision with each call; the server is stateless by design. From there, an outside agent can plan on the canvas, cut the film, grade it, and render — no mouse required. The motion set is on MCP too: an external client can scaffold a Remotion workspace, write and edit scenes, stage assets and audio, synthesise a score, render stills, render the film, and run `film_inspect` before delivering it — the same loop the **Integration promo** skill drives from inside the app.

## Bring your own key

Xuemint has no account system and no server of its own. You connect a model provider in **Settings → Providers**:

1. Pick a service preset (or Custom for any OpenAI-compatible or Anthropic endpoint).
2. Paste your API key. The endpoint and a sensible first model are filled in for you.
3. Open the chat panel, pick the provider and model, and start directing.

Keys are stored locally in a secrets file readable only by your user account, never written to project files or logs, and never sent anywhere except the provider you chose. The renderer never sees a key.

## Tech stack

| Layer | Technology |
| --- | --- |
| Desktop shell | Electron 44 (hidden frame, theme-synced native controls, sandboxed renderer, chosen projects folder, auto-updates via electron-updater) |
| UI | React 19, TypeScript 5.9, Vite 8, Zustand 5, ten locales with RTL support |
| Schemas & operations | Zod — one typed registry for MCP, chat, and CLI |
| Agent layer | Provider adapters (OpenAI-compatible + Anthropic), streaming tool loop, skills, ACP agents, MCP SDK 1.32 |
| Rendering | FFmpeg (pinned LGPL bundle; `h264_mf` / `libopenh264` on Windows), ASS captions, filtergraph grades & motion |
| Motion graphics | Remotion 4 (bundler + renderer) with bundled OFL typefaces — Instrument Sans, Instrument Serif, JetBrains Mono |
| Server | Node HTTP studio on loopback with token auth, range-served media, render queue |
| Cloud & web | AWS Lambda and GCP Cloud Run render handlers, static browser/wasm editor build |
| Testing | Vitest 3 (unit + jsdom), Playwright (end-to-end + accessibility), real-render and motion-render tests |
| Tooling | pnpm 9 workspaces, electron-builder, esbuild |

## Repository layout

```
packages/
  ui/            React editor: timeline, preview, inspector, canvas, chat, settings, i18n, browser/wasm build
  desktop/       Electron main/preload, window & theme sync, projects folder, updater, bundled FFmpeg, NSIS installer
  studio/        Local HTTP server: projects, assets, renders, chat, providers, plugins, control channel
  agent/         Provider adapters, agent turn loop, prompts, skills, secrets, settings, ACP
  mcp/           MCP server (stdio + Streamable HTTP) and the shared tool surface
  core/          Operation layer, project store, undo log, presets, interchange, three-way merge
  schema/        Zod schemas for the film, the board, audio, color, keyframes, and the wire format
  motion/        Remotion workspace: manifest, scaffold, stills, bridge to the renderer
  render/        FFmpeg filtergraph, encoder selection, captions, effects, tracking, subject isolation, audio analysis, stills, contact sheets, score synthesis, film inspection
  plugins/       Plugin manifests, permissions, catalog, GitHub installs, host, WASM effect sandbox
  cli/           `xuemint` command line over the same operations
  aws-lambda/    AWS Lambda render handler and S3 bundle SDK
  gcp-cloud-run/ Google Cloud Run render service and GCS bundle SDK
skills/        Agent skills (core workflow, CLI, registry, reverse-any-video, style sampling, captions and recuts, audio FX)
translations/  README translations
scripts/       Release staging and render-test scripts
assets/        Brand kit and README screenshots
public/        Preview media and brand identity sources
THIRD_PARTY_NOTICES.md  Third-party attribution and full license texts
```

## Getting started

### Install the Windows build

Download the latest installer from [GitHub Releases](https://github.com/Rehan-nawroz/Xuemint-Studio/releases/latest). It installs per-user (no administrator prompt); setup lets you change the install location and then asks where your projects should live (defaulting to `Videos\Xuemint`). Future releases are offered from inside the app, and an update never touches your projects folder or the films inside it.

If no projects folder was saved yet, the first launch asks once — **Choose folder…**, **Use the default**, or **Quit**. You can change the choice at any time in **Settings → Projects folder**; the app confirms, carries your providers, keys, and agent settings over to the new root without overwriting anything already there, and restarts. Films already on disk stay where they are; the library opens the new folder. Set `XUEMINT_STUDIO_ROOT` to pin the projects root (the Settings control then explains it is fixed by the environment).

**One folder per film.** Each new film is created inside the projects root as `<root>\<film-name>\` — with `project.json`, `assets\`, `out\` renders, `.xuemint\` (chats, board, and undo history), and its own `motion\` workspace when it uses motion graphics.

Windows may show a SmartScreen warning because the current build is not code-signed yet. Choose **More info → Run anyway** if you trust the download.

**Prerequisites:** Node.js ≥ 22 and pnpm 9. Windows is the shipped desktop target; the studio and UI also run in a browser for development, and `pnpm --filter @xuemint/ui build:web` builds the static browser/wasm editor.

```bash
pnpm install
pnpm typecheck        # build every package (tsc -b)
```

### Run the desktop app

```bash
pnpm --filter @xuemint/desktop fetch:ffmpeg   # once: pinned, checksum-verified FFmpeg
pnpm dev:app                                  # build UI + main, launch Electron
```

### Run in a browser (development)

```bash
pnpm --filter @xuemint/studio start   # prints a loopback URL with an access token
pnpm dev:ui                           # Vite dev server, proxies /api to the studio
pnpm --filter @xuemint/ui build:web   # static browser/wasm editor in packages/ui/dist-web
```

### Build the Windows installer

```bash
pnpm --filter @xuemint/desktop build  # UI + main + FFmpeg + electron-builder
```

The installer and unpacked app land in `packages/desktop/release/`.

## Rendering and export

The renderer builds an FFmpeg filtergraph from the project document — trims, speed, fades, transitions, grades, motion, text, stickers, and captions — and encodes with the platform's shippable H.264 encoder (`h264_mf` on Windows, `libopenh264` as fallback; `libx264` is a development override only). Exports support aspect presets (a mismatched film is padded, never stretched), integrated-loudness targets (e.g. `-14` LUFS for a streaming master), poster stills, contact sheets, and SRT/ASS sidecars. Renders run in a cancellable queue with progress events.

Motion graphics render through Remotion (`motion_render`, with `motion_still` for selected frames or timestamps). The score synthesiser (`motion_score`) and film inspector (`film_inspect`) live in `@xuemint/render`, so the in-app agent and an external MCP client share the same code for frame-synced music and cues, decode checks, blank/frozen-frame detection, loudness, true-peak headroom, and contact sheets.

Delivery formats include H.264, H.265, AV1, ProRes, ProRes 4444, DNxHR, WebM, GIF, and PNG/EXR/TIFF/Targa/JPEG sequences; options include alpha, range renders, hardware acceleration, field order, post-render actions, loudness and true-peak targets, and variable-driven templates. Batch and personalisation renders (`xuemint batch`), shared-queue distributed rendering (`xuemint distribute` and `xuemint worker`), and the AWS Lambda (`@xuemint/aws-lambda`) and Google Cloud Run (`@xuemint/gcp-cloud-run`) handlers run the same renderer away from the desktop app. A static browser/wasm build (`pnpm --filter @xuemint/ui build:web`) composites and exports in the browser with local projects and media. See [docs/deploy.md](docs/deploy.md) for deployment notes.

## Quality and testing

The Vitest suite covers **3,146 tests across 399 files** (unit, component, server, MCP, render, motion, and CLI), plus Playwright end-to-end specs with accessibility checks and real-render tests. Some GPU compositing tests require an FFmpeg build with Vulkan filters (`overlay_vulkan`, `blend_vulkan`).

```bash
pnpm typecheck      # types across the workspace
pnpm test           # full Vitest suite
pnpm test:e2e       # Playwright end-to-end (needs FFmpeg on PATH or XUEMINT_FFMPEG)
pnpm test:render    # real render pipeline checks
```

## The demo

This demo drives the same edit two ways — an external agent over MCP, then the in-app chat — from one prompt:

> Make an intense edit on the theme **"THE WORLD IS YOURS"** — the energy of a hustler's anthem: dark, driven, triumphant. Use the video clips as the footage and the audio bed as the song underneath. Cut it hard and fast on the beat. Fade the film in at the top and fade it out at the end, picture and music leaving together. Grade it dark and punchy, give the shots motion so they breathe, and put **"THE WORLD IS YOURS"** on screen like a title card. Make the edit nearly perfect.

**Try it in 60 seconds:**

1. Bring your own key — any provider preset, or a custom endpoint.
2. Load a clip (or a few).
3. Paste the prompt.
4. Send — and watch the agent edit and render a complete film, live.

Or open the composer's `+` menu, pick **Integration promo**, and hand the agent a website URL (or a local product folder), the software to feature, and your direction — it researches the brand, writes a storyboard and shot list, stages what it needs, scores the film, renders it, and inspects it before delivery.

Runs locally · Your key · Your footage · Your film.

## Contributing

Bug reports, feature ideas, documentation fixes, UI work, and code or logic contributions are welcome — start with [CONTRIBUTING.md](CONTRIBUTING.md). Contributors keep copyright in their original work and grant Xuemint Studio a perpetual, worldwide, royalty-free license to use, modify, distribute, and commercially exploit it under the [Contributor License Agreement](CLA.md). Xuemint Studio's base code remains source-available under the EULA, not open source: contributing does not grant commercial rights, redistribution rights, or fork rights in the base code. Please read the CLA before sending a patch.

- [Contributor License Agreement](CLA.md) — royalty-free contribution terms; contributors keep copyright in their original work.
- [Code of Conduct](CODE_OF_CONDUCT.md) — the behaviour we expect in issues, pull requests, and releases.
- [Security policy](SECURITY.md) — report vulnerabilities privately; never in a public issue.
- [Issue templates](https://github.com/Rehan-nawroz/Xuemint-Studio/issues/new/choose) — bug reports and feature requests.
- [Releasing](.github/RELEASING.md) — how pushes to `main` become updates, and how to skip a release.

## License

Xuemint Studio is **source-available under a proprietary End User License Agreement (EULA)** — see [`LICENSE`](LICENSE). It is **not** open-source software.

In short:

- You may **read and study the source**, and **install and run the software for personal, educational, and evaluation use**, free of charge.
- You may **not** redistribute the source or binaries, publish forks, or use the software or its code **commercially** without prior written permission.
- Contributors keep copyright in their original contributions and grant Xuemint Studio a royalty-free license to use, modify, distribute, and commercially exploit them under the [Contributor License Agreement](CLA.md). The base code remains source-available only; contributing does not grant commercial or redistribution rights in it.
- The Xuemint name and logo are not licensed for use on other products.
- Third-party components (Electron, React, FFmpeg, Lucide, …) remain under their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the reference projects and model presets.

For commercial licensing or any permission request, open an issue in this repository. Security issues should follow [SECURITY.md](SECURITY.md) instead of a public issue.

## Third-party notices

[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) lists the third-party projects, reference implementations, and learned model presets that Xuemint Studio draws on, with the full license texts:

- **HyperFrames** — Apache-2.0; reference for the rendering and delivery pipeline, batch and shared-queue distributed render design, audio analysis, captions workflow, skills, lint gate, and share/player design.
- **EffectCraft** — MIT (dual MIT OR Apache-2.0); reference for visual effects, expressions and scripting, the control channel, interchange formats, keyframes, WASM plugins, external helpers, and learned-model pipelines.
- **pyaaf2** — MIT; AAF MetaDictionary and Header/Dictionary property-definition template.
- **FilmCraft CFB / FilmCraft Interchange** — MIT (dual MIT OR Apache-2.0); compound file reader/writer and OMF 2.0 writer.
- **Boltframe AEP parser reference** — MIT; AEP project chunk layout reference.
- **dot-aep** — MIT (dual Apache-2.0 OR MIT); AEP property offsets reference.
- **BM8 learned models** — U^2-Net, MediaPipe Face Mesh / Face Landmarker / BlazeFace, and MobileSAM presets downloaded on demand and not redistributed; Apache-2.0 model weights and the MIT-licensed Acly MobileSAM ONNX export.
- **BM13 cloud render and web build** — design references to HyperFrames' AWS Lambda and Google Cloud Run handlers (Apache-2.0) and the EffectCraft web app (MIT).

The full license texts are reproduced in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Acknowledgements

- [Electron](https://www.electronjs.org/), [React](https://react.dev/), [Vite](https://vite.dev/), [Zustand](https://zustand.docs.pmnd.rs/), [Zod](https://zod.dev/), [Vitest](https://vitest.dev/), [Playwright](https://playwright.dev/) — the foundations.
- [FFmpeg](https://ffmpeg.org/) — the render engine (LGPL bundle, licenses shipped beside the binaries).
- [Remotion](https://www.remotion.dev/) — programmatic video for motion graphics; Instrument Sans, Instrument Serif, and JetBrains Mono ship under the SIL Open Font License.
- [Lucide](https://lucide.dev/) — royalty-free icons (ISC license), alongside our custom set.
- [Model Context Protocol](https://modelcontextprotocol.io/) — the open tool surface external agents connect through.
- [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) — attribution and license texts for the reference implementations and learned model presets listed above.

<p align="center">
  <img src="assets/brand/xuemint-sprite-badge-512.png" alt="" width="48" /><br/>
  <sub>Xuemint Studio — minted, not templated.</sub>
</p>