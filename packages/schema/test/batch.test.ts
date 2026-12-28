import { describe, expect, it } from 'vitest';
import { applyBatchVariables, parseBatchRows, parseProject, resolveOutputTemplate } from '../src/index.js';

const project = parseProject({
  schemaVersion: 4,
  id: 'prj_batch1234',
  name: 'Batch',
  width: 640,
  height: 360,
  fps: 30,
  background: '#000000',
  revision: 0,
  updatedAt: '2026-01-01T00:00:00.000Z',
  tracks: [
    { id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_inst', compId: 'cmp_title', start: 0, duration: 2, templateValues: { title: 'Default' } }] },
    { id: 'trk_cap', kind: 'caption', clips: [{ id: 'clp_cap', start: 0, duration: 2, text: { value: 'Hello {{name}}' } }] },
  ],
  compositions: [
    {
      id: 'cmp_title',
      name: 'Title',
      tracks: [{ id: 'trk_t', kind: 'caption', clips: [{ id: 'clp_title', start: 0, duration: 2, text: { value: 'Title' } }] }],
    },
  ],
  templates: [
    {
      id: 'tpl_title',
      name: 'Title',
      compId: 'cmp_title',
      properties: [
        { id: 'title', label: 'Title', target: { clipId: 'clp_title', property: 'text' }, default: 'Title' },
        { id: 'size', label: 'Size', target: { clipId: 'clp_title', property: 'textSize' }, default: 64, minimum: 24, maximum: 120 },
      ],
    },
  ],
});

describe('BM13 batch render helpers', () => {
  it('parses rows from an array or a rows object and rejects bad input', () => {
    expect(parseBatchRows('[{"name":"Ada"},{"name":"Grace"}]')).toEqual([{ name: 'Ada' }, { name: 'Grace' }]);
    expect(parseBatchRows('{"rows":[{"name":"Ada"}]}')).toEqual([{ name: 'Ada' }]);
    expect(() => parseBatchRows('[]')).toThrow(/zero rows/);
    expect(() => parseBatchRows('[1]')).toThrow(/must be a JSON object/);
    expect(() => parseBatchRows('{"nope":true}')).toThrow(/rows/);
    expect(() => parseBatchRows('not json')).toThrow(/Invalid JSON/);
  });

  it('resolves output templates with index and row keys', () => {
    expect(resolveOutputTemplate('renders/{index}-{name}.mp4', { name: 'Ada' }, 0)).toBe('renders/0-Ada.mp4');
    expect(resolveOutputTemplate('renders/{name}-{score}.mp4', { name: 'Ada', score: 9 }, 3)).toBe('renders/Ada-9.mp4');
    expect(() => resolveOutputTemplate('renders/{missing}.mp4', { name: 'Ada' }, 0)).toThrow(/Missing value for placeholder \{missing\}/);
    expect(() => resolveOutputTemplate('renders/{list}.mp4', { list: [1] }, 0)).toThrow(/string, number or boolean/);
  });

  it('applies row variables to template clips and text placeholders without touching the original', () => {
    const result = applyBatchVariables(project, { title: 'Ada Lovelace', size: 80, name: 'Ada' });
    expect(result.unknown).toEqual([]);
    expect(result.changed.sort()).toEqual(['clp_cap', 'clp_inst']);
    const instance = result.project.tracks[0]!.clips[0]!;
    expect(instance.templateValues).toEqual({ title: 'Ada Lovelace', size: 80 });
    expect(result.project.tracks[1]!.clips[0]!.text!.value).toBe('Hello Ada');
    expect(project.tracks[0]!.clips[0]!.templateValues).toEqual({ title: 'Default' });
    expect(project.tracks[1]!.clips[0]!.text!.value).toBe('Hello {{name}}');
  });

  it('reports unknown keys and rejects values that do not fit the template property', () => {
    const result = applyBatchVariables(project, { title: 'Ada', extra: true });
    expect(result.unknown).toEqual(['extra']);
    expect(() => applyBatchVariables(project, { size: 5 })).toThrow(/at least 24/);
    expect(() => applyBatchVariables(project, { title: 42 })).toThrow(/must be text/);
    expect(() => applyBatchVariables(project, { title: { nested: true } })).toThrow(/string, number or boolean/);
  });
});
