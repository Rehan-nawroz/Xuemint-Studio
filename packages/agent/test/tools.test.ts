import { describe, expect, it } from 'vitest';
import { ProjectStore } from '@xuemint/core';
import { buildTools } from '@xuemint/mcp';
import { providerTools, riskOf, riskOfCall, summarizeCall } from '../src/tools.js';

const deps = { storeFor: (path: string) => ProjectStore.open(path, { probe: async () => ({ kind: 'video' as const, duration: 1, width: 1, height: 1, hasAudio: false }) }), render: async () => ({ outPath: '', duration: 0, frames: 0 }) };

describe('agent tool definitions', () => {
  it('describes every operation and marks replace destructive', async () => {
    const definitions = await buildTools(deps);
    expect(definitions.map((definition) => definition.name)).toEqual(
      expect.arrayContaining(['project_read', 'project_apply', 'project_render']),
    );
    expect(definitions.find((definition) => definition.name === 'project_replace')!.annotations.destructiveHint).toBe(true);
    expect(providerTools(definitions).find((tool) => tool.name === 'project_apply')!.parameters).toMatchObject({ type: 'object' });
  });

  it('derives risk from annotations and from the batch itself', async () => {
    const definitions = await buildTools(deps);
    const byName = (name: string) => definitions.find((definition) => definition.name === name)!;
    expect(riskOf(byName('project_read'))).toBe('read');
    expect(riskOf(byName('clip_add'))).toBe('write');
    expect(riskOf(byName('clip_remove'))).toBe('destructive');
    const apply = byName('project_apply');
    expect(riskOfCall(apply, { ops: [{ op: 'clip.add', args: {} }] })).toBe('write');
    expect(riskOfCall(apply, { ops: [{ op: 'clip.add', args: {} }, { op: 'track.remove', args: {} }] })).toBe('destructive');
    expect(riskOfCall(apply, { ops: [{ op: 'project.replace', args: {} }] })).toBe('destructive');
  });

  it('summarizes a batch by its operations and affected ids', async () => {
    const apply = (await buildTools(deps)).find((definition) => definition.name === 'project_apply')!;
    const summary = summarizeCall(apply, {
      ops: [
        { op: 'clip.remove', args: { clipId: 'clp_a' } },
        { op: 'track.remove', args: { trackId: 'trk_b' } },
      ],
    });
    expect(summary).toContain('clip.remove');
    expect(summary).toContain('track.remove');
    expect(summary).toContain('clp_a');
  });
});
