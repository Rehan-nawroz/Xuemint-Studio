#!/usr/bin/env node
/*
 * Fetch one pinned LGPL ffmpeg bundle, verify the archive and the extracted
 * binaries, and place ffmpeg, ffprobe and their licence beside the app.
 * Run `node scripts/fetch-ffmpeg.mjs --check` to verify an existing bundle.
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

async function verifyDir() {
  for (const binary of lock.binaries) {
    let bytes;
    try {
      bytes = await readFile(join(dest, binary.name));
    } catch {
      throw new Error(`Missing ${binary.name} in ${dest}; run without --check to fetch it.`);
    }
    const actual = digest(bytes);
    if (actual !== binary.sha256) {
      throw new Error(`${binary.name} has ${actual}, expected ${binary.sha256}.`);
    }
  }
  process.stdout.write(`verified ${key} at ${dest}\n`);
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
  const response = await fetch(lock.url, { redirect: 'follow' });
  if (!response.ok) throw new Error(`Download failed with HTTP ${response.status}.`);
  const archive = Buffer.from(await response.arrayBuffer());
  const actualArchive = digest(archive);
  if (actualArchive !== lock.archiveSha256) {
    throw new Error(`Archive has ${actualArchive}, expected ${lock.archiveSha256}.`);
  }
  const archiveName = lock.url.endsWith('.zip') ? 'bundle.zip' : 'bundle';
  const archivePath = join(work, archiveName);
  await writeFile(archivePath, archive);
  const extract = join(work, 'extract');
  await mkdir(extract, { recursive: true });
  /* bsdtar on Windows treats an absolute `C:\...` argument as a remote host. */
  if (lock.url.endsWith('.zip')) {
    try {
      execFileSync('unzip', ['-oq', archiveName, '-d', 'extract'], { cwd: work, stdio: 'inherit' });
    } catch {
      if (platform !== 'win32') throw new Error('zip extraction needs unzip on PATH.');
      /* Expand-Archive reads the extension, so the archive must keep its .zip name. */
      execFileSync('powershell.exe', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${archiveName}' -DestinationPath 'extract' -Force`], { cwd: work, stdio: 'inherit' });
    }
  } else {
    execFileSync('tar', ['-xf', archiveName, '-C', 'extract'], { cwd: work, stdio: 'inherit' });
  }
  const files = await walk(extract);
  const found = [];
  for (const binary of lock.binaries) {
    const hit = files.find((file) => basename(file) === basename(binary.name));
    if (hit === undefined) throw new Error(`${binary.name} is not in the archive.`);
    const bytes = await readFile(hit);
    const actual = digest(bytes);
    if (updateLock) binary.sha256 = actual;
    else if (actual !== binary.sha256) {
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
