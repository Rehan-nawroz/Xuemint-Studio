import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  EffectHelper,
  HELPER_BLOCKLIST_FILE,
  HelperBlocklist,
  ManagedHelper,
  readHelperFrame,
  writeHelperFrame,
  type HelperImageRef,
} from '../src/index.js';

const helperPath = fileURLToPath(new URL('./fixtures/rank9-helper.mjs', import.meta.url));
const frameRef = (): HelperImageRef => ({ offset: 0, width: 2, height: 1, origin: [0, 0], scale: 1 });

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint rank9 helper '));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function startHelper(extra: { timeoutMs?: number; env?: Record<string, string | undefined> } = {}) {
  return EffectHelper.start({
    command: process.execPath,
    args: [helperPath],
    timeoutMs: extra.timeoutMs ?? 5000,
    ...(extra.env === undefined ? {} : { env: extra.env }),
  });
}

describe('rank 9 helper callbacks, padding and loads', () => {
  it('answers input_at, layer_input and params_at callbacks during render', async () => {
    const helper = await startHelper();
    try {
      await helper.hello();
      const ref = frameRef();
      const basePixels = () => new Float32Array([0.1, 0.2, 0.3, 1, 0.4, 0.5, 0.6, 1]);
      const callbackPixels = new Float32Array([0.2, 0.3, 0.4, 1, 0.5, 0.6, 0.7, 1]);
      const times: number[] = [];
      await writeHelperFrame(helper.framesPath, ref, basePixels());
      const input = await helper.render(
        { effect: 'test.callback', instance: 1, time: 2.5, frame: ref, layer_size: [2, 1], flat: [] },
        {
          inputAt: (time) => {
            times.push(time);
            return { pixels: callbackPixels, width: 2, height: 1, origin: [0.25, 0.5], scale: 0.5 };
          },
        },
      );
      expect(input).toEqual({ ok: true });
      expect(times).toEqual([2.5]);
      const copied = await readHelperFrame(helper.framesPath, ref);
      expect(Array.from(copied)).toEqual(Array.from(callbackPixels));

      await writeHelperFrame(helper.framesPath, ref, basePixels());
      const nullInput = await helper.render(
        { effect: 'test.callback', instance: 1, time: 1, frame: ref, layer_size: [2, 1], flat: [] },
        { inputAt: () => null },
      );
      expect(nullInput).toEqual({ ok: true });
      const zeroed = await readHelperFrame(helper.framesPath, ref);
      expect(zeroed[0]).toBe(0);
      expect(zeroed[1]).toBe(0);
      expect(zeroed[2]).toBe(0);
      expect(zeroed[3]).toBe(1);

      await writeHelperFrame(helper.framesPath, ref, basePixels());
      const layerParams: Array<[string, number]> = [];
      const layer = await helper.render(
        { effect: 'test.layer', instance: 1, time: 0.75, frame: ref, layer_size: [2, 1], flat: [] },
        {
          layerInput: (param, time) => {
            layerParams.push([param, time]);
            return { pixels: callbackPixels, width: 2, height: 1 };
          },
        },
      );
      expect(layer).toEqual({ ok: true });
      expect(layerParams).toEqual([['source', 0.75]]);
      expect(Array.from(await readHelperFrame(helper.framesPath, ref))).toEqual(Array.from(callbackPixels));

      await writeHelperFrame(helper.framesPath, ref, basePixels());
      const paramTimes: number[] = [];
      const scaled = await helper.render(
        { effect: 'test.params', instance: 1, time: 3, frame: ref, layer_size: [2, 1], flat: [] },
        {
          paramsAt: (time) => {
            paramTimes.push(time);
            return { flat: [0.5], texts: ['label'] };
          },
        },
      );
      expect(scaled).toEqual({ ok: true });
      expect(paramTimes).toEqual([3]);
      const scaledPixels = await readHelperFrame(helper.framesPath, ref);
      expect(scaledPixels[0]).toBeCloseTo(0.05, 5);
      expect(scaledPixels[4]).toBeCloseTo(0.2, 5);

      await writeHelperFrame(helper.framesPath, ref, basePixels());
      const defaults = await helper.render(
        { effect: 'test.params', instance: 1, time: 0, frame: ref, layer_size: [2, 1], flat: [] },
        { paramsAt: () => null },
      );
      expect(defaults).toEqual({ ok: true });
      expect((await readHelperFrame(helper.framesPath, ref))[0]).toBeCloseTo(0.1, 5);

      await writeHelperFrame(helper.framesPath, ref, basePixels());
      const failedCallback = await helper.render(
        { effect: 'test.callback', instance: 1, time: 0, frame: ref, layer_size: [2, 1], flat: [] },
        {
          inputAt: () => {
            throw new Error('missing input');
          },
        },
      );
      expect(failedCallback).toMatchObject({ ok: false, error: expect.stringContaining('missing input') });

      await writeHelperFrame(helper.framesPath, ref, basePixels());
      const healthy = await helper.render(
        { effect: 'test.invert', instance: 1, time: 0, frame: ref, layer_size: [2, 1], flat: [1] },
      );
      expect(healthy).toEqual({ ok: true });
      expect((await readHelperFrame(helper.framesPath, ref))[0]).toBeCloseTo(0.9, 5);
    } finally {
      await helper.close();
    }
  });

  it('asks for padding, validates the cap and loads effect bundles', async () => {
    const helper = await startHelper();
    try {
      await helper.hello();
      const described = await helper.describe();
      expect(described.effects.map((effect) => effect.manifest.id)).toContain('test.pad');
      const ref = frameRef();
      const pixels = await helper.padding({
        effect: 'test.pad',
        instance: 1,
        time: 0,
        layer_size: [2, 1],
        flat: [1],
      });
      expect(pixels).toBe(12);
      await expect(
        helper.padding({ effect: 'test.pad.big', instance: 1, time: 0, layer_size: [2, 1], flat: [] }),
      ).rejects.toMatchObject({ code: 'PLUGIN_INVALID', message: expect.stringContaining('4096') });
      await expect(
        helper.padding({ effect: 'test.invert', instance: 1, time: 0, layer_size: [2, 1], flat: [] }),
      ).rejects.toMatchObject({ code: 'PLUGIN_INVALID', message: expect.stringContaining('refused padding') });

      const loaded = await helper.load('bundle.ofx');
      expect(loaded.effects.map((effect) => effect.manifest.id)).toEqual(['test.loaded']);
      expect(loaded.errors).toEqual([]);
      await expect(helper.load('missing.ofx')).rejects.toMatchObject({
        code: 'PLUGIN_INVALID',
        message: expect.stringContaining('refused load'),
      });
      await writeHelperFrame(helper.framesPath, ref, new Float32Array([0.2, 0.2, 0.2, 1, 0.4, 0.4, 0.4, 1]));
      const rendered = await helper.render({
        effect: 'test.loaded',
        instance: 1,
        time: 0,
        frame: ref,
        layer_size: [2, 1],
        flat: [0.5],
      });
      expect(rendered).toEqual({ ok: true });
      expect((await readHelperFrame(helper.framesPath, ref))[0]).toBeCloseTo(0.9, 5);
    } finally {
      await helper.close();
    }
  });
});

