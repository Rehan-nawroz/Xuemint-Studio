import { describe, expect, it } from 'vitest';
import { parseSrt, toSrt } from '../src/media/srt.js';

describe('parseSrt', () => {
  it('reads multiline cues, CRLF and a BOM', () => {
    const cues = parseSrt('\ufeff1\r\n00:00:01,000 --> 00:00:02,500\r\nHello\r\nthere\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nBye\r\n');
    expect(cues).toEqual([
      { start: 1, end: 2.5, text: 'Hello\nthere' },
      { start: 3, end: 4, text: 'Bye' },
    ]);
  });

  it('accepts dots and ignores a numeric index', () => {
    expect(parseSrt('00:00:01.250 --> 00:00:02.000\nHi\n')).toEqual([{ start: 1.25, end: 2, text: 'Hi' }]);
  });

  it('rejects a cue that ends before it starts', () => {
    expect(() => parseSrt('1\n00:00:05,000 --> 00:00:04,000\nBad\n')).toThrow(/ends before/);
  });

  it('writes cues as numbered SRT blocks', () => {
    const text = toSrt([{ start: 1, end: 2.5, text: 'Hello\nthere' }]);
    expect(text).toBe('1\n00:00:01,000 --> 00:00:02,500\nHello\nthere\n');
  });
});
