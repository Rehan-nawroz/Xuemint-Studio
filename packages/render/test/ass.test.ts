import { describe, expect, it } from 'vitest';
import { captionsToAss } from '../src/index.js';
import { captionedProject, caption, makeProject } from './fixtures.js';

function withText(value: string, extra: { align?: 'left' | 'center' | 'right'; fontSize?: number; color?: string } = {}) {
  const track = caption(value, 0, 2);
  track.clips[0]!.text = { ...track.clips[0]!.text!, ...extra };
  return makeProject({ tracks: [track] });
}

describe('captionsToAss', () => {
  it('writes one dialogue line per caption with frame-accurate times', () => {
    const ass = captionsToAss(captionedProject, { width: 320, height: 180 });
    expect(ass).toContain('Dialogue: 0,0:00:01.00,0:00:03.50,Default,,0,0,0,,Hello');
  });

  it('sets the canvas and one default style in the header', () => {
    const ass = captionsToAss(captionedProject, { width: 320, height: 180 });
    expect(ass).toContain('PlayResX: 320');
    expect(ass).toContain('PlayResY: 180');
    expect(ass).toContain('Style: Default,Arial,48,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,10,1');
  });

  it('takes braces, backslashes and a bare percent literally', () => {
    const ass = captionsToAss(withText('100% {ok} C:\\x'), { width: 320, height: 180 });
    expect(ass).toContain('100% \\{ok\\} C:\\x');
  });

  it('turns newlines into ASS line breaks and keeps Arabic as typed', () => {
    const ass = captionsToAss(withText('مرحبا\nبالعالم'), { width: 320, height: 180 });
    expect(ass).toContain('مرحبا\\Nبالعالم');
  });

  it('overrides the default style only on the lines that differ', () => {
    const track = caption('Normal', 0, 1);
    track.clips.push({
      ...track.clips[0]!,
      id: 'clp_big',
      start: 1,
      text: { value: 'Big', align: 'left', fontSize: 72, color: '#FF0000' },
    });
    const ass = captionsToAss(makeProject({ tracks: [track] }), { width: 320, height: 180 });
    expect(ass).toContain('Dialogue: 0,0:00:00.00,0:00:01.00,Default,,0,0,0,,Normal');
    expect(ass).toContain('{\\an1\\fs72\\c&H000000FF&}Big');
  });

  it('truncates to centiseconds', () => {
    const ass = captionsToAss(withText('x', { fontSize: 48 }), { width: 320, height: 180 });
    expect(ass).toContain('Dialogue: 0,0:00:00.00,0:00:02.00,Default,,0,0,0,,x');
  });
});
