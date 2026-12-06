import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ProjectStore } from '@xuemint/core';
import { buildTools, type ToolDefinition } from '@xuemint/mcp';
import { parseProject, serializeProject } from '@xuemint/schema';
import { runTurn } from '../src/turn.js';
import type { AgentEvent } from '../src/turn.js';
import type { ModelProvider, ProviderEvent } from '../src/types.js';

const stubProbe = async () => ({ kind: 'video' as const, duration: 10, width: 320, height: 180, hasAudio: true });

function document(revision = 1) {
  return parseProject({
    schemaVersion: 3,
    id: 'prj_turn',
    name: 'Turn film',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [{ id: 'clp_a', assetId: 'ast_a', start: 0, duration: 5 }],
      },
    ],
    assets: [{ id: 'ast_a', kind: 'video', path: 'assets/ast_a.mp4', duration: 10, width: 320, height: 180 }],
    revision,
    updatedAt: new Date(0).toISOString(),
  });
}

function call(name: string, args: Record<string, unknown>, id = 'call_1'): ProviderEvent {
  return { type: 'tool-call', call: { id, name, arguments: JSON.stringify(args) } };
}

function toolTurn(...events: ProviderEvent[]): ProviderEvent[] {
  return [...events, { type: 'done', reason: 'tool-calls' }];
}

function textTurn(text: string): ProviderEvent[] {
  return [{ type: 'text', delta: text }, { type: 'done', reason: 'stop' }];
}

function scripted(turns: ProviderEvent[][]): ModelProvider {
  return {
    id: 'scripted',
    async *complete() {
      const next = turns.shift() ?? textTurn('');
      yield* next;
    },
  };
}

async function collect(stream: AsyncIterable<AgentEvent>): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

async function readProject(path: string) {
  const store = await ProjectStore.open(path, { probe: stubProbe });
  try {
    return store.read();
  } finally {
    await store.close();
  }
}

let root: string;
let dir: string;
let tools: ToolDefinition[];

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint turn '));
  dir = join(root, 'film');
  await mkdir(join(dir, 'assets'), { recursive: true });
  await writeFile(join(dir, 'assets', 'ast_a.mp4'), 'not real media');
  await writeFile(join(dir, 'project.json'), serializeProject(document()));
  tools = await buildTools({ storeFor: (path) => ProjectStore.open(path, { probe: stubProbe }), render: async () => ({ outPath: '', duration: 0, frames: 0 }) });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('runTurn', () => {
  it('runs a read, then a write, and reports the new revision', async () => {
    const provider = scripted([
      toolTurn(call('project_read', { project: dir }, 'read_1')),
      toolTurn(
        call(
          'project_apply',
          { project: dir, baseRevision: 1, ops: [{ op: 'clip.remove', args: { clipId: 'clp_a' } }] },
          'write_1',
        ),
      ),
      textTurn('Removed the clip.'),
    ]);
    const events = await collect(runTurn({ provider, tools, messages: [], revision: 1, approve: async () => true }));
    expect(events.filter((event) => event.type === 'tool-result').at(-1)!.revision).toBe(2);
    expect(events.at(-1)).toMatchObject({ type: 'done', reason: 'stop' });
    expect((await readProject(dir)).revision).toBe(2);
  });

  it('takes the project from inside the operations when the call omits it', async () => {
    const provider = scripted([
      toolTurn(
        call(
          'project_apply',
          /* The directory repeated inside every operation is the batch's own. */
          { ops: [{ op: 'clip.remove', args: { clipId: 'clp_a', project: dir, baseRevision: 1 } }] },
          'write_2',
        ),
      ),
      textTurn('Removed the clip.'),
    ]);
    const events = await collect(runTurn({ provider, tools, messages: [], revision: 1, approve: async () => true }));
    expect(events.filter((event) => event.type === 'tool-result').at(-1)!.revision).toBe(2);
    expect((await readProject(dir)).revision).toBe(2);
  });

  it('names a missing argument instead of saying only Required', async () => {
    const provider = scripted([
      toolTurn(call('clip_add', { project: dir, trackId: 'trk_v1', assetId: 'ast_a' }, 'write_3')),
      textTurn('Missing start and duration.'),
    ]);
    const events = await collect(runTurn({ provider, tools, messages: [], revision: 1, approve: async () => true }));
    const result = JSON.parse(events.find((event) => event.type === 'tool-result')!.content);
    expect(result.message).toContain('missing required argument "start"');
    expect(result.message).toContain('missing required argument "duration"');
  });

  it('asks before a destructive batch and applies nothing when refused', async () => {
    const provider = scripted([
      toolTurn(
        call('project_apply', {
          project: dir,
          ops: [{ op: 'project.replace', args: { project: document() } }],
        }),
      ),
    ]);
    const events = await collect(runTurn({ provider, tools, messages: [], revision: 1, approve: async () => false }));
    expect(events.some((event) => event.type === 'approval')).toBe(true);
    expect((await readProject(dir)).revision).toBe(1);
  });

  it('hands a stale revision back to the model instead of retrying', async () => {
    await writeFile(join(dir, 'project.json'), serializeProject(document(2)));
    const provider = scripted([
      toolTurn(
        call('project_apply', {
          project: dir,
          baseRevision: 1,
          ops: [{ op: 'clip.remove', args: { clipId: 'clp_a' } }],
        }),
      ),
      textTurn('The project changed; I re-read it.'),
    ]);
    const events = await collect(runTurn({ provider, tools, messages: [], revision: 2, approve: async () => true }));
    const result = events.find((event) => event.type === 'tool-result')!;
    expect(JSON.parse(result.content)).toMatchObject({ ok: false, code: 'STALE_REVISION' });
    expect(result.content).toContain('Read the project again, then redo your change.');
    expect((await readProject(dir)).revision).toBe(2);
    expect(events.at(-1)).toMatchObject({ type: 'done', reason: 'stop' });
  });

  it('injects the current revision into a batch that omitted it', async () => {
    const provider = scripted([
      toolTurn(
        call('project_apply', {
          project: dir,
          ops: [{ op: 'clip.remove', args: { clipId: 'clp_a' } }],
        }),
      ),
      textTurn('Done.'),
    ]);
    const events = await collect(runTurn({ provider, tools, messages: [], revision: 1, approve: async () => true }));
    const result = events.find((event) => event.type === 'tool-result')!;
    expect(JSON.parse(result.content)).toMatchObject({ ok: true, revision: 2 });
  });

  it('stops at the model-call limit', async () => {
    const provider = scripted(Array.from({ length: 14 }, () => toolTurn(call('project_read', { project: dir }))));
    const events = await collect(runTurn({ provider, tools, messages: [], revision: 1, approve: async () => true, maxSteps: 2 }));
    expect(events.at(-1)).toMatchObject({ type: 'done', reason: 'limit' });
  });

  it('does not run a tool after cancellation', async () => {
    const controller = new AbortController();
    const provider: ModelProvider = {
      id: 'cancel',
      async *complete() {
        controller.abort();
        yield call('project_apply', { project: dir, ops: [{ op: 'clip.remove', args: { clipId: 'clp_a' } }] });
        yield { type: 'done', reason: 'tool-calls' };
      },
    };
    const events = await collect(
      runTurn({ provider, tools, messages: [], revision: 1, approve: async () => true, signal: controller.signal }),
    );
    expect(events.at(-1)).toMatchObject({ type: 'done', reason: 'cancelled' });
    expect((await readProject(dir)).revision).toBe(1);
  });
});