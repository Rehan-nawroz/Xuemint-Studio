# Security Policy

## Supported versions

Fixes ship in the latest release on the [Releases page](https://github.com/Rehan-nawroz/Xuemint-Studio/releases/latest). Because every app change is auto-released as the next patch, please reproduce issues against the newest version before reporting — an update is usually already available.

| Version | Supported |
| --- | --- |
| Latest `0.2.x` release | ✅ |
| Older releases | ❌ — update first |

## Reporting a vulnerability

**Please do not report security problems in public issues, discussions, or pull requests.**

Use GitHub's private vulnerability reporting on this repository:

1. Open the **Security** tab → **Advisories** → **Report a vulnerability**  
   (direct link: <https://github.com/Rehan-nawroz/Xuemint-Studio/security/advisories/new>)
2. Describe the issue, the affected version (**Settings → About**), your Windows version, and the steps to reproduce it.

If you cannot use GitHub Advisories, email the maintainer at **rehan.ali45640@gmail.com** with "Security" in the subject.

Please include, where you can:

- What an attacker could do (impact) and who would need to be involved
- Exact reproduction steps or a minimal proof of concept
- Relevant logs or screenshots — **with API keys, tokens, file paths, and private footage removed**

Never send real API keys or credentials. If you think a key was exposed, rotate it with your provider first.

## What happens next

- You'll get an acknowledgement within a few days and an assessment of severity and next steps.
- Valid reports are fixed and shipped in the next release; we'll coordinate disclosure with you and credit you in the release notes unless you prefer otherwise.
- Please give us a reasonable window to ship a fix before publishing details.

## Scope

In scope:

- The desktop app (`packages/desktop`) — Electron main/preload, IPC bridge, updater, installer
- The local Studio server (`packages/studio`) — API routes, token auth, URL fetching and SSRF protections (`net/guard.ts`), file access, provider settings, secrets storage
- The MCP server (`packages/mcp`) — stdio and Streamable HTTP transports, tool input validation
- The agent and plugin system (`packages/agent`, `packages/plugins`) — plugin permissions and access review, prompt/tool boundary, approval gates
- Path and file handling in projects, assets, renders, motion staging, and the CLI
- Release artifacts — installer, `latest.yml`, checksums

Out of scope:

- Problems that require a malicious local user or administrator who already controls the machine or the user's account
- Unsigned-build warnings from Windows SmartScreen (code signing is not in place yet; builds are unsigned by design)
- Vulnerabilities in third-party providers and models the user chooses to connect, or in third-party components under their own licenses
- Missing hardening that has no realistic impact, or reports produced only by automated scanners without a concrete scenario

## Handling of user data

Xuemint Studio runs locally by design: projects live in the folder you choose, and API keys are stored on your machine, not sent anywhere except the provider you selected. Anything that would break that boundary — for example a way to make the server fetch an internal address, a path escape out of a project folder, or a way to leak keys to another host — is treated as a serious issue.
