# Releasing Xuemint Studio

The Windows installer is built and published from a version tag. The app checks GitHub Releases for updates and offers the new version from its **Help → Check for updates…** menu.

## Cut a release

1. Bump the desktop version:

   ```powershell
   # edit packages/desktop/package.json
   # 0.1.0 -> 0.1.1 for a fix, 0.2.0 for features
   ```

2. Commit and push the version:

   ```powershell
   git add packages/desktop/package.json
   git commit -m "release: v0.1.1"
   git push origin main
   ```

3. Tag the same version and push the tag:

   ```powershell
   git tag v0.1.1
   git push origin v0.1.1
   ```

The `Release` workflow then:

- installs dependencies with the frozen lockfile
- runs typecheck and the full test suite
- checks that the tag matches `packages/desktop/package.json`
- builds the NSIS installer with the bundled FFmpeg
- publishes the installer, blockmap, and `latest.yml` to GitHub Releases
- attaches `SHA256SUMS.txt`

## Publish manually

If the workflow is unavailable, build locally and upload the same files:

```powershell
pnpm --filter @xuemint/desktop build:win
gh release create v0.1.1 `
  "packages/desktop/release/Xuemint-Studio-Setup-0.1.1-x64.exe" `
  "packages/desktop/release/Xuemint-Studio-Setup-0.1.1-x64.exe.blockmap" `
  "packages/desktop/release/latest.yml" `
  --title "Xuemint Studio v0.1.1" `
  --notes "Release notes" `
  --latest
```

`latest.yml` must be attached to the published (non-draft) release, or installed apps will not see the update.

## Updating users

Installed apps check for updates shortly after launch and every four hours. The updater downloads the new installer in the background, verifies it against the SHA-512 in `latest.yml`, and offers **Restart and install**. User projects live in `Videos/Xuemint` and are not touched by an update.

The build is currently unsigned, so Windows may show a SmartScreen warning. Code signing can be added later with `CSC_LINK` and `CSC_KEY_PASSWORD` in the release workflow.
