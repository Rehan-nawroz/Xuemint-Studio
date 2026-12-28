import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { boot, call, createProject, stop, type Boot } from './helpers.js';

let target: Boot;

beforeEach(async () => {
  target = await boot();
});

afterEach(async () => {
  await stop(target);
});

describe('control channel', () => {
  it('lists and describes the control command catalog', async () => {
    const listed = await call(target, 'GET', 'api/control/commands');
    expect(listed.status).toBe(200);
    const ids = (listed.body.commands as Array<{ id: string }>).map((command) => command.id);
    expect(ids.length).toBeGreaterThanOrEqual(29);
    expect(ids).toContain('clip.add');
    expect(ids).toContain('project.state');

    const readers = await call(target, 'GET', 'api/control/commands?readOnly=true');
    expect((readers.body.commands as Array<{ id: string }>).map((command) => command.id)).toEqual(['project.status', 'project.state']);

    const described = await call(target, 'GET', 'api/control/commands/clip.add');
    expect(described.status).toBe(200);
    expect(described.body.command.id).toBe('clip.add');
    expect(described.body.schema.required).toEqual(['trackId', 'start', 'duration']);

    const missing = await call(target, 'GET', 'api/control/commands/no.such.command');
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe('INVALID_ARGS');
  });

  it('executes commands against a project and reads its state', async () => {
    await createProject(target);
    const executed = await call(target, 'POST', 'api/projects/trip/control/execute', {
      command: 'track.add',
      params: { kind: 'video', name: 'B-roll' },
    });
    expect(executed.status).toBe(200);
    expect(executed.body).toMatchObject({ ok: true, command: 'track.add', ops: 1, revision: 1 });
    expect(executed.body.project.tracks.some((track: { name: string }) => track.name === 'B-roll')).toBe(true);

    const state = await call(target, 'GET', 'api/projects/trip/control/state');
    expect(state.status).toBe(200);
    expect(state.body.ok).toBe(true);
    expect(state.body.revision).toBe(1);
    expect(state.body.state.tracks.some((track: { name: string }) => track.name === 'B-roll')).toBe(true);

    const bad = await call(target, 'POST', 'api/projects/trip/control/execute', { command: 'no.such.command' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('INVALID_ARGS');

    const noCommand = await call(target, 'POST', 'api/projects/trip/control/execute', {});
    expect(noCommand.status).toBe(400);
  });
});
