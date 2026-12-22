import { describe, expect, it } from 'vitest';
import { SCHEMA_VERSION, parseProject } from '../src/index.js';

const clipDoc = (clip: Record<string, unknown>) => ({
  schemaVersion: SCHEMA_VERSION,
  id: 'prj_abc12345',
  name: 'Demo',
  width: 1920,
  height: 1080,
  fps: 30,
  background: '#0F1F1B',
  revision: 0,
  updatedAt: '2026-01-01T00:00:00.000Z',
  assets: [],
  tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_1', start: 0, duration: 4, in: 0, ...clip }] }],
});

const TEXT = { value: 'Hi', align: 'center', fontSize: 48, color: '#FFFFFF' };

describe('above-text layering schema', () => {
  it('defaults a picture clip to drawing under the text and keeps true', () => {
    expect(parseProject(clipDoc({})).tracks[0]!.clips[0]!.aboveText).toBe(false);
    expect(parseProject(clipDoc({ aboveText: true })).tracks[0]!.clips[0]!.aboveText).toBe(true);
    expect(parseProject(clipDoc({ aboveText: false })).tracks[0]!.clips[0]!.aboveText).toBe(false);
  });

  it('refuses above-text layering on text clips and rejects non-booleans', () => {
    expect(() => parseProject(clipDoc({ assetId: null, text: TEXT, aboveText: true }))).toThrow(
      /Above text is for picture clips/i,
    );
    /* Text is already above everything, so a false flag is accepted. */
    expect(() => parseProject(clipDoc({ assetId: null, text: TEXT, aboveText: false }))).not.toThrow();
    expect(() => parseProject(clipDoc({ aboveText: 'yes' }))).toThrow();
    expect(() => parseProject(clipDoc({ aboveText: 1 }))).toThrow();
  });
});
