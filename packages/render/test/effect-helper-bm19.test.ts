import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { EffectHelper, readHelperFrame, writeHelperFrame } from '../src/index.js';

const helperPath = fileURLToPath(new URL('./fixtures/echo-helper.mjs', import.meta.url));

describe('BM19 external effect helper protocol', () => {
  it('starts a helper, describes its effects and renders a frame in place', async () => {
    const helper = await EffectHelper.start({ command: process.execPath, args: [helperPath], timeoutMs: 5000 });
    try {
      const hello = await helper.hello();
      expect(hello).toMatchObject({ name: 'Echo Helper', helper_version: '1.0', loads: ['ofx'] });
      const described = await helper.describe();
      expect(described.effects[0]!.manifest).toMatchObject({ id: 'test.invert', name: 'Invert' });
      expect(described.errors).toEqual([]);

      const ref = { offset: 0, width: 2, height: 1, origin: [0, 0] as [number, number], scale: 1 };
      const pixels = new Float32Array([0.25, 0.5, 0.75, 1, 0.1, 0.2, 0.3, 0.5]);
      await writeHelperFrame(helper.framesPath, ref, pixels);
      const result = await helper.render({
        effect: 'test.invert',
        instance: 1,
        time: 0,
        frame: ref,
        layer_size: [2, 1],
        flat: [1],
      });
      expect(result).toEqual({ ok: true });
      const out = await readHelperFrame(helper.framesPath, ref);
      expect(out[0]).toBeCloseTo(0.75, 5);
      expect(out[1]).toBeCloseTo(0.5, 5);
      expect(out[2]).toBeCloseTo(0.25, 5);
      expect(out[3]).toBeCloseTo(1, 5);
      expect(out[4]).toBeCloseTo(0.9, 5);
      expect(out[7]).toBeCloseTo(0.5, 5);

      await helper.ping();
      helper.destroy(1);
      const failed = await helper.render({ effect: 'test.fail', instance: 2, time: 0, frame: ref, layer_size: [2, 1], flat: [] });
      expect(failed).toEqual({ ok: false, error: 'test failure' });
    } finally {
      await helper.close();
    }
  });

  it('fails a request on timeout and closes cleanly', async () => {
    const helper = await EffectHelper.start({
      command: process.execPath,
      args: [helperPath],
      timeoutMs: 300,
      env: { XUEMINT_TEST_HANG: '1' },
    });
    await helper.hello();
    await expect(helper.ping()).rejects.toMatchObject({ code: 'IO_FAILED', message: expect.stringContaining('did not reply') });
    await helper.close();
  });

  it('rejects a frame buffer that does not match the image ref', async () => {
    const ref = { offset: 0, width: 2, height: 2, origin: [0, 0] as [number, number], scale: 1 };
    await expect(writeHelperFrame('unused.bin', ref, new Float32Array(4))).rejects.toMatchObject({ code: 'INVALID_ARGS' });
  });
});
