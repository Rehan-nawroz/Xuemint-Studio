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
  <img src="https://img.shields.io/badge/tests-906_passing-brightgreen" alt="Tests: 906 passing" />
  <img src="https://img.shields.io/badge/Electron-44-47848F?logo=electron&logoColor=white" alt="Electron 44" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white" alt="TypeScript 5.9" />
  <img src="https://img.shields.io/badge/Node-%E2%89%A522-339933?logo=node.js&logoColor=white" alt="Node 22 or newer" />
  <img src="https://img.shields.io/badge/pnpm-9-F69220?logo=pnpm&logoColor=white" alt="pnpm 9" />
  <img src="https://img.shields.io/badge/platform-Windows-0078D6?logo=windows&logoColor=white" alt="Platform: Windows" />
</p>

<p align="center">
  <img src="assets/screenshots/editor.png" alt="Xuemint Studio editor: live preview, inspector, and a multi-track timeline" width="100%" />
</p>

---

Xuemint Studio is a desktop video editor — timeline, live preview, tracks, effects, filters, captions, and a real renderer that exports finished video — where **every editing action is also a tool an AI agent can call**. The agent doesn't click around a screen. It plans a cut, places clips, grades the picture, drops in a title, and renders, through a clean, revision-checked set of operations it can verify as it goes.

