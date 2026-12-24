#!/usr/bin/env node
/*
 * Fetch one LGPL ffmpeg bundle, verify the archive and the extracted
 * binaries, and place ffmpeg, ffprobe and their licence beside the app.
 * Run `node scripts/fetch-ffmpeg.mjs --check` to verify an existing bundle.
 *
 * The lock may point at a publisher's rolling "latest" release: FFmpeg-Builds
 * prunes its dated autobuilds after a few days, so a pinned URL eventually 404s
 * every build. Instead of pinning an archive hash, the lock names the publisher's
 * checksum file for the same release and verifies the download against it.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFile, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const lockPath = join(desktop, 'ffmpeg.lock.json');

function option(args, name, fallback) {
  const index = args.indexOf(name);
  return index < 0 ? fallback : args[index + 1];
}

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  process.stdout.write('usage: node scripts/fetch-ffmpeg.mjs [--platform win32|darwin|linux] [--arch x64|arm64] [--check] [--force] [--update-lock]\n');
  process.exit(0);
}

const platform = option(args, '--platform', process.platform);
const arch = option(args, '--arch', process.arch);
const key = `${platform}-${arch}`;
const check = args.includes('--check');
const force = args.includes('--force');
const updateLock = args.includes('--update-lock');
const doc = JSON.parse(await readFile(lockPath, 'utf8'));
const lock = doc.platforms[key];
if (lock === undefined) {
  process.stderr.write(`No locked ffmpeg bundle for ${key}.\n`);
  process.exit(2);
}

const dest = join(desktop, 'resources', 'ffmpeg', key);

function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await walk(path));
    else out.push(path);
  }
  return out;
}

/** Every filter the render graph names; a bundle without one breaks a feature silently. */
const REQUIRED_FILTERS = [
  'lutrgb', 'hue', 'colorbalance', 'subtitles', 'overlay', 'fade', 'tpad', 'color',
  'scale', 'pad', 'setsar', 'format', 'trim', 'setpts', 'crop', 'rotate',
  'colorchannelmixer', 'tile', 'atempo', 'volume', 'afade', 'amix', 'adelay',
  'apad', 'atrim', 'loudnorm', 'alimiter', 'asoftclip', 'compand',
  'lut3d', 'vignette', 'noise', 'gblur', 'unsharp', 'blend',
];

async function verifyDir() {
  for (const binary of lock.binaries) {
    const path = join(dest, binary.name);
    let bytes;
    try {
      bytes = await readFile(path);
    } catch {
      throw new Error(`Missing ${binary.name} in ${dest}; run without --check to fetch it.`);
    }
    /* A rolling release rebuilds its binaries, so a recorded hash is optional. */
    if (typeof binary.sha256 === 'string' && binary.sha256 !== '') {
      const actual = digest(bytes);
      if (actual !== binary.sha256) {
        throw new Error(`${binary.name} has ${actual}, expected ${binary.sha256}.`);
      }
    }
  }
  /* Only a binary this machine can run can be asked what it carries. */
  if (platform === process.platform) {
    const executable = join(dest, lock.binaries[0].name);
    const listing = execFileSync(executable, ['-hide_banner', '-filters'], { encoding: 'utf8' });
    const missing = REQUIRED_FILTERS.filter((name) => !new RegExp(`^\\s*\\S+\\s+${name}\\s`, 'm').test(listing));
    if (missing.length > 0) {
      throw new Error(`This ffmpeg bundle is missing ${missing.join(', ')}; the render graph needs them.`);
    }
  }
  process.stdout.write(`verified ${key} at ${dest}\n`);
}

/** Download with a couple of retries: a runner's first request to GitHub occasionally fails. */
async function download(url) {
  const attempts = 3;
  let lastError = '';
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetch(url, { redirect: 'follow' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      if (attempt < attempts) await new Promise((done) => setTimeout(done, attempt * 1500));
    }
  }
  throw new Error(`${url} could not be downloaded (${lastError}).`);
}

/** Read a sha256sum-style file into { "archive.zip": "<hash>" }. */
function checksumsFrom(text) {
  const table = new Map();
  for (const line of text.split('\n')) {
    const match = line.trim().match(/^([0-9a-f]{64})\s+\*?(.+)$/i);
    if (match !== null) table.set(basename(match[2].trim()), match[1].toLowerCase());
  }
  return table;
}

/**
 * The expected archive hash: the lock's own hash when the bundle is pinned,
 * otherwise this file's row in the publisher's checksum list. Null when the
 * lock names neither.
 */
async function archiveDigest() {
  if (typeof lock.archiveSha256 === 'string' && lock.archiveSha256 !== '') return lock.archiveSha256;
  if (typeof lock.checksumsUrl !== 'string' || lock.checksumsUrl === '') return null;
  const name = basename(new URL(lock.url).pathname);
  const table = checksumsFrom((await download(lock.checksumsUrl)).toString('utf8'));
  const hash = table.get(name);
  if (hash === undefined) throw new Error(`${lock.checksumsUrl} lists no entry for ${name}.`);
  return hash;
}

