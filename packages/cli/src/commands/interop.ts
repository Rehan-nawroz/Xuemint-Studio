import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { exportEdl, exportFcpxml, exportOtio, importLottie, importSvg, shapePlacementOps, titlePlacementOps } from '@xuemint/core';
import { XuemintError } from '@xuemint/schema';
import { UsageError, number, value } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

function readText(file: string, cwd: string, dir: string): string {
  for (const base of [cwd, dir]) {
    try {
      return readFileSync(resolve(base, file), 'utf8');
    } catch {
      continue;
    }
  }
  throw new UsageError(`cannot read file "${file}"`);
}

/**
 * Interchange: import Lottie animations and SVG drawings as editable shape/text layers, and
 * export the timeline as FCPXML 1.9, OpenTimelineIO JSON or a CMX3600 EDL.
 */
export async function interopCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed, io } = context;
  const action = parsed.positionals[1];
  if (action === 'lottie' || action === 'svg') {
    const file = value(parsed, 'file');
    if (file === undefined) throw new UsageError(`interop ${action} needs --file <path>`);
    const text = readText(file, io.cwd, store.dir);
    const at = number(parsed, 'at', 0);
    const track = value(parsed, 'track');
    const project = store.read();
    if (action === 'lottie') {
      let data: unknown;
      try {
        data = JSON.parse(text) as unknown;
      } catch {
        throw new XuemintError('INVALID_ARGS', 'The Lottie file is not valid JSON.', {});
      }
      const imported = importLottie(data);
      const duration = number(parsed, 'duration', Math.max(0.1, imported.duration));
      const ops: Array<{ op: string; args: unknown }> = [];
      let shapeClipId: string | null = null;
      if (imported.shapes.length > 0) {
        const placement = shapePlacementOps(project, at, duration, imported.shapes[0]!.kind, track);
        ops.push(...placement.ops);
        ops.push({ op: 'clip.setShape', args: { clipId: placement.clipId, shape: { shapes: imported.shapes } } });
        shapeClipId = placement.clipId;
      }
      const textClipIds: string[] = [];
      for (const draft of imported.texts.slice(0, 8)) {
        const placement = titlePlacementOps(project, at, duration);
        ops.push(...placement.ops);
        ops.push({
          op: 'clip.setText',
          args: {
            clipId: placement.clipId,
            value: draft.value,
            fontSize: draft.fontSize,
            color: draft.color,
            x: draft.x,
            y: draft.y,
          },
        });
        textClipIds.push(placement.clipId);
      }
      if (ops.length === 0) {
        throw new XuemintError('INVALID_ARGS', 'The Lottie file has no shape or text layers to import.', { skipped: imported.skipped });
      }
      const result = await store.apply({ author, ops });
      const report = {
        ok: true,
        width: imported.width,
        height: imported.height,
        fps: imported.fps,
        duration,
        shapes: imported.shapes.length,
        texts: imported.texts.length,
        skipped: imported.skipped,
        shapeClipId,
        textClipIds,
        revision: result.project.revision,
      };
      return {
        project: result.project,
        note: `Imported ${imported.shapes.length} shape(s) and ${imported.texts.length} text layer(s) from Lottie.`,
        ...(parsed.switches.has('json') ? { raw: JSON.stringify(report) } : {}),
      };
    }
    const imported = importSvg(text);
    if (imported.shapes.length === 0) {
      throw new XuemintError('INVALID_ARGS', 'The SVG file has no rect, circle, ellipse, polygon, polyline or path shapes to import.', {});
    }
    const duration = number(parsed, 'duration', 3);
    const placement = shapePlacementOps(project, at, duration, imported.shapes[0]!.kind, track);
    const ops = [...placement.ops, { op: 'clip.setShape', args: { clipId: placement.clipId, shape: { shapes: imported.shapes } } }];
    const result = await store.apply({ author, ops });
    const report = {
      ok: true,
      width: imported.width,
      height: imported.height,
      viewBox: imported.viewBox,
      shapes: imported.shapes.length,
      clipId: placement.clipId,
      revision: result.project.revision,
    };
    return {
      project: result.project,
      note: `Imported ${imported.shapes.length} shape(s) from SVG into ${placement.clipId}.`,
      ...(parsed.switches.has('json') ? { raw: JSON.stringify(report) } : {}),
    };
  }
  if (action === 'fcpxml' || action === 'otio' || action === 'edl') {
    const project = store.read();
    const text = action === 'fcpxml' ? exportFcpxml(project) : action === 'otio' ? exportOtio(project) : exportEdl(project);
    const out = value(parsed, 'out');
    if (out === undefined) return { project, note: '', raw: text };
    const target = resolve(store.dir, out);
    writeFileSync(target, text, 'utf8');
    return { project, note: `Wrote ${action.toUpperCase()} to ${out}.` };
  }
  throw new UsageError('interop needs an action: lottie, svg, fcpxml, otio or edl');
}
