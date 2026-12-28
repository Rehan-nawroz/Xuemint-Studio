import {
  formatTimecode,
  frameClock,
  isDropFrameRate,
  nominalFrameRate,
  rationalFrameRate,
  timecodeToFrames,
} from '@xuemint/schema';
import { UsageError, number } from '../flags.js';
import type { CliIo } from '../run.js';
import type { ParsedArgs } from '../flags.js';

/**
 * `xuemint timecode <seconds> --fps 29.97 [--drop-frame]` formats SMPTE timecode (drop-frame
 * defaults on for 29.97/59.94); `--parse "00;01;00;02"` converts a timecode back to frames and
 * seconds. Also reports the exact rational frame rate and the integer frame clock.
 */
export async function timecodeCommand(parsed: ParsedArgs, io: CliIo, json: boolean): Promise<number> {
  const input = parsed.positionals[0];
  if (input === undefined) {
    throw new UsageError(
      'timecode needs seconds or a timecode: xuemint timecode 1.5 --fps 29.97 [--drop-frame] [--json] | xuemint timecode "00;01;00;02" --fps 29.97 --parse [--json]',
    );
  }
  const fps = number(parsed, 'fps', 30);
  if (!(fps > 0)) throw new UsageError('--fps must be positive');
  const dropFrame = parsed.switches.has('drop-frame') ? true : parsed.switches.has('no-drop-frame') ? false : undefined;
  const rate = rationalFrameRate(fps);
  if (parsed.switches.has('parse')) {
    const frames = timecodeToFrames(input, fps);
    const seconds = frames / fps;
    const report = {
      ok: true,
      mode: 'parse',
      timecode: input,
      fps,
      frames,
      seconds,
      dropFrame: input.includes(';') && isDropFrameRate(fps),
      nominalFps: nominalFrameRate(fps),
      rate,
    };
    if (json) io.out(JSON.stringify(report));
    else io.out(`${input} = ${frames} frames = ${seconds.toFixed(6)}s at ${fps} fps (${rate.num}/${rate.den})`);
    return 0;
  }
  const seconds = Number(input);
  if (!Number.isFinite(seconds) || seconds < 0) {
    throw new UsageError('timecode needs seconds (a non-negative number) or --parse with a timecode');
  }
  const frames = frameClock(seconds, fps);
  const label = formatTimecode(seconds, fps, dropFrame === undefined ? {} : { dropFrame });
  const report = {
    ok: true,
    mode: 'format',
    seconds,
    fps,
    frames,
    timecode: label,
    dropFrame: dropFrame ?? isDropFrameRate(fps),
    nominalFps: nominalFrameRate(fps),
    rate,
  };
  if (json) io.out(JSON.stringify(report));
  else io.out(`${seconds}s at ${fps} fps = ${frames} frames = ${label} (${rate.num}/${rate.den})`);
  return 0;
}
