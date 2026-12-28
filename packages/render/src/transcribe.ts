import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import {
  XuemintError,
  formatSrt,
  formatVtt,
  parseSrt,
  parseTranscript,
  parseVtt,
  type CaptionCue,
  type SilenceSpan,
} from '@xuemint/schema';
import { resolveFfmpeg } from './ffmpeg.js';

/**
 * Speech-to-text and silence detection for auto-captions and pause-removal recuts. Transcription
 * runs locally: ffmpeg's whisper filter with a whisper.cpp model, the whisper (openai-whisper)
 * or whisper-cli (whisper.cpp) programs, or any external command that writes SRT, VTT or JSON.
 */

export type TranscribeEngine = 'ffmpeg' | 'whisper' | 'whisper-cli' | 'command';

export type TranscribeOptions = {
  /** Absolute path of the audio or video file to transcribe. */
  file: string;
  /** Language code such as `en` or `es`; `auto` (default) lets the engine detect it. */
  language?: string;
  /** Model name for whisper/whisper-cli, or the path to a whisper.cpp ggml model for ffmpeg/whisper-cli. */
  model?: string;
  /** Which engine to use; `auto` (default) picks the first available one. */
  engine?: 'auto' | TranscribeEngine;
  /** External program for the `command` engine. */
  command?: string;
  /** Arguments for the `command` engine; `{input}`, `{output}`, `{language}` and `{model}` are replaced. */
  commandArgs?: string[];
  ffmpegPath?: string;
  timeoutMs?: number;
};

export type TranscribeResult = {
  engine: TranscribeEngine;
  language: string | null;
  cues: CaptionCue[];
  text: string;
  srt: string;
  vtt: string;
};

export type SilenceOptions = {
  /** Shortest silence to report, in seconds (default 0.6). */
  minPause?: number;
  /** Silence threshold in dB (default -35). */
  noiseDb?: number;
  /** Window start on the source clock, in seconds. */
  start?: number;
  /** Window end on the source clock, in seconds. */
  end?: number;
  ffmpegPath?: string;
};

type ProcessResult = { code: number; stdout: string; stderr: string };

function runProcess(bin: string, args: string[], timeoutMs = 600_000): Promise<ProcessResult> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new XuemintError('TRANSCRIBE_FAILED', `${bin} timed out after ${Math.round(timeoutMs / 1000)}s.`, { bin }));
        return;
      }
      resolvePromise({ code: code ?? 1, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') });
    });
  });
}

async function hasBinary(bin: string): Promise<boolean> {
  try {
    const finder = process.platform === 'win32' ? 'where' : 'which';
    const result = await runProcess(finder, [bin], 10_000);
    return result.code === 0 && result.stdout.trim() !== '';
  } catch {
    return false;
  }
}

function escapeFilterValue(value: string): string {
  return value.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'").replace(/,/g, '\\,');
}

function parseAny(text: string, extension?: string): CaptionCue[] {
  const trimmed = text.trim();
  if (trimmed === '') return [];
  const ext = (extension ?? '').toLowerCase();
  if (ext === '.json' || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return parseTranscript(JSON.parse(trimmed) as unknown);
    } catch (error) {
      if (ext === '.json') throw error;
    }
  }
  if (ext === '.vtt' || trimmed.startsWith('WEBVTT')) return parseVtt(trimmed);
  return parseSrt(trimmed);
}

