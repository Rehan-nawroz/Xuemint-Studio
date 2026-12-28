import { describe, expect, it } from 'vitest';
import {
  formatCaptionTime,
  formatSrt,
  formatVtt,
  parseCaptionTime,
  parseSrt,
  parseTranscript,
  parseVtt,
  recutRanges,
  splitCues,
} from '../src/captions.js';

const SRT = `1
00:00:00,500 --> 00:00:02,000
Hello there

2
00:00:02,500 --> 00:00:04,250
<i>Second</i> line
with two rows
`;

const VTT = `WEBVTT

NOTE a comment

cue-1
00:00:01.000 --> 00:00:03.500
First cue

00:00:04.000 --> 00:00:05.000
Second cue
`;

describe('BM11 caption formats', () => {
  it('formats and parses caption timestamps', () => {
    expect(formatCaptionTime(3661.5, ',')).toBe('01:01:01,500');
    expect(formatCaptionTime(2.25, '.')).toBe('00:00:02.250');
    expect(parseCaptionTime('00:00:01,500')).toBe(1.5);
    expect(parseCaptionTime('01:02:03.25')).toBe(3723.25);
    expect(parseCaptionTime('12.5')).toBe(12.5);
  });

  it('parses SRT and WebVTT into cues', () => {
    const srt = parseSrt(SRT);
    expect(srt).toHaveLength(2);
    expect(srt[0]).toEqual({ start: 0.5, end: 2, text: 'Hello there' });
    expect(srt[1]).toEqual({ start: 2.5, end: 4.25, text: 'Second line\nwith two rows' });

    const vtt = parseVtt(VTT);
    expect(vtt).toHaveLength(2);
    expect(vtt[0]).toEqual({ start: 1, end: 3.5, text: 'First cue' });
    expect(vtt[1]).toEqual({ start: 4, end: 5, text: 'Second cue' });
  });

  it('writes SRT and WebVTT that parse back to the same cues', () => {
    const cues = [
      { start: 0.5, end: 2, text: 'Hello there' },
      { start: 2.5, end: 4.25, text: 'Second line' },
    ];
    expect(parseSrt(formatSrt(cues))).toEqual(cues);
    expect(parseVtt(formatVtt(cues))).toEqual(cues);
    expect(formatVtt(cues).startsWith('WEBVTT')).toBe(true);
  });

  it('reads transcript JSON shapes: segments, transcription timestamps and word timings', () => {
    const segments = parseTranscript({ segments: [{ start: 0, end: 1.5, text: ' One ' }, { start: 1.5, end: 3, text: 'two' }] });
    expect(segments).toEqual([
      { start: 0, end: 1.5, text: 'One' },
      { start: 1.5, end: 3, text: 'two' },
    ]);
    const transcription = parseTranscript({ transcription: [{ timestamps: { from: '00:00:01,000', to: '00:00:02,500' }, text: 'Hi' }] });
    expect(transcription).toEqual([{ start: 1, end: 2.5, text: 'Hi' }]);
    const words = parseTranscript({
      words: [
        { word: 'Hello', start: 0, end: 0.4 },
        { word: 'world', start: 0.45, end: 0.9 },
        { word: 'again', start: 2.0, end: 2.4 },
      ],
    });
    expect(words).toHaveLength(2);
    expect(words[0]).toEqual({ start: 0, end: 0.9, text: 'Hello world' });
    expect(words[1]).toEqual({ start: 2, end: 2.4, text: 'again' });
    expect(() => parseTranscript({ nothing: true })).toThrow(/no segments/);
  });

  it('splits long cues into readable lines with proportional timing', () => {
    const cues = [{ start: 0, end: 6, text: 'This is a fairly long caption line that should be broken into two readable pieces' }];
    const split = splitCues(cues, { maxChars: 40, maxDuration: 4 });
    expect(split.length).toBeGreaterThanOrEqual(2);
    expect(split.every((cue) => cue.text.length <= 40)).toBe(true);
    expect(split.every((cue) => cue.end - cue.start <= 4 + 1e-6)).toBe(true);
    expect(split[0]!.start).toBe(0);
    expect(split.at(-1)!.end).toBeCloseTo(6, 2);
    for (let i = 1; i < split.length; i += 1) expect(split[i]!.start).toBeGreaterThanOrEqual(split[i - 1]!.end - 1e-6);
    const short = splitCues([{ start: 1, end: 2, text: 'Short' }]);
    expect(short).toEqual([{ start: 1, end: 2, text: 'Short' }]);
  });

  it('computes kept ranges after removing pauses with padding', () => {
    const ranges = recutRanges(
      [
        { start: 1, end: 2.5 },
        { start: 4, end: 4.3 },
        { start: 6, end: 8 },
      ],
      10,
      { minPause: 0.6, padding: 0.1 },
    );
    expect(ranges).toEqual([
      { start: 0, end: 1.1 },
      { start: 2.4, end: 6.1 },
      { start: 7.9, end: 10 },
    ]);
    expect(recutRanges([], 5)).toEqual([{ start: 0, end: 5 }]);
    expect(recutRanges([{ start: 0, end: 5 }], 5, { padding: 0.01 })).toEqual([
      { start: 0, end: 0.01 },
      { start: 4.99, end: 5 },
    ]);
  });
});
