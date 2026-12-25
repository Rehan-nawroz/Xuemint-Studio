import { describe, expect, it } from 'vitest';
import { CaptionStyleSchema, type CaptionStyle, type ClipText } from '@xuemint/schema';
import { captionsToAss } from '../src/index.js';
import { captionedProject, caption, makeProject } from './fixtures.js';

function withText(value: string, extra: Partial<ClipText> = {}) {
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
      /Style: T0,Arial,64,.*,3,18,0,8,/,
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

  it('writes a per-cue style for bold, spacing, outline, shadow and a box', () => {
    const ass = captionsToAss(
      withText('Neon', {
        fontFamily: 'Georgia',
        fontSize: 72,
        color: '#FFE066',
        bold: true,
        italic: true,
        underline: true,
        letterSpacing: 2,
        outlineColor: '#112233',
        outlineWidth: 4,
        shadow: 3,
        shadowColor: '#445566',
        box: true,
        boxPadding: 4,
        boxColor: '#101010',
        boxOpacity: 0.5,
      }),
      { width: 320, height: 180 },
    );
    /* BorderStyle 3 fills the box with OutlineColour: boxColor at boxOpacity sits in the outline column. */
    expect(ass).toContain(
      'Style: T0_1,Georgia,72,&H0066E0FF,&H0066E0FF,&H80101010,&H00665544,-1,-1,-1,0,100,100,2,0,3,4,3,2,10,10,10,1',
    );
    expect(ass).toContain('Dialogue: 0,0:00:00.00,0:00:02.00,T0_1,,0,0,0,,Neon');
  });

  it('positions a free text layer and keeps its line break alignment', () => {
    const ass = captionsToAss(withText('Where', { align: 'left', x: 0.25, y: 0.75 }), { width: 320, height: 180 });
    expect(ass).toContain('{\\an4\\pos(80,135)}Where');
  });

  it('centres a title on a video track', () => {
    const title = makeProject({
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            { id: 'clp_t', assetId: null, start: 0, duration: 2, text: { value: 'Title', align: 'center', fontSize: 48, color: '#FFFFFF' } },
          ],
        },
      ],
    });
    const ass = captionsToAss(title, { width: 320, height: 180 });
    /* Row 5 is the centre row: the line sits mid-frame unless it says where it wants to be. */
    expect(ass).toMatch(/Style: T0,Arial,48,.*,5,10,10,10,1/);
    expect(ass).toContain('0:00:00.00,0:00:02.00,T0,,0,0,0,,Title');
  });

  it('takes a vertical placement alone and keeps the align column', () => {
    const ass = captionsToAss(withText('Near', { y: 0.85 }), { width: 320, height: 180 });
    expect(ass).toContain('{\\an5\\pos(160,153)}Near');
  });

  it('takes a horizontal placement alone and keeps the caption row', () => {
    const ass = captionsToAss(withText('Leftish', { align: 'left', x: 0.25 }), { width: 320, height: 180 });
    expect(ass).toContain('{\\an1\\pos(80,170)}Leftish');
  });

  it('turns a rise into a timed move and a pop into a timed scale', () => {
    const rise = captionsToAss(withText('Up', { animation: 'rise' }), { width: 320, height: 180 });
    expect(rise).toContain('{\\fad(400,0)\\move(160,182,160,170,0,450)}Up');
    const big = captionsToAss(withText('Big', { animation: 'rise', fontSize: 96 }), { width: 320, height: 180 });
    expect(big).toContain('{\\fs96\\fad(400,0)\\move(160,193,160,170,0,450)}Big');
    const pop = captionsToAss(withText('Pop', { animation: 'pop' }), { width: 320, height: 180 });
    expect(pop).toContain(
      '{\\fad(400,0)\\fscx40\\fscy40\\t(0,315,\\fscx105\\fscy105)\\t(315,450,\\fscx100\\fscy100)}Pop',
    );
    const fade = captionsToAss(withText('Fade', { animation: 'fade' }), { width: 320, height: 180 });
    expect(fade).toContain('{\\fad(350,350)}Fade');
    const risingProject = withText('Rise', { animation: 'rise' });
    risingProject.tracks[0]!.clips[0]!.fadeIn = 0.2;
    const risingFade = captionsToAss(risingProject, { width: 320, height: 180 });
    expect(risingFade).toContain('{\\fad(200,0)\\move(160,182,160,170,0,200)}Rise');
  });

  it('animates the drop, slide, zoom, blur and stamp looks', () => {
    const drop = captionsToAss(withText('Down', { animation: 'drop' }), { width: 320, height: 180 });
    expect(drop).toContain('{\\fad(400,0)\\move(160,158,160,170,0,450)}Down');
    const slide = captionsToAss(withText('Slide', { animation: 'slide' }), { width: 320, height: 180 });
    expect(slide).toContain('{\\fad(400,0)\\move(147,170,160,170,0,450)}Slide');
    const zoom = captionsToAss(withText('Zoom', { animation: 'zoom' }), { width: 320, height: 180 });
    expect(zoom).toContain('{\\fad(400,0)\\fscx84\\fscy84\\t(0,450,\\fscx100\\fscy100)}Zoom');
    const blur = captionsToAss(withText('Soft', { animation: 'blur' }), { width: 320, height: 180 });
    expect(blur).toContain('{\\fad(400,0)\\blur10\\t(0,450,\\blur0)}Soft');
    const stamp = captionsToAss(withText('Stamp', { animation: 'stamp' }), { width: 320, height: 180 });
    expect(stamp).toContain(
      '{\\fad(400,0)\\frz-3\\fscx60\\fscy60\\t(0,315,\\frz0\\fscx105\\fscy105)\\t(315,450,\\fscx100\\fscy100)}Stamp',
    );
  });

  it('uppercases the words on screen and in the file', () => {
    const ass = captionsToAss(withText('Loud', { uppercase: true }), { width: 320, height: 180 });
    expect(ass).toContain('LOUD');
    expect(ass).not.toContain('Loud');
  });

  it('truncates to centiseconds', () => {
    const ass = captionsToAss(withText('x', { fontSize: 48 }), { width: 320, height: 180 });
    expect(ass).toContain('Dialogue: 0,0:00:00.00,0:00:02.00,T0,,0,0,0,,x');
  });
});
