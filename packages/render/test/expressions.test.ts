import { describe, expect, it } from 'vitest';
import {
  evaluateExpression,
  evaluateProjectExpression,
  expressionCompFromProject,
  runScript,
} from '../src/index.js';
import { caption, makeProject, videoAsset } from './fixtures.js';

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

const richKeys = [
  { time: 0, value: 0 },
  { time: 1, value: 10 },
];

describe('BM3 expression array maths and completion value', () => {
  it('applies array-aware operators and compound assignments', () => {
    expect(evaluateExpression('[1, 2] + 10', { time: 0 })).toEqual([11, 12]);
    expect(evaluateExpression('[1, 2] * 2', { time: 0 })).toEqual([2, 4]);
    expect(evaluateExpression('10 - [1, 2]', { time: 0 })).toEqual([9, 8]);
    expect(evaluateExpression('-[1, 2]', { time: 0 })).toEqual([-1, -2]);
    expect(evaluateExpression('[1, 2] + [10, 20, 30]', { time: 0 })).toEqual([11, 22, 30]);
    expect(evaluateExpression('var a = [1, 2]; a += [10, 20]; a', { time: 0 })).toEqual([11, 22]);
    expect(evaluateExpression('var x = 3; x += 2; x', { time: 0 })).toBe(5);
    expect(evaluateExpression('2 ** 3 ** 2', { time: 0 })).toBe(512);
    expect(evaluateExpression('5 % 2', { time: 0 })).toBe(1);
    expect(evaluateExpression('("a" + 1).length', { time: 0 })).toBe(2);
  });

  it('returns the last statement value and supports blocks and return', () => {
    expect(evaluateExpression('const x = 5; x + 1', { time: 0 })).toBe(6);
    expect(evaluateExpression('if (time > 1) 10; else 20', { time: 0 })).toBe(20);
    expect(evaluateExpression('if (true) { 1 } else { 2 }', { time: 0 })).toBe(1);
    expect(evaluateExpression('time * 2;', { time: 1.5 })).toBe(3);
    expect(evaluateExpression('return value + 2;', { time: 0, value: 3 })).toBe(5);
    expect(evaluateExpression('let f = (x) => x * 2; f(4)', { time: 0 })).toBe(8);
    expect(evaluateExpression('function f(x) { return x + 1; } f(2)', { time: 0 })).toBe(3);
    expect(evaluateExpression('var a = /re/.test("re") ? 1 + 2 : 3 + 4; a', { time: 0 })).toBe(3);
  });
});

