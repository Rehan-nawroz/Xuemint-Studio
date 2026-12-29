import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import {
  anchor01,
  encodePng,
  exportAaf,
  exportBlenderCamera,
  exportEdl,
  exportFcpxml,
  exportLottie,
  exportOmf,
  exportOtio,
  fetchFigmaFile,
  imageClipOps,
  importAep,
  importFigma,
  importLottie,
  importPsd,
  importSvg,
  importTimeline,
  importVector,
  packDotLottie,
  parseFigmaRef,
  parseLottieBytes,
  shapeClipOps,
  shapePlacementOps,
  solidRectShape,
  textClipOps,
  timelineImportOps,
  titlePlacementOps,
  vectorImportOps,
  type ImportOp,
  type TimelineImportFormat,
  type ImportTextDraft,
} from '@xuemint/core';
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

function readBytes(file: string, cwd: string, dir: string): Buffer {
  for (const base of [cwd, dir]) {
    try {
      return readFileSync(resolve(base, file));
    } catch {
      continue;
    }
  }
  throw new UsageError(`cannot read file "${file}"`);
}

function resolveInput(file: string, cwd: string, dir: string): string {
  for (const base of [cwd, dir]) {
    const candidate = resolve(base, file);
    if (existsSync(candidate)) return candidate;
  }
  throw new UsageError(`cannot read file "${file}"`);
}

function locateMedia(path: string, docDir: string, projectDir: string): string | null {
  if (path === '') return null;
  const candidates = isAbsolute(path) ? [path] : [resolve(docDir, path), resolve(projectDir, path)];
  for (const candidate of candidates) {
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      continue;
    }
  }
  return null;
}

const TIMELINE_IMPORTS: Record<string, TimelineImportFormat> = {
  'fcpxml-import': 'fcpxml',
  'otio-import': 'otio',
  'edl-import': 'edl',
  'aaf-import': 'aaf',
  'omf-import': 'omf',
};

/**
 * Interchange: import Lottie, SVG, PSD, PDF/AI/EPS, AEP and Figma files as editable layers, and
 * export the timeline as Lottie JSON or a dotLottie archive, FCPXML 1.9, OpenTimelineIO JSON,
 * CMX3600 EDL, AAF, OMF or a Blender camera script.
 */