describe('rank 9 managed helpers, restart bookkeeping and blocklist', () => {
  it('turns an effect off after three crashes, persists the blocklist and clears it', async () => {
    const blocklist = await HelperBlocklist.open({ stateDir: root });
    const managed = new ManagedHelper({
      command: process.execPath,
      args: [helperPath],
      timeoutMs: 3000,
      blocklist,
    });
    try {
      const status = await managed.start();
      expect(status).toMatchObject({
        name: 'Rank Nine Helper',
        version: '1.0',
        loads: ['ofx', 'bundle'],
        running: true,
        restarts: 0,
        blocked: [],
      });
      expect(status.effects).toContain('test.invert');

      const ref = frameRef();
      const request = { effect: 'test.invert', instance: 1, time: 0, frame: ref, layer_size: [2, 1] as [number, number], flat: [1] };
      await writeHelperFrame(managed.framesPath!, ref, new Float32Array([0.2, 0.2, 0.2, 1, 0.4, 0.4, 0.4, 1]));
      expect(await managed.render('test.invert', request)).toEqual({ ok: true });

      const refused = await managed.render('test.fail', { ...request, effect: 'test.fail', flat: [] });
      expect(refused).toEqual({ ok: false, error: 'refused frame' });
      expect(managed.status().running).toBe(true);
      expect(managed.status().restarts).toBe(0);
      expect(blocklist.crashCount('test.fail')).toBe(0);

      const first = await managed.render('test.crash', { ...request, effect: 'test.crash' });
      expect(first).toMatchObject({ ok: false, error: expect.stringContaining('exited') });
      expect(managed.status().running).toBe(false);
      expect(managed.status().restarts).toBe(0);

      const second = await managed.render('test.crash', { ...request, effect: 'test.crash' });
      expect(second.ok).toBe(false);
      expect(managed.status().restarts).toBe(1);
      expect(blocklist.crashCount('test.crash')).toBe(2);

      const third = await managed.render('test.crash', { ...request, effect: 'test.crash' });
      expect(third).toMatchObject({ ok: false, error: expect.stringContaining('turned off after 3 crashes') });
      expect(managed.status().restarts).toBe(2);
      expect(blocklist.isBlocked('test.crash')).toBe(true);
      expect(managed.status().blocked).toEqual(['test.crash']);

      const file = await readFile(join(root, HELPER_BLOCKLIST_FILE), 'utf8');
      expect(file).toContain('test.crash');
      expect(file).toContain('# Effects turned off');
      const reloaded = await HelperBlocklist.open({ stateDir: root });
      expect(reloaded.isBlocked('test.crash')).toBe(true);
      expect(reloaded.blocked()).toEqual(['test.crash']);

      const fourth = await managed.render('test.crash', { ...request, effect: 'test.crash' });
      expect(fourth).toMatchObject({ ok: false, error: expect.stringContaining('turned off') });
      expect(managed.status().restarts).toBe(2);
      expect(await managed.padding('test.crash', { effect: 'test.crash', instance: 1, time: 0, layer_size: [2, 1], flat: [] })).toBe(0);

      await managed.clearBlocklist();
      expect(blocklist.blocked()).toEqual([]);
      expect((await readFile(join(root, HELPER_BLOCKLIST_FILE), 'utf8')).includes('test.crash')).toBe(false);
    } finally {
      await managed.stop();
    }
  });

  it('restarts after a crash, replays loaded bundles and renders the next frame', async () => {
    const counter = join(root, 'counter.txt');
    const loadLog = join(root, 'loads.txt');
    const managed = new ManagedHelper({
      command: process.execPath,
      args: [helperPath],
      timeoutMs: 3000,
      env: { XUEMINT_TEST_COUNTER: counter, XUEMINT_TEST_LOAD_LOG: loadLog },
    });
    try {
      await managed.start();
      const loaded = await managed.load('bundle.ofx');
      expect(loaded.effects.map((effect) => effect.manifest.id)).toEqual(['test.loaded']);
      expect(managed.status().effects).toContain('test.loaded');

      const ref = frameRef();
      const request = { effect: 'test.crash_once', instance: 1, time: 0, frame: ref, layer_size: [2, 1] as [number, number], flat: [1] };
      const crashed = await managed.render('test.crash_once', request);
      expect(crashed.ok).toBe(false);
      expect(managed.status().running).toBe(false);
      expect(managed.status().restarts).toBe(0);

      const recovered = await managed.render('test.crash_once', request);
      expect(recovered).toEqual({ ok: true });
      expect(managed.status().running).toBe(true);
      expect(managed.status().restarts).toBe(1);
      expect(managed.status().effects).toContain('test.loaded');
      expect((await readFile(counter, 'utf8')).trim()).toBe('2');
      expect((await readFile(loadLog, 'utf8')).trim().split(/\r?\n/)).toEqual(['bundle.ofx', 'bundle.ofx']);
    } finally {
      await managed.stop();
    }
  });

  it('caps restarts per minute and restarts an idle helper that misses its heartbeat', async () => {
    let clock = 1000;
    const capped = new ManagedHelper({
      command: process.execPath,
      args: [helperPath],
      timeoutMs: 3000,
      maxRestartsPerMinute: 1,
      now: () => clock,
    });
    try {
      await capped.start();
      const ref = frameRef();
      const request = { effect: 'test.crash', instance: 1, time: 0, frame: ref, layer_size: [2, 1] as [number, number], flat: [] };
      expect((await capped.render('test.crash', request)).ok).toBe(false);
      expect((await capped.render('test.crash', request)).ok).toBe(false);
      expect(capped.status().restarts).toBe(1);
      const limited = await capped.render('test.crash', request);
      expect(limited).toMatchObject({ ok: false, error: expect.stringContaining('stays off') });
      expect(capped.status().restarts).toBe(1);
      expect(capped.status().running).toBe(false);
      clock += 61_000;
      const later = await capped.render('test.crash', request);
      expect(later.ok).toBe(false);
      expect(capped.status().restarts).toBe(2);
    } finally {
      await capped.stop();
    }

    let tick = 1000;
    const heartbeat = new ManagedHelper({
      command: process.execPath,
      args: [helperPath],
      timeoutMs: 3000,
      heartbeatAfterMs: 1000,
      heartbeatTimeoutMs: 150,
      env: { XUEMINT_TEST_PING_HANG: '1' },
      now: () => tick,
    });
    try {
      await heartbeat.start();
      tick = 5000;
      const ref = frameRef();
      const result = await heartbeat.render('test.invert', {
        effect: 'test.invert',
        instance: 1,
        time: 0,
        frame: ref,
        layer_size: [2, 1],
        flat: [1],
      });
      expect(result).toEqual({ ok: true });
      expect(heartbeat.status().restarts).toBe(1);
      expect(heartbeat.status().running).toBe(true);
    } finally {
      await heartbeat.stop();
    }
  });

  it('routes callbacks and padding through the managed helper', async () => {
    const managed = new ManagedHelper({ command: process.execPath, args: [helperPath], timeoutMs: 3000 });
    try {
      await managed.start();
      const ref = frameRef();
      const pixels = new Float32Array([0.2, 0.3, 0.4, 1, 0.5, 0.6, 0.7, 1]);
      await writeHelperFrame(managed.framesPath!, ref, new Float32Array(8));
      const result = await managed.render(
        'test.callback',
        { effect: 'test.callback', instance: 1, time: 1.5, frame: ref, layer_size: [2, 1], flat: [] },
        { inputAt: (time) => (time === 1.5 ? { pixels, width: 2, height: 1 } : null) },
      );
      expect(result).toEqual({ ok: true });
      expect(Array.from(await readHelperFrame(managed.framesPath!, ref))).toEqual(Array.from(pixels));
      expect(await managed.padding('test.pad', { effect: 'test.pad', instance: 1, time: 0, layer_size: [2, 1], flat: [] })).toBe(12);
      expect(await managed.padding('test.invert', { effect: 'test.invert', instance: 1, time: 0, layer_size: [2, 1], flat: [] })).toBe(0);
      expect(managed.status().error).toContain('refused padding');
    } finally {
      await managed.stop();
    }
  });
});
