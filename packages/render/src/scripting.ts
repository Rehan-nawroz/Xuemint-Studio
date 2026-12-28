import { createContext, runInContext } from 'node:vm';
import { XuemintError, type Project } from '@xuemint/schema';

/** One project operation a script asked for (applied through the normal store/ops pipeline). */
export type ScriptOp = { op: string; args: Record<string, unknown> };

export type ScriptResult = {
  result: unknown;
  ops: ScriptOp[];
  messages: string[];
};

export type ScriptOptions = {
  timeoutMs?: number;
};

const DEFAULT_TIMEOUT_MS = 1000;

/**
 * The scripting bootstrap builds the After Effects-style `app.project` object model inside the
 * sandbox from a plain JSON snapshot. `property(...).setValue(...)` records a `clip.update`
 * operation instead of mutating the project directly, so a script goes through the same
 * validation and history as every other edit.
 */
const BOOTSTRAP = `
const DATA = JSON.parse(__SNAPSHOT__);
const OPS = [];
const MESSAGES = [];
function mapProperty(name) {
  if (name === 'position') return 'position';
  if (name === 'inPoint' || name === 'in') return 'in';
  if (name === 'outPoint') return 'outPoint';
  return name;
}
function makeProperty(layer, rawName) {
  const name = mapProperty(rawName);
  return {
    name: name,
    get value() {
      if (name === 'position') return [layer._props.x, layer._props.y];
      if (name === 'inPoint' || name === 'in') return layer._props.in;
      if (name === 'outPoint') return layer._props.start + layer._props.duration;
      return layer._props[name];
    },
    setValue: function (v) {
      if (name === 'position') {
        if (!Array.isArray(v) || v.length < 2) throw new Error('position expects [x, y]');
        layer._props.x = v[0];
        layer._props.y = v[1];
        OPS.push({ op: 'clip.update', args: { clipId: layer._id, x: v[0], y: v[1] } });
        return;
      }
      if (name === 'outPoint') throw new Error('outPoint is read-only; set duration instead');
      if (name === 'inPoint' || name === 'in') {
        layer._props.in = v;
        OPS.push({ op: 'clip.update', args: { clipId: layer._id, in: v } });
        return;
      }
      layer._props[name] = v;
      const args = { clipId: layer._id };
      args[name] = v;
      OPS.push({ op: 'clip.update', args: args });
    }
  };
}
function makeLayer(entry) {
  const layer = {
    _id: entry.id,
    _props: entry.properties,
    name: entry.name,
    index: entry.index,
    start: entry.start,
    duration: entry.duration,
    inPoint: entry.start,
    outPoint: entry.start + entry.duration,
    property: function (name) { return makeProperty(layer, name); },
    setProperty: function (name, value) { makeProperty(layer, name).setValue(value); }
  };
  return layer;
}
const layers = DATA.layers.map(makeLayer);
const comp = {
  name: DATA.name,
  width: DATA.width,
  height: DATA.height,
  fps: DATA.fps,
  duration: DATA.duration,
  numLayers: layers.length,
  layers: layers,
  layer: function (nameOrIndex) {
    if (typeof nameOrIndex === 'number') return layers[nameOrIndex - 1];
    for (const l of layers) if (l.name === nameOrIndex) return l;
    return undefined;
  }
};
globalThis.app = {
  project: {
    name: DATA.name,
    width: DATA.width,
    height: DATA.height,
    fps: DATA.fps,
    duration: DATA.duration,
    numLayers: layers.length,
    layers: layers,
    comps: [comp],
    activeComp: comp,
    layer: comp.layer,
    renderQueue: { numItems: 0, items: [] }
  },
  version: 'xuemint-script-1'
};
globalThis.alert = function (message) { MESSAGES.push(String(message)); };
globalThis.write = function (message) { MESSAGES.push(String(message)); };
globalThis.__ops = OPS;
globalThis.__messages = MESSAGES;
`;

function snapshot(project: Project) {
  const layers: Array<{
    id: string;
    name: string;
    index: number;
    start: number;
    duration: number;
    properties: Record<string, number>;
  }> = [];
  let index = 1;
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      layers.push({
        id: clip.id,
        name: clip.id,
        index,
        start: clip.start,
        duration: clip.duration,
        properties: {
          x: clip.x,
          y: clip.y,
          scale: clip.scale,
          rotation: clip.rotation,
          opacity: clip.opacity,
          volume: clip.volume,
          start: clip.start,
          duration: clip.duration,
          in: clip.in,
        },
      });
      index += 1;
    }
  }
  const duration = project.tracks.reduce(
    (max, track) => Math.max(max, ...track.clips.map((clip) => clip.start + clip.duration), 0),
    0,
  );
  return {
    name: project.name,
    width: project.width,
    height: project.height,
    fps: project.fps,
    duration,
    layers,
  };
}

/**
 * Run an After Effects-style script against a project snapshot. The script sees `app.project`
 * (layers, comps, properties) and returns a JSON value; every `setValue` becomes a `clip.update`
 * operation in the result, ready to be applied with `project_apply` or `store.apply`.
 */
export function runScript(source: string, project: Project, options: ScriptOptions = {}): ScriptResult {
  if (source.trim().length === 0) throw new XuemintError('SCRIPT_ERROR', 'The script is empty.', {});
  if (source.length > 200000) throw new XuemintError('SCRIPT_ERROR', 'The script is longer than 200000 characters.', {});
  const timeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const vm = createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } });
  const json = JSON.stringify(JSON.stringify(snapshot(project)));
  runInContext(BOOTSTRAP.replace('__SNAPSHOT__', json), vm, { timeout });
  try {
    runInContext(`"use strict"; globalThis.__result = (function () {\n${source}\n})();`, vm, { timeout });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new XuemintError('SCRIPT_ERROR', `Script failed: ${message}`, {});
  }
  let packed: string;
  try {
    packed = runInContext(
      'JSON.stringify({ result: typeof __result === "undefined" ? null : __result, ops: __ops, messages: __messages })',
      vm,
      { timeout },
    ) as string;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new XuemintError('SCRIPT_ERROR', `Script result is not JSON-serializable: ${message}`, {});
  }
  const parsed = JSON.parse(packed) as { result: unknown; ops: ScriptOp[]; messages: string[] };
  return { result: parsed.result, ops: parsed.ops, messages: parsed.messages };
}