It was built for **DevFest Pakistan 2026 Buildathon — *Agents of Change***, and it runs entirely on your machine: your key, your footage, your film.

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
- [License](#license)
- [Acknowledgements](#acknowledgements)

## Why we built it

Open any editing timeline today and you'll see the same thing: someone dragging clips frame by frame, hunting for the beat, tweaking a grade by eye. Video editing is powerful — but it's slow, manual, and expensive, and it only gets harder the moment you want a polished, finished film.

So we rebuilt that process around an agent. Not a toy, not a wrapper: a working editor where the agent does the editing and you stay the director. One sentence in, a finished film out — and every step the agent takes is visible, revision-checked, and undoable.

That is our answer to *Agents of Change*: take something slow, manual, and expensive, and let an agent actually do the work.

## What you can do

- **Edit for real.** Multi-track timeline, live preview, clip trimming/splitting/slipping, transitions, fades, keyframed motion, text layers, captions, and a full inspector.
- **Direct an agent in chat.** The built-in **Xuemint Editor** persona lives in the chat panel: streamed replies, human-labelled tool steps, a live "what it's doing right now" status, approvals for risky operations, and an honest summary of what changed.
- **Let outside agents drive.** A first-class MCP server (stdio and Streamable HTTP) exposes the same operations to any MCP-capable agent host.
- **Plan on a canvas.** A node board for notes, shots, image prompts, voice lines, links, and media — with wires, inline editing, and drag-and-drop attachment. Agents can read and write the board too.
- **Use a creative catalog.** Text looks, stickers, picture effects, film grades, caption styles, and whole-film templates — the same catalog in the panel and in the agent's `preset_apply` tool, so they can never drift.
- **Bring your own key.** Plug-and-play presets for OpenAI, Anthropic, Google Gemini, Groq, OpenRouter, Mistral, DeepSeek, xAI, Together, Fireworks, Cerebras, or any custom OpenAI-compatible/Anthropic endpoint. Keys stay local.
- **Render and export.** A real FFmpeg pipeline exports finished MP4s (with loudness targets and aspect presets), poster stills, and subtitle sidecars.
- **Make motion graphics.** Remotion compositions live inside the project; the agent writes the scene, renders it, and the finished clip joins the timeline like any other source.
- **Extend it.** A permissioned plugin system with a catalog, GitHub installs pinned to a commit, and per-plugin access review.
- **Work your way.** Dark and light themes, keyboard shortcuts throughout, cloud-drive and stock-media imports, and a CLI that speaks the same operations.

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

### Your key, your model

Pick a service, paste a key, done — the endpoint and a sensible first model are filled in. Models are fetched live from the provider; the chat sends your chosen provider and model with every turn.

![Settings showing the plug-and-play provider presets](assets/screenshots/settings-providers.png)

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
| `motion_init` | Start a Remotion motion-graphics workspace in the project, with starter compositions to copy. |
| `motion_write` | Write one motion-graphics composition: its scene source and its place in the manifest. |
| `motion_list` | List the motion-graphics compositions: ids, sizes, lengths, and whether the source is there. |
| `motion_render` | Render a composition to MP4, import it as an asset, and put it on the timeline. |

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

Pass a project directory and a base revision with each call; the server is stateless by design. From there, an outside agent can plan on the canvas, cut the film, grade it, and render — no mouse required.

## Bring your own key

Xuemint has no account system and no server of its own. You connect a model provider in **Settings → Providers**:

1. Pick a service preset (or Custom for any OpenAI-compatible or Anthropic endpoint).
2. Paste your API key. The endpoint and a sensible first model are filled in for you.
3. Open the chat panel, pick the provider and model, and start directing.

Keys are stored locally in a secrets file readable only by your user account, never written to project files or logs, and never sent anywhere except the provider you chose. The renderer never sees a key.

## Tech stack

| Layer | Technology |
| --- | --- |
| Desktop shell | Electron 44 (hidden frame, theme-synced native controls, sandboxed renderer) |
| UI | React 19, TypeScript 5.9, Vite 8, Zustand 5 |
| Schemas & operations | Zod — one typed registry for MCP, chat, and CLI |
| Agent layer | Provider adapters (OpenAI-compatible + Anthropic), streaming tool loop, MCP SDK 1.32 |
| Rendering | FFmpeg (pinned LGPL bundle; `h264_mf` / `libopenh264` on Windows), ASS captions, filtergraph grades & motion |
| Server | Node HTTP studio on loopback with token auth, range-served media, render queue |
| Testing | Vitest 3 (unit + jsdom), Playwright (end-to-end + accessibility), real-render tests |
| Tooling | pnpm 9 workspaces, electron-builder, esbuild |

## Repository layout

```
packages/
  ui/        React editor: timeline, preview, inspector, canvas, chat, settings
  desktop/   Electron main/preload, window & theme sync, bundled FFmpeg, installer
  studio/    Local HTTP server: projects, assets, renders, chat, providers, plugins
  agent/     Provider adapters, agent turn loop, prompts, secrets, settings
  mcp/       MCP server (stdio + Streamable HTTP) and the shared tool surface
  core/      Operation layer, project store, undo log, presets, three-way merge
  schema/    Zod schemas for the film, the board, and the wire format
  render/    FFmpeg filtergraph, encoder selection, captions, stills, contact sheets
  plugins/   Plugin manifests, permissions, catalog, GitHub installs, host
  cli/       `xuemint` command line over the same operations
assets/      Brand kit and README screenshots
public/      Preview media and brand identity sources
```

## Getting started

### Install the Windows build

Download the latest installer from [GitHub Releases](https://github.com/Rehan-nawroz/Xuemint-Studio/releases/latest). It installs per-user (no administrator prompt), and future releases are offered from inside the app.

Windows may show a SmartScreen warning because the current build is not code-signed yet. Choose **More info → Run anyway** if you trust the download.

**Prerequisites:** Node.js ≥ 22 and pnpm 9. Windows is the shipped desktop target; the studio and UI also run in a browser for development.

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
```

### Build the Windows installer

```bash
pnpm --filter @xuemint/desktop build  # UI + main + FFmpeg + electron-builder
```

The installer and unpacked app land in `packages/desktop/release/`.

## Rendering and export

The renderer builds an FFmpeg filtergraph from the project document — trims, speed, fades, transitions, grades, motion, text, stickers, and captions — and encodes with the platform's shippable H.264 encoder (`h264_mf` on Windows, `libopenh264` as fallback; `libx264` is a development override only). Exports support aspect presets (a mismatched film is padded, never stretched), integrated-loudness targets (e.g. `-14` LUFS for a streaming master), poster stills, contact sheets, and SRT/ASS sidecars. Renders run in a cancellable queue with progress events.

## Quality and testing

The whole suite runs green: **906 tests across 141 files** (unit, component, server, MCP, render, and CLI), plus Playwright end-to-end specs with accessibility checks and real-render tests.

```bash
pnpm typecheck      # types across the workspace
pnpm test           # full Vitest suite
pnpm test:e2e       # Playwright end-to-end (needs FFmpeg on PATH or XUEMINT_FFMPEG)
pnpm test:render    # real render pipeline checks
```

## The demo

The Buildathon demo drives the same edit two ways — an external agent over MCP, then the in-app chat — from one prompt:

> Make an intense edit on the theme **"THE WORLD IS YOURS"** — the energy of a hustler's anthem: dark, driven, triumphant. Use the video clips as the footage and the audio bed as the song underneath. Cut it hard and fast on the beat. Fade the film in at the top and fade it out at the end, picture and music leaving together. Grade it dark and punchy, give the shots motion so they breathe, and put **"THE WORLD IS YOURS"** on screen like a title card. Make the edit nearly perfect.

**Try it in 60 seconds:**

1. Bring your own key — any provider preset, or a custom endpoint.
2. Load a clip (or a few).
3. Paste the prompt.
4. Send — and watch the agent edit and render a complete film, live.

Runs locally · Your key · Your footage · Your film.

## License

Xuemint Studio is **source-available under a proprietary End User License Agreement (EULA)** — see [`LICENSE`](LICENSE). It is **not** open-source software.

In short:

- You may **read and study the source**, and **install and run the software for personal, educational, and evaluation use**, free of charge.
- You may **not** redistribute the source or binaries, publish forks, or use the software or its code **commercially** without prior written permission.
- The Xuemint name and logo are not licensed for use on other products.
- Third-party components (Electron, React, FFmpeg, Lucide, …) remain under their own licenses.

For commercial licensing or any permission request, open an issue in this repository.

## Acknowledgements

- [Electron](https://www.electronjs.org/), [React](https://react.dev/), [Vite](https://vite.dev/), [Zustand](https://zustand.docs.pmnd.rs/), [Zod](https://zod.dev/), [Vitest](https://vitest.dev/), [Playwright](https://playwright.dev/) — the foundations.
- [FFmpeg](https://ffmpeg.org/) — the render engine (LGPL bundle, licenses shipped beside the binaries).
- [Lucide](https://lucide.dev/) — royalty-free icons (ISC license), alongside our custom set.
- [Model Context Protocol](https://modelcontextprotocol.io/) — the open tool surface external agents connect through.

<p align="center">
  <img src="assets/brand/xuemint-sprite-badge-512.png" alt="" width="48" /><br/>
  <sub>Xuemint Studio — minted, not templated.</sub>
</p>