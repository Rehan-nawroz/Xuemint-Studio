import { describe, expect, it } from 'vitest';
import { subtitles } from '../src/index.js';
import { caption, captionedProject, makeProject } from './fixtures.js';

describe('subtitles', () => {
  it('writes SRT cues with comma milliseconds', () => {
    expect(subtitles(captionedProject, { format: 'srt' })).toBe('1\n00:00:01,000 --> 00:00:03,500\nHello\n');
  });

  it('starts a VTT file with its header and uses dot milliseconds', () => {
    expect(subtitles(captionedProject, { format: 'vtt' })).toBe('WEBVTT\n\n1\n00:00:01.000 --> 00:00:03.500\nHello\n');
  });

  it('leaves out hidden caption tracks', () => {
    const hidden = makeProject({ tracks: [{ ...caption('Hidden'), hidden: true }] });
    expect(subtitles(hidden, { format: 'srt' })).toBe('');
  });
});