async function transcribeWithFfmpeg(options: TranscribeOptions, ffmpeg: string, model: string, language: string): Promise<CaptionCue[]> {
  const dir = await mkdtemp(join(tmpdir(), 'xuemint-whisper-'));
  try {
    const out = join(dir, 'transcript.srt');
    const filter = `whisper=model=${escapeFilterValue(model)}:language=${escapeFilterValue(language)}:destination=${escapeFilterValue(out)}:format=srt`;
    const result = await runProcess(
      ffmpeg,
      ['-y', '-v', 'error', '-i', options.file, '-vn', '-af', filter, '-f', 'null', '-'],
      options.timeoutMs,
    );
    if (result.code !== 0) {
      throw new XuemintError('TRANSCRIBE_FAILED', `ffmpeg whisper failed: ${result.stderr.trim() || 'unknown error'}`, { file: options.file });
    }
    if (!existsSync(out)) {
      throw new XuemintError('TRANSCRIBE_FAILED', 'ffmpeg whisper produced no transcript; check the model file and language.', { file: options.file });
    }
    const cues = parseSrt(await readFile(out, 'utf8'));
    if (cues.length === 0) throw new XuemintError('TRANSCRIBE_FAILED', 'The transcript is empty: no speech was recognised.', { file: options.file });
    return cues;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function transcribeWithWhisper(options: TranscribeOptions, language: string): Promise<CaptionCue[]> {
  const dir = await mkdtemp(join(tmpdir(), 'xuemint-whisper-'));
  try {
    const model = options.model ?? 'base';
    const args = [options.file, '--model', model, '--output_format', 'json', '--output_dir', dir];
    if (language !== 'auto') args.push('--language', language);
    const result = await runProcess('whisper', args, options.timeoutMs);
    if (result.code !== 0) {
      throw new XuemintError('TRANSCRIBE_FAILED', `whisper failed: ${result.stderr.trim() || 'unknown error'}`, { file: options.file });
    }
    const out = join(dir, `${basename(options.file, extname(options.file))}.json`);
    if (!existsSync(out)) throw new XuemintError('TRANSCRIBE_FAILED', 'whisper produced no JSON transcript.', { file: options.file });
    const cues = parseTranscript(JSON.parse(await readFile(out, 'utf8')) as unknown);
    if (cues.length === 0) throw new XuemintError('TRANSCRIBE_FAILED', 'The transcript is empty: no speech was recognised.', { file: options.file });
    return cues;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function transcribeWithWhisperCli(options: TranscribeOptions, ffmpeg: string, model: string, language: string): Promise<CaptionCue[]> {
  const dir = await mkdtemp(join(tmpdir(), 'xuemint-whisper-'));
  try {
    const wav = join(dir, 'audio.wav');
    const convert = await runProcess(ffmpeg, ['-y', '-v', 'error', '-i', options.file, '-vn', '-ac', '1', '-ar', '16000', wav], options.timeoutMs);
    if (convert.code !== 0) {
      throw new XuemintError('TRANSCRIBE_FAILED', `Could not decode audio for whisper-cli: ${convert.stderr.trim() || 'ffmpeg failed'}`, { file: options.file });
    }
    const prefix = join(dir, 'transcript');
    const args = ['-m', model, '-f', wav, '-oj', '-of', prefix, '-l', language];
    const result = await runProcess('whisper-cli', args, options.timeoutMs);
    if (result.code !== 0) {
      throw new XuemintError('TRANSCRIBE_FAILED', `whisper-cli failed: ${result.stderr.trim() || 'unknown error'}`, { file: options.file });
    }
    const out = `${prefix}.json`;
    if (!existsSync(out)) throw new XuemintError('TRANSCRIBE_FAILED', 'whisper-cli produced no JSON transcript.', { file: options.file });
    const cues = parseTranscript(JSON.parse(await readFile(out, 'utf8')) as unknown);
    if (cues.length === 0) throw new XuemintError('TRANSCRIBE_FAILED', 'The transcript is empty: no speech was recognised.', { file: options.file });
    return cues;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function transcribeWithCommand(options: TranscribeOptions, language: string): Promise<CaptionCue[]> {
  if (options.command === undefined) {
    throw new XuemintError('INVALID_ARGS', 'The command engine needs a command: pass --command <program>.', {});
  }
  const dir = await mkdtemp(join(tmpdir(), 'xuemint-whisper-'));
  try {
    const out = join(dir, 'transcript.srt');
    const template = options.commandArgs ?? ['{input}', '-o', '{output}', '-l', '{language}'];
    const args = template.map((arg) =>
      arg
        .replace(/\{input\}/g, options.file)
        .replace(/\{output\}/g, out)
        .replace(/\{language\}/g, language)
        .replace(/\{model\}/g, options.model ?? ''),
    );
    let result: ProcessResult;
    try {
      result = await runProcess(options.command, args, options.timeoutMs);
    } catch (error) {
      throw new XuemintError('TRANSCRIBE_FAILED', `Could not run transcription command "${options.command}": ${error instanceof Error ? error.message : String(error)}`, {
        command: options.command,
      });
    }
    if (result.code !== 0) {
      throw new XuemintError('TRANSCRIBE_FAILED', `Transcription command failed: ${result.stderr.trim() || `exit ${result.code}`}`, { command: options.command });
    }
    const cues = existsSync(out) ? parseAny(await readFile(out, 'utf8'), extname(out)) : parseAny(result.stdout);
    if (cues.length === 0) throw new XuemintError('TRANSCRIBE_FAILED', 'The transcription command produced no cues.', { command: options.command });
    return cues;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Transcribe an audio or video file into timed caption cues. `auto` picks the first available
 * engine: an external command when given, ffmpeg's whisper filter when a model is set, then
 * whisper-cli or whisper on PATH.
 */
export async function transcribe(options: TranscribeOptions): Promise<TranscribeResult> {
  const language = options.language ?? 'auto';
  const model = options.model ?? process.env.XUEMINT_WHISPER_MODEL;
  const { ffmpeg } = await resolveFfmpeg({ ...process.env, ...(options.ffmpegPath === undefined ? {} : { XUEMINT_FFMPEG: options.ffmpegPath }) });
  let engine: TranscribeEngine;
  if (options.engine !== undefined && options.engine !== 'auto') {
    engine = options.engine;
  } else if (options.command !== undefined) {
    engine = 'command';
  } else if (model !== undefined && existsSync(model)) {
    engine = 'ffmpeg';
  } else if (await hasBinary('whisper-cli')) {
    engine = 'whisper-cli';
  } else if (await hasBinary('whisper')) {
    engine = 'whisper';
  } else {
    throw new XuemintError(
      'TRANSCRIBE_FAILED',
      'No transcription engine is available: pass --model <ggml.bin> for ffmpeg\'s whisper filter, install whisper or whisper-cli, or pass --command <program>.',
      {},
    );
  }
  let cues: CaptionCue[];
  if (engine === 'ffmpeg') {
    if (model === undefined || !existsSync(model)) {
      throw new XuemintError('TRANSCRIBE_FAILED', 'ffmpeg whisper needs a whisper.cpp model file: pass --model <ggml.bin> or set XUEMINT_WHISPER_MODEL.', {});
    }
    cues = await transcribeWithFfmpeg(options, ffmpeg, model, language);
  } else if (engine === 'whisper') {
    cues = await transcribeWithWhisper(options, language);
  } else if (engine === 'whisper-cli') {
    if (model === undefined || !existsSync(model)) {
      throw new XuemintError('TRANSCRIBE_FAILED', 'whisper-cli needs a whisper.cpp model file: pass --model <ggml.bin> or set XUEMINT_WHISPER_MODEL.', {});
    }
    cues = await transcribeWithWhisperCli(options, ffmpeg, model, language);
  } else {
    cues = await transcribeWithCommand(options, language);
  }
  return {
    engine,
    language: language === 'auto' ? null : language,
    cues,
    text: cues.map((cue) => cue.text).join(' '),
    srt: formatSrt(cues),
    vtt: formatVtt(cues),
  };
}

/**
 * Detect silent stretches in a file with ffmpeg's silencedetect filter. Times are on the source
 * clock in seconds; a silence still open at the end of the window is closed at the window end.
 */
export async function detectSilences(file: string, options: SilenceOptions = {}): Promise<SilenceSpan[]> {
  const minPause = Math.max(0.05, options.minPause ?? 0.6);
  const noiseDb = options.noiseDb ?? -35;
  const start = Math.max(0, options.start ?? 0);
  const { ffmpeg } = await resolveFfmpeg({ ...process.env, ...(options.ffmpegPath === undefined ? {} : { XUEMINT_FFMPEG: options.ffmpegPath }) });
  const args: string[] = ['-hide_banner', '-nostats'];
  if (start > 0) args.push('-ss', String(start));
  if (options.end !== undefined && options.end > start) args.push('-t', String(options.end - start));
  args.push('-i', file, '-vn', '-af', `silencedetect=noise=${noiseDb}dB:d=${minPause}`, '-f', 'null', '-');
  const result = await runProcess(ffmpeg, args, 600_000);
  if (result.code !== 0) {
    throw new XuemintError('RENDER_FAILED', `Could not analyse audio in "${file}": ${result.stderr.trim().split('\n').slice(-1)[0] ?? 'ffmpeg failed'}`, { file });
  }
  const spans: SilenceSpan[] = [];
  let open: number | null = null;
  let windowEnd: number | null = null;
  for (const line of result.stderr.split('\n')) {
    const startMatch = /silence_start:\s*(-?[\d.]+)/.exec(line);
    if (startMatch !== null) {
      open = Math.max(0, Number(startMatch[1]));
      continue;
    }
    const endMatch = /silence_end:\s*([\d.]+)/.exec(line);
    if (endMatch !== null && open !== null) {
      const end = Number(endMatch[1]);
      if (end > open) spans.push({ start: Math.round((open + start) * 1000) / 1000, end: Math.round((end + start) * 1000) / 1000 });
      open = null;
      continue;
    }
    const durationMatch = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(line);
    if (durationMatch !== null) {
      windowEnd = Number(durationMatch[1]) * 3600 + Number(durationMatch[2]) * 60 + Number(durationMatch[3]);
    }
  }
  if (open !== null) {
    const end = options.end ?? (windowEnd === null ? open : windowEnd);
    if (end > open) spans.push({ start: Math.round((open + start) * 1000) / 1000, end: Math.round((end + start) * 1000) / 1000 });
  }
  return spans;
}
