import { spawn } from 'node:child_process';
import { XuemintError } from '@xuemint/schema';
import type { SubjectFrame } from './subject.js';

/** One frame sent to an external matte helper (model sidecar). */
export type MatteHelperRequest = {
  version: 1;
  width: number;
  height: number;
  /** Frame time in seconds on the clip's source clock. */
  time: number;
  /** Base64-encoded RGBA pixels, row-major, width * height * 4 bytes. */
  rgba: string;
};

/** What an external matte helper writes back on one line of stdout. */
export type MatteHelperResponse = {
  /** Base64-encoded 8-bit mask, width * height bytes; values above 127 are foreground. */
  mask: string;
  width?: number;
  height?: number;
};

export type MatteHelperOptions = {
  /** Milliseconds to wait for the helper before killing it (default 30000). */
  timeoutMs?: number;
};

/** Build the JSON request for one frame. */
export function matteHelperRequest(frame: SubjectFrame, time: number): MatteHelperRequest {
  return {
    version: 1,
    width: frame.width,
    height: frame.height,
    time,
    rgba: Buffer.from(frame.data).toString('base64'),
  };
}

/**
 * Run an external matte helper for one frame: the helper reads one JSON request line on stdin
 * and writes one JSON response line on stdout (`{ "mask": "<base64 8-bit mask>" }`). Returns the
 * thresholded mask (1 = foreground). The helper is a separate process, so a Python/ONNX model
 * sidecar can be plugged in without loading native code into the renderer.
 */
export function runMatteHelper(
  command: string,
  args: readonly string[],
  frame: SubjectFrame,
  time: number,
  options: MatteHelperOptions = {},
): Promise<Uint8Array> {
  const timeoutMs = options.timeoutMs ?? 30_000;
  const request = matteHelperRequest(frame, time);
  return new Promise((resolve, reject) => {
    const child = spawn(command, [...args], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    let settled = false;
    const finish = (error: XuemintError | null, mask?: Uint8Array): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error !== null) reject(error);
      else resolve(mask!);
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(new XuemintError('RENDER_FAILED', `Matte helper "${command}" timed out after ${timeoutMs} ms.`, { command }));
    }, timeoutMs);
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      err += chunk.toString('utf8');
    });
    child.on('error', (error) => {
      finish(new XuemintError('RENDER_FAILED', `Matte helper "${command}" could not start: ${String(error)}`, { command }));
    });
    child.on('close', (code) => {
      if (code !== 0) {
        finish(
          new XuemintError('RENDER_FAILED', `Matte helper "${command}" exited with code ${String(code)}: ${err.trim().split(/\r?\n/).slice(-4).join(' ')}`, {
            command,
            code,
          }),
        );
        return;
      }
      const line = out.trim().split(/\r?\n/).filter((entry) => entry.trim() !== '').pop();
      if (line === undefined) {
        finish(new XuemintError('RENDER_FAILED', `Matte helper "${command}" wrote no response.`, { command }));
        return;
      }
      let parsed: MatteHelperResponse;
      try {
        parsed = JSON.parse(line) as MatteHelperResponse;
      } catch {
        finish(new XuemintError('RENDER_FAILED', `Matte helper "${command}" wrote invalid JSON.`, { command }));
        return;
      }
      if (typeof parsed.mask !== 'string') {
        finish(new XuemintError('RENDER_FAILED', `Matte helper "${command}" response has no mask string.`, { command }));
        return;
      }
      const raw = Buffer.from(parsed.mask, 'base64');
      const expected = frame.width * frame.height;
      if (raw.length !== expected) {
        finish(
          new XuemintError('RENDER_FAILED', `Matte helper "${command}" returned ${raw.length} mask bytes; expected ${expected}.`, {
            command,
            expected,
            got: raw.length,
          }),
        );
        return;
      }
      const mask = new Uint8Array(expected);
      for (let i = 0; i < expected; i += 1) mask[i] = raw[i]! > 127 ? 1 : 0;
      finish(null, mask);
    });
    child.stdin.end(`${JSON.stringify(request)}\n`);
  });
}