export async function interopCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed, io } = context;
  const action = parsed.positionals[1];
  if (action === 'lottie' || action === 'svg') {
    const file = value(parsed, 'file');
    if (file === undefined) throw new UsageError(`interop ${action} needs --file <path>`);
    const at = number(parsed, 'at', 0);
    const track = value(parsed, 'track');
    const project = store.read();
    if (action === 'lottie') {
      const bytes = readBytes(file, io.cwd, store.dir);
      let data: unknown;
      try {
        data = parseLottieBytes(new Uint8Array(bytes));
      } catch (error) {
        const message = error instanceof Error ? error.message : '';
        throw new XuemintError('INVALID_ARGS', message.startsWith('dotLottie') ? message : 'The Lottie file is not valid JSON.', {});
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
            ...(draft.fontFamily === undefined ? {} : { fontFamily: draft.fontFamily }),
            ...(draft.align === undefined ? {} : { align: draft.align }),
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
    const text = readText(file, io.cwd, store.dir);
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
  if (action === 'psd') {
    const file = value(parsed, 'file');
    if (file === undefined) throw new UsageError('interop psd needs --file <path>');
    const imported = importPsd(readBytes(file, io.cwd, store.dir));
    const at = number(parsed, 'at', 0);
    const duration = number(parsed, 'duration', 3);
    const ops: ImportOp[] = [];
    const textClipIds: string[] = [];
    const shapeClipIds: string[] = [];
    const imageClipIds: string[] = [];
    const workDir = await mkdtemp(join(tmpdir(), 'xuemint-cli-import-'));
    try {
      const pendingImages: Array<{ assetId: string; name: string }> = [];
      for (const layer of imported.layers) {
        if (layer.kind === 'text' && layer.text !== undefined) {
          const placed = textClipOps(
            {
              value: layer.text.value,
              fontSize: layer.text.fontSize ?? 48,
              color: layer.text.color ?? '#FFFFFF',
              x: anchor01(layer.x + layer.width / 2),
              y: anchor01(layer.y + layer.height / 2),
            },
            { at, duration, name: layer.name },
          );
          ops.push(...placed.ops);
          textClipIds.push(placed.clipId);
        } else if (layer.kind === 'solid' && layer.solidColor !== undefined) {
          const placed = shapeClipOps([solidRectShape(layer.solidColor, layer.x, layer.y, layer.width, layer.height)], { at, duration, name: layer.name });
          ops.push(...placed.ops);
          shapeClipIds.push(placed.clipId);
        } else if (layer.kind === 'pixel' && layer.pixels !== undefined) {
          const pngPath = join(workDir, `layer-${pendingImages.length}.png`);
          writeFileSync(pngPath, encodePng(layer.pixels.width, layer.pixels.height, layer.pixels.rgba));
          const asset = await store.importAsset(pngPath, author);
          pendingImages.push({ assetId: asset.id, name: layer.name });
        }
      }
      for (const image of pendingImages) {
        const placed = imageClipOps(image.assetId, { at, duration, name: image.name });
        ops.push(...placed.ops);
        imageClipIds.push(placed.clipId);
      }
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
    if (ops.length === 0) {
      throw new XuemintError('INVALID_ARGS', 'The PSD file has no pixel, solid or text layers to import.', { skipped: imported.skipped });
    }
    const result = await store.apply({ author, ops });
    const report = {
      ok: true,
      width: imported.width,
      height: imported.height,
      depth: imported.depth,
      mode: imported.mode,
      layers: imported.layers.length,
      skipped: imported.skipped,
      shapeClipIds,
      textClipIds,
      imageClipIds,
      revision: result.project.revision,
    };
    return {
      project: result.project,
      note: `Imported ${imported.layers.length} layer(s) from PSD (${textClipIds.length} text, ${shapeClipIds.length} solid, ${imageClipIds.length} pixel).`,
      ...(parsed.switches.has('json') ? { raw: JSON.stringify(report) } : {}),
    };
  }
  if (action === 'pdf' || action === 'ai' || action === 'eps') {
    const file = value(parsed, 'file');
    if (file === undefined) throw new UsageError(`interop ${action} needs --file <path>`);
    const bytes = readBytes(file, io.cwd, store.dir);
    const page = number(parsed, 'page', 0);
    const imported = importVector(bytes, { page });
    const at = number(parsed, 'at', 0);
    const duration = number(parsed, 'duration', 3);
    const track = value(parsed, 'track');
    const project = store.read();
    const texts: ImportTextDraft[] = imported.texts.map((t) => ({ value: t.value, fontSize: t.fontSize, color: t.color, x: anchor01(t.x), y: anchor01(t.y) }));
    const plan = vectorImportOps(project, { shapes: imported.shapes, texts }, { at, duration, track });
    const ops: ImportOp[] = [...plan.ops];
    const imageClipIds: string[] = [];
    const workDir = await mkdtemp(join(tmpdir(), 'xuemint-cli-import-'));
    try {
      const pendingImages: Array<{ assetId: string; name: string }> = [];
      for (const image of imported.images.slice(0, 8)) {
        const pngPath = join(workDir, `image-${pendingImages.length}.${image.format === 'jpeg' ? 'jpg' : 'png'}`);
        if (image.format === 'jpeg' && image.jpeg !== undefined) writeFileSync(pngPath, image.jpeg);
        else if (image.rgba !== undefined) writeFileSync(pngPath, encodePng(image.pixelWidth, image.pixelHeight, image.rgba));
        else continue;
        const asset = await store.importAsset(pngPath, author);
        pendingImages.push({ assetId: asset.id, name: image.name });
      }
      for (const image of pendingImages) {
        const placed = imageClipOps(image.assetId, { at, duration, name: image.name });
        ops.push(...placed.ops);
        imageClipIds.push(placed.clipId);
      }
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
    if (ops.length === 0) {
      throw new XuemintError('INVALID_ARGS', `The ${action.toUpperCase()} file has no shapes, text or images to import.`, { skipped: imported.skipped });
    }
    const result = await store.apply({ author, ops });
    const report = {
      ok: true,
      width: imported.width,
      height: imported.height,
      pages: imported.pages,
      shapes: imported.shapes.length,
      texts: imported.texts.length,
      images: imported.images.length,
      skipped: imported.skipped,
      shapeClipId: plan.shapeClipId,
      textClipIds: plan.textClipIds,
      imageClipIds,
      revision: result.project.revision,
    };
    return {
      project: result.project,
      note: `Imported ${imported.shapes.length} shape(s), ${imported.texts.length} text block(s) and ${imageClipIds.length} image(s) from ${action.toUpperCase()}.`,
      ...(parsed.switches.has('json') ? { raw: JSON.stringify(report) } : {}),
    };
  }
  if (action === 'aep') {
    const file = value(parsed, 'file');
    if (file === undefined) throw new UsageError('interop aep needs --file <path>');
    const imported = importAep(readBytes(file, io.cwd, store.dir));
    const compName = value(parsed, 'comp');
    const comp = compName === undefined ? imported.compositions[0] : imported.compositions.find((c) => c.name === compName);
    if (comp === undefined) {
      throw new XuemintError('INVALID_ARGS', compName === undefined ? 'The AEP file has no compositions.' : `No composition named "${compName}" in the AEP file.`, {
        compositions: imported.compositions.map((c) => c.name),
      });
    }
    const at = number(parsed, 'at', 0);
    const duration = number(parsed, 'duration', Math.max(0.1, Math.min(comp.duration, 30)));
    const ops: ImportOp[] = [];
    const textClipIds: string[] = [];
    const shapeClipIds: string[] = [];
    for (const layer of comp.layers) {
      if (!layer.visible) continue;
      if (layer.kind === 'text' && layer.text !== undefined) {
        const placed = textClipOps(
          {
            value: layer.text.value,
            fontSize: layer.text.fontSize ?? 48,
            color: layer.text.color ?? '#FFFFFF',
            x: anchor01(layer.x + layer.width / 2),
            y: anchor01(layer.y + layer.height / 2),
          },
          { at, duration, name: layer.name },
        );
        ops.push(...placed.ops);
        textClipIds.push(placed.clipId);
      } else if (layer.kind === 'shape' || layer.kind === 'solid') {
        const placed = shapeClipOps([solidRectShape('#FFFFFF', layer.x, layer.y, layer.width, layer.height)], { at, duration, name: layer.name });
        ops.push(...placed.ops);
        shapeClipIds.push(placed.clipId);
      }
    }
    if (ops.length === 0) {
      throw new XuemintError('INVALID_ARGS', `The composition "${comp.name}" has no text, shape or solid layers to import.`, { layers: comp.layers.length });
    }
    const result = await store.apply({ author, ops });
    const report = {
      ok: true,
      depth: imported.depth,
      composition: comp.name,
      width: comp.width,
      height: comp.height,
      fps: comp.fps,
      duration,
      layers: comp.layers.length,
      compositions: imported.compositions.map((c) => c.name),
      footage: imported.footage.length,
      shapeClipIds,
      textClipIds,
      revision: result.project.revision,
    };
    return {
      project: result.project,
      note: `Imported ${textClipIds.length} text and ${shapeClipIds.length} shape layer(s) from AEP composition "${comp.name}".`,
      ...(parsed.switches.has('json') ? { raw: JSON.stringify(report) } : {}),
    };
  }
  if (action === 'figma') {
    const file = value(parsed, 'file');
    const ref = value(parsed, 'ref');
    if (file === undefined && ref === undefined) throw new UsageError('interop figma needs --file <json> or --ref <figma url or key>');
    let data: unknown;
    if (file !== undefined) {
      const text = readText(file, io.cwd, store.dir);
      try {
        data = JSON.parse(text) as unknown;
      } catch {
        throw new XuemintError('INVALID_ARGS', 'The Figma file is not valid JSON.', {});
      }
    } else {
      const token = value(parsed, 'token') ?? process.env.FIGMA_TOKEN ?? '';
      data = await fetchFigmaFile(parseFigmaRef(ref!), token);
    }
    const imported = importFigma(data);
    const at = number(parsed, 'at', 0);
    const duration = number(parsed, 'duration', 3);
    const track = value(parsed, 'track');
    const project = store.read();
    const texts: ImportTextDraft[] = imported.texts.map((t) => ({ value: t.value, fontSize: t.fontSize, color: t.color, x: anchor01(t.x), y: anchor01(t.y) }));
    const plan = vectorImportOps(project, { shapes: imported.shapes, texts }, { at, duration, track });
    if (plan.ops.length === 0) {
      throw new XuemintError('INVALID_ARGS', 'The Figma file has no shapes or text to import.', { skipped: imported.skipped });
    }
    const result = await store.apply({ author, ops: plan.ops });
    const report = {
      ok: true,
      width: imported.width,
      height: imported.height,
      shapes: imported.shapes.length,
      texts: imported.texts.length,
      images: imported.images.length,
      skipped: imported.skipped,
      shapeClipId: plan.shapeClipId,
      textClipIds: plan.textClipIds,
      revision: result.project.revision,
    };
    return {
      project: result.project,
      note: `Imported ${imported.shapes.length} shape(s) and ${imported.texts.length} text block(s) from Figma.`,
      ...(parsed.switches.has('json') ? { raw: JSON.stringify(report) } : {}),
    };
  }
  const timelineFormat = action === undefined ? undefined : TIMELINE_IMPORTS[action];
  if (timelineFormat !== undefined) {
    const file = value(parsed, 'file');
    if (file === undefined) throw new UsageError(`interop ${action} needs --file <path>`);
    const inputPath = resolveInput(file, io.cwd, store.dir);
    const project = store.read();
    const fps = number(parsed, 'fps', project.fps);
    if (!(fps > 0) || fps > 240) throw new UsageError('--fps must be between 0 and 240');
    let imported: ReturnType<typeof importTimeline>;
    try {
      imported = importTimeline(readFileSync(inputPath), timelineFormat, { fps });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new XuemintError('INVALID_ARGS', message, {});
    }
    const at = number(parsed, 'at', 0);
    const docDir = dirname(inputPath);
    const resolved = new Map<string, string | null>();
    const resolveAsset = async (mediaPath: string): Promise<string | null> => {
      const cached = resolved.get(mediaPath);
      if (cached !== undefined) return cached;
      const candidate = locateMedia(mediaPath, docDir, store.dir);
      if (candidate === null) {
        resolved.set(mediaPath, null);
        return null;
      }
      try {
        const asset = await store.importAsset(candidate, author);
        resolved.set(mediaPath, asset.id);
        return asset.id;
      } catch {
        resolved.set(mediaPath, null);
        return null;
      }
    };
    const plan = await timelineImportOps(imported, { at, resolveAsset });
    const warnings = [...imported.warnings, ...plan.warnings];
    if (plan.ops.length === 0) {
      throw new XuemintError('INVALID_ARGS', `The ${timelineFormat.toUpperCase()} file has no clips with available media to import.`, {
        missing: plan.missing,
        warnings,
      });
    }
    const result = await store.apply({ author, ops: plan.ops });
    const report = {
      ok: true,
      format: imported.format,
      name: imported.name,
      width: imported.width,
      height: imported.height,
      fps: imported.fps,
      tracks: plan.trackIds.length,
      clips: plan.clipIds.length,
      trackIds: plan.trackIds,
      clipIds: plan.clipIds,
      missing: plan.missing,
      warnings,
      revision: result.project.revision,
    };
    const missingNote = plan.missing.length === 0 ? '' : ` (${plan.missing.length} missing media)`;
    return {
      project: result.project,
      note: `Imported ${plan.clipIds.length} clip(s) on ${plan.trackIds.length} track(s) from ${timelineFormat.toUpperCase()}${missingNote}.`,
      ...(parsed.switches.has('json') ? { raw: JSON.stringify(report) } : {}),
    };
  }
  if (action === 'aaf' || action === 'omf') {
    const project = store.read();
    const bytes = action === 'aaf' ? exportAaf(project) : exportOmf(project);
    const out = value(parsed, 'out');
    if (out === undefined) return { project, note: '', raw: Buffer.from(bytes).toString('base64') };
    const target = resolve(store.dir, out);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
    return { project, note: `Wrote ${action.toUpperCase()} (${bytes.length} bytes) to ${out}.` };
  }
  if (action === 'blender') {
    const project = store.read();
    const script = exportBlenderCamera(project, {
      ...(value(parsed, 'name') === undefined ? {} : { name: value(parsed, 'name') }),
      ...(parsed.switches.has('lights') ? { includeLights: true } : {}),
    });
    const out = value(parsed, 'out');
    if (out === undefined) return { project, note: '', raw: script };
    const target = resolve(store.dir, out);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, script, 'utf8');
    return { project, note: `Wrote Blender camera script to ${out}.` };
  }
  if (action === 'fcpxml' || action === 'otio' || action === 'edl') {
    const project = store.read();
    const text = action === 'fcpxml' ? exportFcpxml(project) : action === 'otio' ? exportOtio(project) : exportEdl(project);
    const out = value(parsed, 'out');
    if (out === undefined) return { project, note: '', raw: text };
    const target = resolve(store.dir, out);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text, 'utf8');
    return { project, note: `Wrote ${action.toUpperCase()} to ${out}.` };
  }
  if (action === 'lottie-export') {
    const project = store.read();
    const name = value(parsed, 'name');
    const exported = exportLottie(project, {
      projectDir: store.dir,
      ...(name === undefined ? {} : { name }),
    });
    const out = value(parsed, 'out');
    if (out === undefined) return { project, note: '', raw: exported.text };
    const target = resolve(store.dir, out);
    mkdirSync(dirname(target), { recursive: true });
    const dotLottie = out.toLowerCase().endsWith('.lottie');
    writeFileSync(target, dotLottie ? packDotLottie(exported.json, name ?? project.name) : exported.text);
    const report = { ok: true, format: dotLottie ? 'dotlottie' : 'lottie', out, layers: exported.layers, warnings: exported.warnings };
    return {
      project,
      note: `Wrote ${dotLottie ? 'dotLottie archive' : 'Lottie JSON'} (${exported.layers} layer(s), ${exported.warnings.length} warning(s)) to ${out}.`,
      ...(parsed.switches.has('json') ? { raw: JSON.stringify(report) } : {}),
    };
  }
  throw new UsageError('interop needs an action: lottie, lottie-export, svg, psd, pdf, ai, eps, aep, figma, fcpxml, otio, edl, aaf, omf, fcpxml-import, otio-import, edl-import, aaf-import, omf-import or blender');
}
