import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { detectSilences, resolveFfmpeg, transcribe } from '../src/index.js';

const execFileAsync = promisify(execFile);

describe('BM11 transcription and silence detection', () => {
  let dir = '';
  let speechPath = '';
  let silentPath = '';
  let writerScript = '';
  let stdoutScript = '';

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'xuemint-transcribe-'));
    const { ffmpeg } = await resolveFfmpeg();
    speechPath = join(dir, 'speech.wav');
    silentPath = join(dir, 'silent.wav');
    await execFileAsync(ffmpeg, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'aevalsrc=0.8*sin(2*PI*440*t)*(lt(t\\,1)+gte(t\\,2.5)):d=4:s=16000',
      speechPath,
    ]);
    await execFileAsync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono', '-t', '3', silentPath]);
    writerScript = join(dir, 'writer.cjs');
    await writeFile(
      writerScript,
      [
        "const fs = require('node:fs');",
        "const args = process.argv.slice(2);",
        "const out = args[args.indexOf('-o') + 1];",
        "fs.writeFileSync(out, '1\\n00:00:00,000 --> 00:00:01,500\\nHello from the fake engine\\n\\n2\\n00:00:02,000 --> 00:00:03,000\\nSecond cue\\n');",
      ].join('\n'),
      'utf8',
    );
    stdoutScript = join(dir, 'stdout.cjs');
    await writeFile(
      stdoutScript,
      "process.stdout.write('WEBVTT\\n\\n00:00:01.000 --> 00:00:02.000\\nFrom stdout\\n');\n",
      'utf8',
    );
  }, 60_000);

  afterAll(async () => {
    if (dir !== '') await rm(dir, { recursive: true, force: true });
  });

  it('detects a silence between two tone bursts', async () => {
    const spans = await detectSilences(speechPath, { minPause: 0.5, noiseDb: -35 });
    expect(spans).toHaveLength(1);
    expect(spans[0]!.start).toBeGreaterThan(0.8);
    expect(spans[0]!.start).toBeLessThan(1.2);
    expect(spans[0]!.end).toBeGreaterThan(2.3);
    expect(spans[0]!.end).toBeLessThan(2.7);
    const all = await detectSilences(silentPath, { minPause: 0.5, noiseDb: -35 });
    expect(all.length).toBeGreaterThanOrEqual(1);
    expect(all[0]!.start).toBeLessThan(0.2);
  }, 30_000);

  it('transcribes through an external command that writes SRT to the output file', async () => {
    const result = await transcribe({
      file: speechPath,
      engine: 'command',
      command: process.execPath,
      commandArgs: [writerScript, '{input}', '-o', '{output}', '-l', '{language}'],
      language: 'en',
    });
    expect(result.engine).toBe('command');
    expect(result.language).toBe('en');
    expect(result.cues).toEqual([
      { start: 0, end: 1.5, text: 'Hello from the fake engine' },
      { start: 2, end: 3, text: 'Second cue' },
    ]);
    expect(result.srt).toContain('00:00:00,000 --> 00:00:01,500');
    expect(result.vtt.startsWith('WEBVTT')).toBe(true);
    expect(result.text).toBe('Hello from the fake engine Second cue');
  }, 30_000);

  it('reads WebVTT printed to stdout and picks the command engine in auto mode', async () => {
    const result = await transcribe({
      file: speechPath,
      command: process.execPath,
      commandArgs: [stdoutScript],
    });
    expect(result.engine).toBe('command');
    expect(result.cues).toEqual([{ start: 1, end: 2, text: 'From stdout' }]);
  }, 30_000);

  it('explains what is missing when the ffmpeg whisper engine has no model', async () => {
    await expect(transcribe({ file: speechPath, engine: 'ffmpeg', model: join(dir, 'missing.bin') })).rejects.toThrow(/model file/);
  }, 30_000);
});
