# Contributing to Xuemint Studio

Thanks for taking the time to help. Xuemint Studio is a desktop video editor where an AI agent does the editing and the person stays the director.

## First, the license

Xuemint Studio's base code is **source-available under the [Xuemint End User License Agreement](LICENSE) — not open source**. You are welcome to read and study the source and to run the app for personal, educational, and evaluation use. You may not redistribute the source or binaries, publish forks, or use the base code commercially without written permission. The EULA continues to govern your use of Xuemint Studio, and contributing does not change that or grant You any commercial rights in the base code.

Feedback and bug reports are welcome under the EULA (section 6).

## Contributor License Agreement

You can contribute code, UI, logic, documentation, translations, tests, designs, and other improvements under the [Xuemint Studio Contributor License Agreement](CLA.md) ("CLA"). By submitting a Contribution — for example, by opening a pull request or sending a patch — You agree to the CLA. In short:

- **You keep your copyright.** Your original Contribution stays Yours; Xuemint Studio does not take ownership of it.
- **You grant a royalty-free license.** You give Xuemint Studio a perpetual, irrevocable, worldwide, non-exclusive, royalty-free, transferable, and sublicensable license to use, modify, distribute, and commercially exploit Your Contribution as part of Xuemint Studio and related products, including under the EULA and commercial licenses.
- **You confirm You have the right to contribute.** Your Contribution is Your original work (or You have permission to submit it), does not knowingly infringe third-party rights, and contains no secrets, malicious code, or undisclosed third-party material.
- **No payment is owed.** Contributions are voluntary and royalty-free; there is no fee, royalty, or other compensation for them.
- **The base code stays source-available.** Contributing does not give You or anyone else the right to use the base code commercially, redistribute it, or publish forks outside the EULA.

Please read the full [CLA.md](CLA.md) before submitting. If You do not agree to the CLA, please do not submit a Contribution. Submitting a pull request or patch under these terms is how You accept the CLA for ordinary Contributions; Xuemint Studio may ask for additional written confirmation for larger Contributions or Contributions made on behalf of an organization. You can still open an issue (or email the maintainer) to discuss a change *before* writing a large patch. Small documentation fixes and typo corrections are welcome under the same terms.

## Ways to help

- **Improve the app** — UI, logic, rendering, tools, tests, documentation, and fixes under the CLA above.
- **Report a bug** — use the [bug report form](https://github.com/Rehan-nawroz/Xuemint-Studio/issues/new/choose). Include your app version (**Settings → About**), Windows version, exact steps, and what you expected to happen.
- **Suggest a feature** — use the feature request form and describe the problem you are trying to solve, not only the solution.
- **Report a security issue privately** — follow [SECURITY.md](SECURITY.md). Never open a public issue for a vulnerability.
- **Improve the docs** — README fixes, clearer setup notes, translations of the docs.
- **Help with translations** — the UI ships in ten languages (en, zh, es, ru, ar, hi, pt, fr, de, ja); Arabic is right-to-left. Translation fixes are reviewed like code.

Please follow the [Code of Conduct](CODE_OF_CONDUCT.md) in every community space.

> **Never paste secrets or private footage into an issue or pull request.** That includes API keys, `.env` files, `secrets.json`, chat logs, access tokens, and personal videos. Scrub logs and screenshots before posting.

## Development setup

**Prerequisites:** Node.js ≥ 22 and pnpm 9 (`pnpm@9.15.9` is pinned in `package.json`). Windows x64 is the shipped desktop target; the studio server and UI also run in a browser for development.

```bash
pnpm install
pnpm typecheck        # tsc -b across every package
pnpm test             # full Vitest suite
```

Run the app:

```bash
pnpm --filter @xuemint/desktop fetch:ffmpeg   # once: pinned, checksum-verified FFmpeg bundle
pnpm dev:app                                  # build UI + main, launch Electron
```

Run in a browser instead:

```bash
pnpm --filter @xuemint/studio start   # prints a loopback URL with an access token
pnpm dev:ui                           # Vite dev server, proxies /api to the studio
```

Other checks:

```bash
pnpm exec vitest run packages/core/test        # one area
pnpm test:render                               # real FFmpeg render pipeline checks
pnpm test:motion:e2e                           # Remotion scaffold/render checks
pnpm test:e2e                                  # Playwright UI end-to-end
pnpm --filter @xuemint/desktop build           # Windows installer (NSIS)
```

The test suite encodes scratch clips with `libx264`; the FFmpeg bundled inside the app is the locked LGPL build (`h264_mf` / `libopenh264`). `libx264` is a development override only — don't make it a runtime requirement.

## How the code is organised

| Package | What lives there |
| --- | --- |
| `packages/core` | Operation layer, project store, undo log, presets, three-way merge |
| `packages/schema` | Zod schemas for the film, the board, and the wire format |
| `packages/studio` | Local HTTP server: projects, assets, renders, chat, providers, plugins |
| `packages/agent` | Provider adapters, agent turn loop, prompts, skills, secrets, settings, ACP |
| `packages/ui` | React editor: timeline, preview, inspector, canvas, chat, settings, i18n |
| `packages/desktop` | Electron main/preload, projects folder, updater, bundled FFmpeg, installer |
| `packages/mcp` | MCP server (stdio + Streamable HTTP) and the shared tool surface |
| `packages/motion` | Remotion workspace: manifest, scaffold, stills, bridge to the renderer |
| `packages/render` | FFmpeg filtergraph, encoder choice, captions, stills, score synthesis, film inspection |
| `packages/plugins` | Plugin manifests, permissions, catalog, GitHub installs, host |
| `packages/cli` | `xuemint` command line over the same operations |

## Coding conventions

- **Every change goes through the operation layer.** Whether it comes from the UI, chat, MCP, or CLI, it validates input, checks revisions, writes the undo log, and notifies the UI in `packages/core`. Entry points are thin adapters.
- **Add tests.** Put them in the package's `test/` directory and run the targeted file while iterating. If you add or rename an MCP tool, update the tool-count assertions in `packages/mcp/test/http.test.ts` and the tool list in `packages/mcp/test/tools.test.ts`.
- **Translate every new UI string.** Add it to all ten locale files in `packages/ui/src/i18n/locales/` with identical placeholders — keys are type-checked.
- **Use theme tokens, not hard-coded colours**, in the UI (`packages/ui/src/styles/tokens.css`), and keep dark and light themes working.
- **Keep secrets out of the repo.** Keys are stored locally in the user's projects folder — never committed, never logged, never sent anywhere except the provider the user chose.
- **Don't commit build output or scratch files.** `tmp/` is for local experiments and is gitignored.
- **Stay TypeScript-strict and dependency-light.** `pnpm typecheck` must pass before a change is ready.

## Commits, pull requests, and releases

- Keep pull requests focused; describe **what changed and why**, and list which checks you ran.
- Pushing to `main` **automatically ships a release**: the `Auto release` workflow bumps the patch version, builds the Windows installer, and publishes it. README/release-note edits are ignored when the commit only touches `*.md`, `docs/`, and `.github/`. For any other docs-only or assets-only push, add **`[skip release]`** to the commit message.
- Release notes live in `.github/releases/<tag>.md`. See [.github/RELEASING.md](.github/RELEASING.md) for the full process, including deliberate major/minor releases.

## Questions

Open an issue, or email the maintainer at **rehan.ali45640@gmail.com**. For questions about the [CLA](CLA.md), contribution terms, commercial licensing, or permission requests, open an issue in this repository.