if (check) {
  await verifyDir();
  process.exit(0);
}

if (!force && await readdir(dest).catch(() => null) !== null) {
  try {
    await verifyDir();
    process.exit(0);
  } catch {
    process.stderr.write(`${dest} already exists but does not match the lock; use --force.\n`);
    process.exit(2);
  }
}

const work = await mkdtemp(join(tmpdir(), 'xuemint-ffmpeg-'));
try {
  process.stdout.write(`fetching ${lock.url}\n`);
  const archive = await download(lock.url);
  const actualArchive = digest(archive);
  let expectedArchive = await archiveDigest();
  if (expectedArchive !== null && actualArchive !== expectedArchive) {
    /* A rolling release can be promoted between our two downloads; read the
       checksum list again before calling the archive wrong. */
    expectedArchive = await archiveDigest();
    if (expectedArchive !== null && actualArchive !== expectedArchive) {
      throw new Error(`Archive has ${actualArchive}, expected ${expectedArchive}.`);
    }
  }
  if (expectedArchive === null) {
    process.stdout.write(`warning: no published checksum for ${basename(lock.url)}\n`);
    if (updateLock) lock.archiveSha256 = actualArchive;
  }
  const archiveName = lock.url.endsWith('.zip') ? 'bundle.zip' : 'bundle';
  const archivePath = join(work, archiveName);
  await writeFile(archivePath, archive);
  const extract = join(work, 'extract');
  /* bsdtar reads zip and ships with Windows and macOS; GNU tar needs unzip for it.
     Paths stay relative because bsdtar reads `C:\...` as a remote host. */
  const windowsPowerShell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const attempts = [
    ['tar', ['-xf', archiveName, '-C', 'extract']],
    ['unzip', ['-oq', archiveName, '-d', 'extract']],
  ];
  if (lock.url.endsWith('.zip') && platform === 'win32') {
    /* Full path, because `powershell.exe` on a runner can resolve to pwsh 7,
       whose Expand-Archive throws on this archive and still exits 0. */
    attempts.push([windowsPowerShell, ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath '${archiveName}' -DestinationPath 'extract' -Force`]]);
  }
  const failures = [];
  for (const [command, argv] of attempts) {
    await rm(extract, { recursive: true, force: true });
    await mkdir(extract, { recursive: true });
    try {
      execFileSync(command, argv, { cwd: work, stdio: 'inherit' });
    } catch (error) {
      failures.push(`${command} exited ${error.status ?? error.code ?? 'with an error'}`);
      continue;
    }
    /* Expand-Archive can report errors without failing the process. */
    if ((await walk(extract)).length > 0) break;
    failures.push(`${command} produced no files`);
  }
  const files = await walk(extract);
  if (files.length === 0) throw new Error(`Could not extract ${archiveName}: ${failures.join('; ')}.`);
  const found = [];
  for (const binary of lock.binaries) {
    const hit = files.find((file) => basename(file) === basename(binary.name));
    if (hit === undefined) throw new Error(`${binary.name} is not in the archive.`);
    const bytes = await readFile(hit);
    const actual = digest(bytes);
    if (updateLock) binary.sha256 = actual;
    else if (typeof binary.sha256 === 'string' && binary.sha256 !== '' && actual !== binary.sha256) {
      throw new Error(`${binary.name} has ${actual}, expected ${binary.sha256}; rerun with --update-lock if this is a new pinned build.`);
    }
    found.push(hit);
  }
  await rm(dest, { recursive: true, force: true });
  await mkdir(join(dest, 'bin'), { recursive: true });
  for (const file of found) await copyFile(file, join(dest, 'bin', basename(file)));
  const root = dirname(dirname(found[0]));
  if (platform === 'darwin') await cp(join(root, 'lib'), join(dest, 'lib'), { recursive: true });
  const licenses = files.filter((file) => /^(LICENSE|COPYING)/i.test(basename(file)));
  await mkdir(join(dest, 'licenses'), { recursive: true });
  for (const file of licenses) await copyFile(file, join(dest, 'licenses', basename(file)));
  const licenseDir = join(root, 'LICENSES');
  if (await readdir(licenseDir).catch(() => null) !== null) {
    await cp(licenseDir, join(dest, 'licenses'), { recursive: true });
  }
  if (platform !== 'win32') {
    for (const file of found) execFileSync('chmod', ['755', join(dest, 'bin', basename(file))]);
  }
  if (updateLock) {
    await writeFile(lockPath, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
    process.stdout.write(`updated ${lockPath}\n`);
  }
  await verifyDir();
} finally {
  await rm(work, { recursive: true, force: true });
}
