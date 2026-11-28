import { describe, expect, it } from 'vitest';
import { CaptionStyleSchema, type CaptionStyle, type ClipText } from '@mintdit/schema';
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
    expect(ass).toContain('Dialogue: 0,0:00:01.00,0:00:03.50,T0,,0,0,0,,Hello');
  });

  it('sets the canvas and one style per caption track in the header', () => {
    const ass = captionsToAss(captionedProject, { width: 320, height: 180 });
    expect(ass).toContain('PlayResX: 320');
    expect(ass).toContain('PlayResY: 180');
    expect(ass).toContain('Style: T0,Arial,48,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,10,1');
  });

  it('styles a caption track from its own block', () => {
    const styled = (captionBlock: Partial<CaptionStyle>) =>
      makeProject({
        tracks: [
          {
            id: 'trk_c1',
            kind: 'caption',
            caption: CaptionStyleSchema.parse(captionBlock),
            clips: [{ id: 'clp_cap', assetId: null, start: 0, duration: 2, text: { value: 'Hi', align: 'center', fontSize: 48, color: '#FFFFFF' } }],
          },
        ],
      });
    expect(captionsToAss(styled({ fontSize: 64, position: 'top', box: true }), { width: 320, height: 180 })).toMatch(
      /Style: T0,Arial,64,.*,3,2,0,8,/,
    );
    expect(captionsToAss(styled({}), { width: 320, height: 180 })).toMatch(/Style: T0,Arial,48,.*,1,2,0,2,/);
  });

  it('names a style per caption track and points each line at it', () => {
    const first = caption('One', 0, 1);
    const second = {
      ...caption('Two', 1, 1),
      id: 'trk_c2',
      caption: CaptionStyleSchema.parse({ color: '#FF0000', position: 'top' }),
    };
    const ass = captionsToAss(makeProject({ tracks: [first, second] }), { width: 320, height: 180 });
    expect(ass).toContain('Style: T0,');
    expect(ass).toContain('Style: T1,');
    expect(ass).toContain('Dialogue: 0,0:00:00.00,0:00:01.00,T0,,');
    expect(ass).toContain('Dialogue: 0,0:00:01.00,0:00:02.00,T1,,');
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
    expect(ass).toContain('Dialogue: 0,0:00:00.00,0:00:01.00,T0,,0,0,0,,Normal');
    expect(ass).toContain('{\\an1\\fs72\\c&H000000FF&}Big');
  });

  it('truncates to centiseconds', () => {
    const ass = captionsToAss(withText('x', { fontSize: 48 }), { width: 320, height: 180 });
    expect(ass).toContain('Dialogue: 0,0:00:00.00,0:00:02.00,T0,,0,0,0,,x');
  });
});
