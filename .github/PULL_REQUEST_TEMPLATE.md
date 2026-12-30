## What changed

<!-- A short description of the change and why it is needed. Link the issue it fixes: "Fixes #123". -->

## How it was tested

<!-- Commands you ran and what you checked by hand. -->

- [ ] `pnpm typecheck`
- [ ] `pnpm test` (or the relevant targeted test files — list them)
- [ ] Checked the UI in dark and light themes (if UI changed)

## Checklist

- [ ] I read [CONTRIBUTING.md](../CONTRIBUTING.md) and agree to the [Contributor License Agreement](../CLA.md). I understand that Xuemint Studio's base code is source-available under the **EULA** (not open source), that I keep copyright in my original contribution while granting Xuemint Studio a royalty-free license to use it, and that I may not commercially use or redistribute the base code outside the EULA.
- [ ] Every new UI string is added to all ten locale files with matching placeholders (if UI changed).
- [ ] Every edit goes through the operation layer and returns the current `revision` (if the operation layer / tools changed).
- [ ] Tests were added or updated for the change, including MCP tool-count assertions if a tool was added or renamed.
- [ ] No API keys, tokens, `secrets.json`, `.env` files, private footage, or chat logs are included.
- [ ] Docs / README are updated where behaviour changed.
- [ ] No build output or `tmp/` scratch files are included.

## Notes for reviewers

<!-- Anything reviewers should pay special attention to, follow-ups, or open questions. -->