describe('BM3 expression interpolation, vector maths, random and helpers', () => {
  it('interpolates with ease, easeIn, easeOut, reversed times and arrays', () => {
    expect(evaluateExpression('linear(time, 0, 10)', { time: 0.5 })).toBe(5);
    expect(evaluateExpression('linear(time, 1, 0, 10, 0)', { time: 0.5 })).toBe(5);
    expect(evaluateExpression('linear(time, 1, 1, 10, 20)', { time: 0.5 })).toBe(10);
    expect(evaluateExpression('linear(time, [0, 0], [1, 1])', { time: 0.5 })).toEqual([0.5, 0.5]);
    expect(evaluateExpression('easeIn(time, 0, 1, 0, 10)', { time: 0.25 })).toBeCloseTo(1.09375, 9);
    expect(evaluateExpression('easeOut(time, 0, 1, 0, 10)', { time: 0.75 })).toBeCloseTo(8.90625, 9);
    expect(evaluateExpression('bezier(time, 0, 1, 0, 10, [0.25, 0.1, 0.25, 1])', { time: 0.5 })).toBeCloseTo(
      8.024033876954126,
      9,
    );
    expect(evaluateExpression('bezier(time, 0, 10, [0.25, 0.1, 0.25, 1])', { time: 0.5 })).toBeCloseTo(
      8.024033876954126,
      9,
    );
    expect(evaluateExpression('bezier(time, 0, 1, 0, 10, [0.25, 0.1])', { time: 0.5 })).toBe(5);
    expect(evaluateExpression('bezier(time, 0, 1, 0, 10)', { time: 0.5 })).toBe(5);
  });

  it('does vector maths with array-aware helpers', () => {
    expect(evaluateExpression('add([1, 2], 3)', { time: 0 })).toEqual([4, 5]);
    expect(evaluateExpression('sub(10, [1, 2])', { time: 0 })).toEqual([9, 8]);
    expect(evaluateExpression('mul([1, 2], [3, 4])', { time: 0 })).toEqual([3, 8]);
    expect(evaluateExpression('div([10, 20], 10)', { time: 0 })).toEqual([1, 2]);
    expect(evaluateExpression('clamp([0, 2], [0, 0], [1, 1])', { time: 0 })).toEqual([0, 1]);
    expect(evaluateExpression('dot([1, 2, 3], [4, 5, 6])', { time: 0 })).toBe(32);
    expect(evaluateExpression('cross([1, 0, 0], [0, 1, 0])', { time: 0 })).toEqual([0, 0, 1]);
    expect(evaluateExpression('length([1, 2], [4, 6])', { time: 0 })).toBe(5);
    expect(evaluateExpression('normalize([3, 4])', { time: 0 })).toEqual([0.6, 0.8]);
    expect(evaluateExpression('normalize([0, 0])', { time: 0 })).toEqual([0, 0]);
    expect(evaluateExpression('lookAt([0, 0, 0], [1, 0, 1])[1]', { time: 0 })).toBeCloseTo(45, 9);
    expect(evaluateExpression('lookAt([0, 0, 0], [0, 0, 1])', { time: 0 })).toEqual([0, 0, 0]);
    expect(evaluateExpression('degreesToRadians(180)', { time: 0 })).toBeCloseTo(Math.PI, 12);
    expect(evaluateExpression('radiansToDegrees(Math.PI)', { time: 0 })).toBeCloseTo(180, 12);
  });

  it('seeds random, gaussRandom and noise deterministically', () => {
    expect(evaluateExpression('seedRandom(1); [random(), random()]', { time: 0 })).toEqual(
      evaluateExpression('seedRandom(1); [random(), random()]', { time: 0 }),
    );
    expect(evaluateExpression('seedRandom(1); random()', { time: 2 })).not.toBe(
      evaluateExpression('seedRandom(1); random()', { time: 3 }),
    );
    expect(evaluateExpression('seedRandom(1, true); random()', { time: 2 })).toBe(
      evaluateExpression('seedRandom(1, true); random()', { time: 3 }),
    );
    expect(evaluateExpression('seedRandom(1); random(10)', { time: 0 })).toBeCloseTo(
      (evaluateExpression('seedRandom(1); random()', { time: 0 }) as number) * 10,
      9,
    );
    const arr = evaluateExpression('seedRandom(1); random([1, 2])', { time: 0 }) as number[];
    expect(arr).toHaveLength(2);
    expect(arr[0]).toBeLessThanOrEqual(1);
    expect(arr[1]).toBeLessThanOrEqual(2);
    const range = evaluateExpression('seedRandom(1); random([0, 0], [10, 10])', { time: 0 }) as number[];
    expect(range[0]).toBeGreaterThanOrEqual(0);
    expect(range[0]).toBeLessThanOrEqual(10);
    expect(evaluateExpression('seedRandom(1); gaussRandom()', { time: 0 })).toBe(
      evaluateExpression('seedRandom(1); gaussRandom()', { time: 0 }),
    );
    const g = evaluateExpression('seedRandom(2); gaussRandom()', { time: 0 }) as number;
    expect(Number.isFinite(g)).toBe(true);
    expect(g).toBeGreaterThan(-2);
    expect(g).toBeLessThan(3);
    const n0 = evaluateExpression('noise(0.5)', { time: 0 }) as number;
    const n1 = evaluateExpression('noise(0.51)', { time: 0 }) as number;
    expect(n0).toBe(evaluateExpression('noise(0.5)', { time: 0 }));
    expect(Math.abs(n0)).toBeLessThanOrEqual(1);
    expect(Math.abs(n1 - n0)).toBeLessThan(0.1);
    expect(Math.abs(evaluateExpression('noise([0.3, 4.2, -7.5])', { time: 0 }) as number)).toBeLessThanOrEqual(1);
    expect(Number.isFinite(evaluateExpression('noise(1e300)', { time: 0 }) as number)).toBe(true);
  });

  it('converts time and colours', () => {
    expect(evaluateExpression('timeToFrames(1.5, 30)', { time: 0 })).toBe(45);
    expect(evaluateExpression('timeToFrames(-0.5, 30)', { time: 0 })).toBe(-15);
    expect(evaluateExpression('timeToFrames(0.05, 30, true)', { time: 0 })).toBe(2);
    expect(evaluateExpression('timeToFrames(-0.05, 30, true)', { time: 0 })).toBe(-2);
    expect(evaluateExpression('timeToFrames()', { time: 1.5, frameRate: 30 })).toBe(45);
    expect(evaluateExpression('framesToTime(45, 30)', { time: 0 })).toBe(1.5);
    expect(evaluateExpression('framesToTime(45)', { time: 0, frameRate: 30 })).toBe(1.5);
    expect(evaluateExpression('Number(timeToTimecode(1.5, 30).split(":")[3])', { time: 0 })).toBe(15);
    expect(evaluateExpression('timeToTimecode(1.5, 30).length', { time: 0 })).toBe(10);
    expect(evaluateExpression('Number(timeToFeetAndFrames(1.5, 30, 16).split("+")[0])', { time: 0 })).toBe(2);
    expect(evaluateExpression('Number(timeToFeetAndFrames(1.5, 30, 16).split("+")[1])', { time: 0 })).toBe(13);
    expect(evaluateExpression('timeToCurrentFormat(1.5, 30).length', { time: 0 })).toBe(10);
    expect(evaluateExpression('rgbToHsl([1, 0, 0, 1])', { time: 0 })).toEqual([0, 1, 0.5, 1]);
    expect(evaluateExpression('hslToRgb([0, 1, 0.5, 1])', { time: 0 })).toEqual([1, 0, 0, 1]);
    expect(evaluateExpression('hexToRgb("#FF8000")', { time: 0 })).toEqual([1, 128 / 255, 0, 1]);
    expect(evaluateExpression('hexToRgb("#f80")', { time: 0 })).toEqual([1, 136 / 255, 0, 1]);
    expect(evaluateExpression('hexToRgb("0x00000080")[3]', { time: 0 })).toBeCloseTo(128 / 255, 12);
  });

  it('evaluates property methods on the current property', () => {
    const ctx = { time: 0.5, value: 5, keyframes: richKeys };
    expect(evaluateExpression('valueAtTime(0.25)', { time: 0, value: 5, keyframes: richKeys })).toBe(2.5);
    expect(evaluateExpression('velocityAtTime(0.5)', ctx)).toBeCloseTo(10, 6);
    expect(evaluateExpression('speedAtTime(0.5)', ctx)).toBeCloseTo(10, 6);
    expect(evaluateExpression('key(1).value', ctx)).toBe(0);
    expect(evaluateExpression('key(2).time', ctx)).toBe(1);
    expect(evaluateExpression('nearestKey(0.9).value', ctx)).toBe(10);
    expect(evaluateExpression('nearestKey(0.4).time', ctx)).toBe(0);
    expect(() => evaluateExpression('key(3).value', ctx)).toThrow(/out of range/);
    expect(evaluateExpression('smooth(0.2, 5)', ctx)).toBeCloseTo(5, 6);
    expect(evaluateExpression('smooth(0.2, 1)', ctx)).toBe(5);
    expect(evaluateExpression("loopOut('continue')", { time: 1.5, value: 10, keyframes: richKeys })).toBeCloseTo(15, 4);
    expect(evaluateExpression("loopOut('pingpong')", { time: 2.5, value: 10, keyframes: richKeys })).toBe(5);
    expect(evaluateExpression("loopIn('pingpong')", { time: -0.5, value: 0, keyframes: richKeys })).toBe(5);
    expect(evaluateExpression("loopIn('offset')", { time: -0.5, value: 0, keyframes: richKeys })).toBe(-5);
    expect(evaluateExpression("loopOutDuration('cycle', 0.5)", { time: 1.5, value: 10, keyframes: richKeys })).toBe(5);
    expect(evaluateExpression("loopInDuration('cycle', 0.5)", { time: -0.25, value: 0, keyframes: richKeys })).toBe(2.5);
    const arrayKeys = [
      { time: 0, value: [0, 0] as number[] },
      { time: 1, value: [10, 20] as number[] },
    ];
    expect(evaluateExpression("loopOut('cycle')", { time: 1.5, value: [10, 20], keyframes: arrayKeys })).toEqual([
      5, 10,
    ]);
    const speedKeys = [
      { time: 0, value: [0, 0] as number[] },
      { time: 1, value: [10, 20] as number[] },
    ];
    expect(evaluateExpression('speedAtTime(0.5)', { time: 0.5, value: [5, 10], keyframes: speedKeys })).toBeCloseTo(
      Math.hypot(10, 20),
      5,
    );
  });

  it('wiggles scalars and vectors deterministically, and posterizes time with keyframes', () => {
    const a = evaluateExpression('wiggle(2, 0.1)', { time: 1.25, value: [0, 0], seed: 3 }) as number[];
    const b = evaluateExpression('wiggle(2, 0.1)', { time: 1.25, value: [0, 0], seed: 3 }) as number[];
    const c = evaluateExpression('wiggle(2, 0.1)', { time: 1.25, value: [0, 0], seed: 4 }) as number[];
    expect(a).toHaveLength(2);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    for (const value of a) expect(Math.abs(value)).toBeLessThanOrEqual(0.1);
    const tw = evaluateExpression('temporalWiggle(2, 0.1)', { time: 0.5, value: 5, keyframes: richKeys }) as number;
    expect(tw).toBe(evaluateExpression('temporalWiggle(2, 0.1)', { time: 0.5, value: 5, keyframes: richKeys }));
    expect(tw).toBeGreaterThanOrEqual(4);
    expect(tw).toBeLessThanOrEqual(6);
    expect(
      evaluateExpression('posterizeTime(2); [time, value, thisProperty.value]', {
        time: 0.75,
        value: 7.5,
        keyframes: richKeys,
      }),
    ).toEqual([0.5, 5, 5]);
    expect(evaluateExpression('posterizeTime(0); time', { time: 0.75 })).toBe(0.75);
  });
});

