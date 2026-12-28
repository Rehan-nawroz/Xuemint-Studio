import { describe, expect, it } from 'vitest';
import { evaluateExpression, evaluateProjectExpression, runScript } from '../src/index.js';
import { makeProject, videoAsset } from './fixtures.js';

function oneClip(x = 0.25) {
  return makeProject({
    assets: [videoAsset],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [
          { id: 'clp_1', assetId: 'ast_a', start: 0, duration: 2, in: 0, speed: 1, volume: 1, text: null, x } as never,
        ],
      },
    ],
  });
}

describe('BM3 expression engine', () => {
  it('evaluates arithmetic, time, value and helpers', () => {
    expect(evaluateExpression('time * 2', { time: 1.5 })).toBe(3);
    expect(evaluateExpression('value + 1', { time: 0, value: 0.5 })).toBe(1.5);
    expect(evaluateExpression('linear(time, 0, 1, 0, 10)', { time: 0.5 })).toBe(5);
    expect(evaluateExpression('ease(time, 0, 1, 0, 10)', { time: 0.5 })).toBe(5);
    expect(evaluateExpression('clamp(value, 0, 1)', { time: 0, value: 3 })).toBe(1);
    expect(evaluateExpression('[value, value * 2]', { time: 0, value: 0.5 })).toEqual([0.5, 1]);
    expect(evaluateExpression('length([3, 4])', { time: 0 })).toBe(5);
    expect(evaluateExpression('Math.round(timeToFrames(1.5, 30))', { time: 0 })).toBe(45);
  });

  it('wiggles deterministically within the amplitude', () => {
    const a = evaluateExpression('wiggle(2, 0.05)', { time: 1.25, seed: 3 }) as number;
    const b = evaluateExpression('wiggle(2, 0.05)', { time: 1.25, seed: 3 }) as number;
    const c = evaluateExpression('wiggle(2, 0.05)', { time: 1.25, seed: 4 }) as number;
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(Math.abs(a)).toBeLessThanOrEqual(0.05);
  });

  it('loops keyframes with loopOut and loopIn', () => {
    const keyframes = [
      { time: 0, value: 0 },
      { time: 1, value: 10 },
    ];
    expect(evaluateExpression("loopOut('cycle')", { time: 1.5, value: 10, keyframes })).toBe(5);
    expect(evaluateExpression("loopOut('cycle')", { time: 2.25, value: 10, keyframes })).toBe(2.5);
    expect(evaluateExpression("loopOut('pingpong')", { time: 1.5, value: 10, keyframes })).toBe(5);
    expect(evaluateExpression("loopOut('offset')", { time: 1.5, value: 10, keyframes })).toBe(15);
    expect(evaluateExpression("loopIn('cycle')", { time: -0.25, value: 0, keyframes })).toBe(7.5);
  });

  it('reads other layers through thisComp.layer', () => {
    const project = oneClip(0.25);
    expect(evaluateProjectExpression(project, 'thisComp.layer("clp_1").x', { time: 0 })).toBe(0.25);
    expect(evaluateProjectExpression(project, 'thisComp.layer(1).transform.x + 0.5', { time: 0 })).toBe(0.75);
    expect(evaluateProjectExpression(project, 'thisLayer.x * 2', { time: 0, clipId: 'clp_1' })).toBe(0.5);
    expect(evaluateProjectExpression(project, 'thisComp.numLayers', { time: 0 })).toBe(1);
  });

  it('keeps the sandbox isolated from Node and stops runaway loops', () => {
    expect(evaluateExpression('typeof process === "undefined" ? 1 : 0', { time: 0 })).toBe(1);
    expect(evaluateExpression('typeof require === "undefined" ? 1 : 0', { time: 0 })).toBe(1);
    expect(() => evaluateExpression('process.exit(1)', { time: 0 })).toThrow(/EXPRESSION_ERROR|process/);
    expect(() => evaluateExpression('this.constructor.constructor("return process")()', { time: 0 })).toThrow();
    expect(() => evaluateExpression('while (true) {}', { time: 0 }, { timeoutMs: 20 })).toThrow(/Expression failed/);
    expect(() => evaluateExpression('"not a number"', { time: 0 })).toThrow(/number or an array/);
  });
});

describe('BM3 scripting API', () => {
  it('records clip.update operations from property setValue calls', () => {
    const project = oneClip(0.25);
    const outcome = runScript(
      `
      const layer = app.project.layer('clp_1');
      layer.property('x').setValue(0.75);
      layer.property('position').setValue([0.2, 0.3]);
      layer.setProperty('opacity', 0.5);
      alert('done');
      return { layers: app.project.numLayers, x: layer.property('x').value };
      `,
      project,
    );
    expect(outcome.result).toEqual({ layers: 1, x: 0.2 });
    expect(outcome.messages).toEqual(['done']);
    expect(outcome.ops).toEqual([
      { op: 'clip.update', args: { clipId: 'clp_1', x: 0.75 } },
      { op: 'clip.update', args: { clipId: 'clp_1', x: 0.2, y: 0.3 } },
      { op: 'clip.update', args: { clipId: 'clp_1', opacity: 0.5 } },
    ]);
  });

  it('exposes comps and blocks host access', () => {
    const project = oneClip();
    const outcome = runScript(
      `return { comp: app.project.activeComp.name, fps: app.project.fps, layers: app.project.activeComp.numLayers };`,
      project,
    );
    expect(outcome.result).toEqual({ comp: 'Demo', fps: 10, layers: 1 });
    expect(() => runScript('return process.env', project)).toThrow(/Script failed/);
    expect(() => runScript('while (true) {}', project, { timeoutMs: 20 })).toThrow(/Script failed/);
  });
});
