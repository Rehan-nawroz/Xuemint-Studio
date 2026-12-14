# Releasing Xuemint Studio

Desktop builds update themselves from GitHub Releases. The app checks for a newer
release shortly after launch and once an hour, and the title bar grows an update
button as soon as one exists. The same state is shown in **Settings → About** and
**Help → About**.

## Automatic releases

Push to `main` and the `Auto release` workflow ships the change:

1. It reads the newest `v*` tag and the desktop version, then takes the next patch
   version (`0.2.0` → `0.2.1`).
2. It writes that version into `packages/desktop/package.json` **for the build
   only**; the file is not committed back.
3. It runs `pnpm typecheck` and `pnpm test`, fetches the locked FFmpeg bundle, and
   builds the NSIS installer.
4. It publishes the installer, blockmap, `latest.yml`, and `SHA256SUMS.txt` to a
   new GitHub Release, which is what installed apps download.

The build itself runs `electron-builder --publish never`; the workflow then creates the
release once with `gh release create --latest`. electron-builder's own GitHub publisher
races itself and creates two releases for the same tag, so it is not used in CI.

Notes:

- The test suite encodes scratch clips with `libx264`, so the workflow installs a
  GPL FFmpeg on the runner before `pnpm test`. The FFmpeg that ships inside the app is
  the locked LGPL bundle (`h264_mf` / `libopenh264`) and is fetched after the tests,
  next to the build.
- The FFmpeg bundle is fetched by `packages/desktop/scripts/fetch-ffmpeg.mjs` from
  `packages/desktop/ffmpeg.lock.json`. Windows and Linux use FFmpeg-Builds' rolling
  `latest` release, because the publisher prunes dated autobuilds after a few days and
  a pinned URL eventually 404s every build. The lock names the publisher's
  `checksums.sha256` for that release and the fetcher verifies the downloaded archive
  against it; the macOS entry is still a dated archive with its own `archiveSha256`.
  Run it by hand with `pnpm --filter @xuemint/desktop fetch:ffmpeg --check` to verify an
  existing bundle, or with `--force` to download it again.
- Only app changes trigger a release. Markdown, `docs/`, and `.github/` edits are
  ignored by the workflow. A release's notes live in `.github/releases/<tag>.md` and
  are read from the same commit as the build, so ship them with the app change.
- Add `[skip release]` to a commit message to push to `main` without publishing.
- The GitHub repository is public, so installed apps download updates without a
  token. If it ever becomes private, the updater needs an embedded token and that
  token is extractable from the app — prefer keeping releases public.
- Builds are unsigned, so Windows SmartScreen may warn on the first install. Code
  signing can be added later with `CSC_LINK` and `CSC_KEY_PASSWORD`.

## Deliberate major or minor releases

Patch versions are automatic. For a feature or breaking release, bump the version
by hand, commit it, and push a matching tag:

```powershell
# edit packages/desktop/package.json: 0.2.3 -> 0.3.0
git add packages/desktop/package.json
git commit -m "release: v0.3.0"
git push origin main
git tag v0.3.0
git push origin v0.3.0
```

The `Release` workflow then verifies the tag matches the package version, runs the
tests, and publishes that exact version. The next automatic release continues from
`v0.3.1`.

Both workflows read `.github/releases/<tag>.md` when it exists and pass it to
`gh release create --notes-file`, so the release page reads as a real changelog. Write
the notes with the version, then ship them with the tag. `docs/` is ignored by git, so
the notes live under `.github/`.

## Publish manually

If the workflow is unavailable, build locally and upload the same files:

```powershell
pnpm --filter @xuemint/desktop build:win
gh release create v0.2.1 `
  "packages/desktop/release/Xuemint-Studio-Setup-0.2.1-x64.exe" `
  "packages/desktop/release/Xuemint-Studio-Setup-0.2.1-x64.exe.blockmap" `
  "packages/desktop/release/latest.yml" `
  --title "Xuemint Studio v0.2.1" `
  --notes "Release notes" `
  --latest
```

`latest.yml` must be attached to the published (non-draft) release, or installed
apps will not see the update.

## What users see

- **Title bar** — `Update to v0.2.1` while a release is waiting, a progress pill
  while it downloads, then `Restart to update`. The restart confirmation is the
  only dialog; everything else is in the app.
- **Settings → About** — the running version, the platform, the update status, and
  a `Check for updates` button.
- **Help → Check for updates…** — a menu check that still reports "up to date" and
  connection failures with a native dialog.

User projects live in `Videos/Xuemint` and are not touched by an update. The
updater verifies the installer against the SHA-512 in `latest.yml` before it runs.