describe('BM3 expression layer and comp object model', () => {
  function richProject() {
    return makeProject({
      width: 640,
      height: 360,
      fps: 30,
      assets: [videoAsset],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            {
              id: 'clp_1',
              assetId: 'ast_a',
              start: 0,
              duration: 2,
              in: 0,
              speed: 1,
              volume: 1,
              text: null,
              x: 0.25,
              y: 0.5,
              scale: 2,
              rotation: 90,
              opacity: 0.5,
              keyframes: {
                x: [
                  { at: 0, value: 0.2, ease: 'linear' },
                  { at: 1, value: 0.8, ease: 'linear' },
                ],
              },
              effects: [{ id: 'rgb-split', strength: 0.6 }],
            } as never,
          ],
        },
        caption('Hello world', 0, 2),
      ],
    });
  }

  it('samples keyframed project properties at the evaluation time', () => {
    const project = richProject();
    const snapshot = expressionCompFromProject(project, 0.5);
    expect(snapshot.layers[0]!.properties.x).toBeCloseTo(0.5, 9);
    expect(snapshot.layers[0]!.keyframes?.x).toEqual([
      { time: 0, value: 0.2 },
      { time: 1, value: 0.8 },
    ]);
    expect(evaluateProjectExpression(project, 'thisComp.layer("clp_1").x', { time: 0.5 })).toBeCloseTo(0.5, 9);
    expect(evaluateProjectExpression(project, 'thisLayer.x', { time: 0.5, clipId: 'clp_1' })).toBeCloseTo(0.5, 9);
    expect(evaluateProjectExpression(project, 'transform.position', { time: 0.5, clipId: 'clp_1' })).toEqual([
      0.5, 0.5,
    ]);
    expect(evaluateProjectExpression(project, 'thisComp.layer("clp_1").width', { time: 0.5 })).toBe(320);
    expect(evaluateProjectExpression(project, 'thisComp.layer("clp_1").height', { time: 0.5 })).toBe(180);
    expect(evaluateProjectExpression(project, 'thisComp.layer("clp_1").rotation', { time: 0.5 })).toBe(90);
    expect(evaluateProjectExpression(project, 'thisComp.layer("clp_1").opacity', { time: 0.5 })).toBe(0.5);
  });

  it('exposes layer transforms, source rectangles, text, effects and properties', () => {
    const project = richProject();
    const evalExpr = (expression: string, clipId = 'clp_1') =>
      evaluateProjectExpression(project, expression, { time: 0.5, clipId });
    expect(evalExpr('toComp([0, 0])')).toEqual([320, 180]);
    expect(evalExpr('toComp([10, 0])[0]')).toBeCloseTo(320, 6);
    expect(evalExpr('toComp([10, 0])[1]')).toBeCloseTo(200, 6);
    expect(evalExpr('toCompVec([10, 0])[0]')).toBeCloseTo(0, 6);
    expect(evalExpr('toCompVec([10, 0])[1]')).toBeCloseTo(20, 6);
    expect(evalExpr('fromComp(toComp([10, 20]))[0]')).toBeCloseTo(10, 6);
    expect(evalExpr('fromComp(toComp([10, 20]))[1]')).toBeCloseTo(20, 6);
    expect(evalExpr('fromCompVec(toCompVec([10, 0]))[0]')).toBeCloseTo(10, 6);
    expect(evalExpr('effect("rgb-split")("strength")')).toBe(0.6);
    expect(evalExpr('effect("missing")("strength")')).toBe(0);
    expect(evalExpr('thisLayer.property("x").valueAtTime(0.5)')).toBeCloseTo(0.5, 9);
    expect(evalExpr('thisLayer.property("x").numKeys')).toBe(2);
    expect(evalExpr('thisLayer.property("x").key(2).time')).toBe(1);
    expect(evalExpr('thisLayer.property("x").key(2).value')).toBe(0.8);
    expect(evalExpr('thisLayer.property("x").nearestKey(0.9).value')).toBe(0.8);
    expect(evalExpr('position[0]')).toBeCloseTo(0.5, 9);
    expect(evalExpr('width')).toBe(320);
    expect(evalExpr('toComp([0, 0])[0]')).toBeCloseTo(320, 6);
    expect(evalExpr('sourceRectAtTime(0, true).width')).toBe(320);
    expect(evalExpr('sourceRectAtTime(0, true).width', 'clp_cap')).toBeCloseTo(290.4, 9);
    expect(evalExpr('sourceRectAtTime(0, true).height', 'clp_cap')).toBeCloseTo(57.6, 9);
    expect(evalExpr('text.sourceText.value.length', 'clp_cap')).toBe(11);
    expect(evalExpr('text.sourceText.toString().length', 'clp_cap')).toBe(11);
    expect(evaluateProjectExpression(project, 'thisComp.numLayers', { time: 0.5 })).toBe(2);
    expect(evaluateProjectExpression(project, 'thisComp.displayStartTime', { time: 0.5 })).toBe(0);
    expect(evaluateProjectExpression(project, 'comp("Demo").name.length', { time: 0.5 })).toBe(4);
    expect(evaluateProjectExpression(project, 'thisComp.layer(2).name.length', { time: 0.5 })).toBe(7);
  });

  it('passes project layer keyframes and sampled values to thisProperty', () => {
    const project = richProject();
    expect(evaluateProjectExpression(project, 'value', { time: 0.5, clipId: 'clp_1', property: 'x' })).toBeCloseTo(
      0.5,
      9,
    );
    expect(evaluateProjectExpression(project, "loopOut('cycle')", { time: 1.5, clipId: 'clp_1', property: 'x' })).toBeCloseTo(
      0.5,
      9,
    );
    expect(
      evaluateProjectExpression(project, 'nearestKey(0.9).value', { time: 0.5, clipId: 'clp_1', property: 'x' }),
    ).toBe(0.8);
  });
});
