import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  KEYFRAME_PROPERTIES,
  TEXT_ADVANCE_EM,
  hexToRgb,
  mixHex,
  type Clip,
  type Project,
  type Track,
} from '@xuemint/schema';

/**
 * Composition lint (BM15): a static validation gate over a project document that catches the
 * mistakes a render would only reveal as a broken frame or a failed job: dangling references,
 * missing asset files, text that overflows the frame or fails WCAG contrast, shapes drawn off
 * the canvas, overlapping captions and motion settings that cannot play as written.
 */

export type LintSeverity = 'error' | 'warning' | 'info';

export type LintIssue = {
  rule: string;
  severity: LintSeverity;
  message: string;
  trackId?: string;
  clipId?: string;
  assetId?: string;
  hint?: string;
};

export type LintReport = {
  ok: boolean;
  errors: number;
  warnings: number;
  infos: number;
  issues: LintIssue[];
};

export type LintOptions = {
  /** Project directory; when given, asset files are checked on disk. */
  root?: string;
  /** Include info findings (default true). */
  includeInfo?: boolean;
  /** Minimum contrast ratio for normal-size text (default 4.5); large text uses 3. */
  minContrast?: number;
};

const EPSILON = 1e-6;
/** Font families that need no bundling: generic CSS families and fonts every desktop ships. */
const SYSTEM_FONT_FAMILIES = new Set([
  'arial',
  'helvetica',
  'helvetica neue',
  'times',
  'times new roman',
  'georgia',
  'verdana',
  'tahoma',
  'courier',
  'courier new',
  'trebuchet ms',
  'impact',
  'comic sans ms',
  'segoe ui',
  'system-ui',
  'sans-serif',
  'serif',
  'monospace',
  'cursive',
  'fantasy',
]);
const LARGE_TEXT_PX = 24;
const LARGE_BOLD_TEXT_PX = 18.66;
const EXTREME_SPEED = 16;
const LINE_HEIGHT = 1.18;

function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const channel = (value: number): number => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** WCAG 2 contrast ratio between two hex colours (1..21). */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

type TextBounds = { width: number; height: number; left: number; right: number; top: number; bottom: number };

function textBounds(clip: Clip, project: Project): TextBounds | null {
  const text = clip.text;
  if (text === null) return null;
  const fontSize = text.fontSize ?? 48;
  const letterSpacing = text.letterSpacing ?? 0;
  const box = text.box ?? false;
  const boxPadding = text.boxPadding ?? 18;
  const value = (text.uppercase ?? false) ? text.value.toUpperCase() : text.value;
  const advance = fontSize * TEXT_ADVANCE_EM + letterSpacing;
  const lines = value.split('\n');
  let width = 1;
  for (const line of lines) width = Math.max(width, line.length * advance);
  let height = Math.max(1, lines.length) * fontSize * LINE_HEIGHT;
  if (box) {
    width += 2 * boxPadding;
    height += 2 * boxPadding;
  }
  const ax = (text.x ?? 0.5) * project.width;
  const ay = (text.y ?? 0.5) * project.height;
  const align = text.align ?? 'center';
  const left = align === 'left' ? ax : align === 'right' ? ax - width : ax - width / 2;
  return { width, height, left, right: left + width, top: ay - height / 2, bottom: ay + height / 2 };
}

function shapeBounds(item: NonNullable<Clip['shape']>['shapes'][number]): { minX: number; minY: number; maxX: number; maxY: number } | null {
  if (item.center !== undefined && item.size !== undefined) {
    return {
      minX: item.center.x - item.size.w / 2,
      maxX: item.center.x + item.size.w / 2,
      minY: item.center.y - item.size.h / 2,
      maxY: item.center.y + item.size.h / 2,
    };
  }
  const points = item.points ?? item.nodes;
  if (points === undefined || points.length === 0) return null;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y);
    maxY = Math.max(maxY, point.y);
  }
  return { minX, minY, maxX, maxY };
}

function lintClip(
  clip: Clip,
  track: Track,
  project: Project,
  context: {
    assetIds: ReadonlySet<string>;
    compIds: ReadonlySet<string>;
    assets: ReadonlyMap<string, { id: string; kind: string; hasAudio: boolean }>;
    clipIds: ReadonlySet<string>;
    groupIds: ReadonlySet<string>;
    minContrast: number;
  },
  issues: LintIssue[],
): void {
  const where = { trackId: track.id, clipId: clip.id };
  const add = (issue: Omit<LintIssue, 'trackId' | 'clipId'>): void => {
    issues.push({ ...where, ...issue });
  };

  const duration = clip.duration ?? 0;
  if (duration <= 0) {
    add({ rule: 'zero-duration', severity: 'warning', message: `Clip ${clip.id} has zero duration and will not show.` });
  }
  if (clip.assetId != null && !context.assetIds.has(clip.assetId)) {
    add({ rule: 'missing-asset', severity: 'error', message: `Clip ${clip.id} plays asset ${clip.assetId}, which is not in the project.`, assetId: clip.assetId });
  }
  if (clip.compId != null && !context.compIds.has(clip.compId)) {
    add({ rule: 'missing-comp', severity: 'error', message: `Clip ${clip.id} plays composition ${clip.compId}, which is not in the project.` });
  }
  if (clip.assetId != null && clip.text === null) {
    const asset = context.assets.get(clip.assetId);
    if (asset !== undefined) {
      const silent = asset.kind === 'image' || asset.kind === 'model' || asset.kind === 'html' || (asset.kind === 'video' && !asset.hasAudio);
      if (track.kind === 'audio' && silent) {
        add({
          rule: 'track-kind-mismatch',
          severity: 'warning',
          message: `Clip ${clip.id} on audio track ${track.id} plays ${asset.kind} asset ${asset.id}, which has no sound; it will be silent.`,
          hint: 'Move the clip to a video track or import a sound file.',
        });
      }
      if (track.kind === 'video' && asset.kind === 'audio') {
        add({
          rule: 'track-kind-mismatch',
          severity: 'warning',
          message: `Clip ${clip.id} on video track ${track.id} plays audio asset ${asset.id}; it adds sound but no picture.`,
          hint: 'Move the clip to an audio track.',
        });
      }
      if (track.kind === 'video' && asset.kind === 'video' && asset.hasAudio && !track.muted && (clip.volume > 0 || (clip.keyframes.volume?.length ?? 0) > 0)) {
        add({
          rule: 'source-audio-mix',
          severity: 'warning',
          message: `Clip ${clip.id} on video track ${track.id} mixes the embedded audio of video asset ${asset.id} into the output.`,
          hint: 'Set the clip volume to 0, mute the track, or pass volume explicitly when the source audio is wanted.',
        });
      }
    }
  }
  if (clip.matte != null && !context.clipIds.has(clip.matte.clipId)) {
    add({ rule: 'missing-matte', severity: 'error', message: `Clip ${clip.id} takes its matte from ${clip.matte.clipId}, which is not on the timeline.` });
  }
  if (clip.parentId != null && !context.clipIds.has(clip.parentId)) {
    add({ rule: 'missing-parent', severity: 'error', message: `Clip ${clip.id} is parented to ${clip.parentId}, which is not on the timeline.` });
  }
  if (clip.groupId != null && !context.groupIds.has(clip.groupId)) {
    add({ rule: 'missing-group', severity: 'error', message: `Clip ${clip.id} belongs to group ${clip.groupId}, which is not in the project.` });
  }
  if (clip.transition != null && clip.transition.duration > duration + EPSILON) {
    add({
      rule: 'transition-too-long',
      severity: 'warning',
      message: `Clip ${clip.id} has a ${clip.transition.duration}s transition but is only ${duration}s long.`,
      hint: 'Shorten the transition or lengthen the clip.',
    });
  }
  const fadeIn = clip.fadeIn ?? 0;
  const fadeOut = clip.fadeOut ?? 0;
  if (fadeIn + fadeOut > duration + EPSILON) {
    add({
      rule: 'fade-overlap',
      severity: 'warning',
      message: `Clip ${clip.id} fades in ${fadeIn}s and out ${fadeOut}s, longer than its ${duration}s duration.`,
    });
  }
  const audioFadeIn = clip.audioFadeIn ?? 0;
  const audioFadeOut = clip.audioFadeOut ?? 0;
  if (audioFadeIn + audioFadeOut > duration + EPSILON) {
    add({
      rule: 'audio-fade-overlap',
      severity: 'warning',
      message: `Clip ${clip.id} sound fades (${audioFadeIn}s in, ${audioFadeOut}s out) exceed its ${duration}s duration.`,
    });
  }
  const volume = clip.volume ?? 1;
  if (volume > 1 + EPSILON) {
    add({
      rule: 'audio-clipping',
      severity: 'warning',
      message: `Clip ${clip.id} volume is ${volume}×; levels above 1× can clip.`,
      hint: 'Keep volume at or below 1 and use the mastering limiter for loudness.',
    });
  }
  const speed = clip.speed ?? 1;
  if (speed > EXTREME_SPEED) {
    add({
      rule: 'extreme-speed',
      severity: 'warning',
      message: `Clip ${clip.id} plays at ${speed}×; above ${EXTREME_SPEED}× is rarely intended.`,
    });
  }

  const keyframes = clip.keyframes ?? {};
  for (const property of KEYFRAME_PROPERTIES) {
    const keys = keyframes[property];
    if (keys === undefined || keys.length === 0) continue;
    for (let index = 0; index < keys.length; index += 1) {
      const key = keys[index]!;
      if (index > 0 && key.at <= keys[index - 1]!.at + EPSILON) {
        add({
          rule: 'keyframe-order',
          severity: 'warning',
          message: `Clip ${clip.id} ${property} keyframes are not strictly ascending in time (${keys[index - 1]!.at}s then ${key.at}s).`,
        });
        break;
      }
    }
    const last = keys[keys.length - 1]!;
    if (last.at > duration + EPSILON) {
      add({
        rule: 'keyframe-past-end',
        severity: 'warning',
        message: `Clip ${clip.id} ${property} has a keyframe at ${last.at}s, past the clip's ${duration}s end.`,
      });
    }
    if (property === 'volume' && keys.some((key) => key.value > 1 + EPSILON)) {
      add({
        rule: 'audio-clipping',
        severity: 'warning',
        message: `Clip ${clip.id} volume keyframes rise above 1× and can clip.`,
      });
    }
    if (property === 'speed' && keys.some((key) => key.value > EXTREME_SPEED)) {
      add({
        rule: 'extreme-speed',
        severity: 'warning',
        message: `Clip ${clip.id} speed keyframes rise above ${EXTREME_SPEED}×.`,
      });
    }
  }

  if (clip.text != null) {
    const bounds = textBounds(clip, project);
    if (bounds !== null) {
      const overflowX = bounds.left < -1 || bounds.right > project.width + 1;
      const overflowY = bounds.top < -1 || bounds.bottom > project.height + 1;
      if (bounds.width > project.width + 1) {
        add({
          rule: 'text-overflow',
          severity: 'warning',
          message: `Text clip ${clip.id} is about ${Math.round(bounds.width)}px wide, wider than the ${project.width}px frame.`,
          hint: 'Reduce the font size, shorten the line or break it with a newline.',
        });
      } else if (overflowX || overflowY) {
        add({
          rule: 'text-overflow',
          severity: 'warning',
          message: `Text clip ${clip.id} extends past the frame edge (estimated box ${Math.round(bounds.left)}..${Math.round(bounds.right)} × ${Math.round(bounds.top)}..${Math.round(bounds.bottom)} in a ${project.width}×${project.height} frame).`,
          hint: 'Move the anchor inward or reduce the font size.',
        });
      }
    }
    const text = clip.text;
    const box = text.box ?? false;
    const background = box ? mixHex(project.background, text.boxColor ?? '#000000', text.boxOpacity ?? 1) : project.background;
    const color = text.color ?? '#FFFFFF';
    const colors = (text.fill ?? 'solid') === 'gradient' ? [color, text.fillColor2 ?? '#000000'] : [color];
    const ratio = Math.min(...colors.map((entry) => contrastRatio(entry, background)));
    const fontSize = text.fontSize ?? 48;
    const large = fontSize >= LARGE_TEXT_PX || ((text.bold ?? false) && fontSize >= LARGE_BOLD_TEXT_PX);
    const required = large ? 3 : context.minContrast;
    if (ratio + 1e-9 < required) {
      add({
        rule: 'low-contrast',
        severity: 'warning',
        message: `Text clip ${clip.id} contrast is ${ratio.toFixed(2)}:1 against the background, below ${required}:1 for ${large ? 'large' : 'normal'} text.`,
        hint: 'Use a lighter or darker text colour, a box or an outline.',
      });
    }
    const bundled = new Set(project.fonts.map((font) => font.family.trim().toLowerCase()));
    const families = new Set<string>();
    if (text.fontFamily !== undefined) families.add(text.fontFamily);
    for (const run of text.runs ?? []) if (run.fontFamily !== undefined) families.add(run.fontFamily);
    for (const family of families) {
      const key = family.trim().toLowerCase();
      if (key === '' || bundled.has(key) || SYSTEM_FONT_FAMILIES.has(key)) continue;
      add({
        rule: 'font-unbundled',
        severity: 'info',
        message: `Text clip ${clip.id} uses font family "${family}", which is not bundled in the project; renders rely on the font being installed on the machine.`,
        hint: 'Import the font file (project.fonts) or use a system family.',
      });
    }
  }

  if (clip.shape != null) {
    for (const item of clip.shape.shapes ?? []) {
      const bounds = shapeBounds(item);
      if (bounds === null) continue;
      if (bounds.minX < -0.01 || bounds.minY < -0.01 || bounds.maxX > 1.01 || bounds.maxY > 1.01) {
        add({
          rule: 'shape-out-of-frame',
          severity: 'warning',
          message: `Shape ${item.id ?? item.kind} in clip ${clip.id} is drawn outside the canvas (${bounds.minX.toFixed(2)}..${bounds.maxX.toFixed(2)} × ${bounds.minY.toFixed(2)}..${bounds.maxY.toFixed(2)}).`,
        });
      }
    }
  }
}

function lintTracks(
  tracks: readonly Track[],
  project: Project,
  context: {
    assetIds: ReadonlySet<string>;
    compIds: ReadonlySet<string>;
    assets: ReadonlyMap<string, { id: string; kind: string; hasAudio: boolean }>;
    clipIds: ReadonlySet<string>;
    groupIds: ReadonlySet<string>;
    minContrast: number;
  },
  issues: LintIssue[],
  scope: string,
): void {
  const seenTracks = new Set<string>();
  for (const track of tracks) {
    if (seenTracks.has(track.id)) {
      issues.push({ rule: 'duplicate-track-id', severity: 'error', message: `Track id ${track.id} appears more than once in ${scope}.`, trackId: track.id });
    }
    seenTracks.add(track.id);
    if (track.clips.length === 0) {
      issues.push({ rule: 'empty-track', severity: 'info', message: `Track ${track.id} (${track.kind}) has no clips.`, trackId: track.id });
      continue;
    }
    for (const clip of track.clips) lintClip(clip, track, project, context, issues);
    if (track.kind === 'caption') {
      const sorted = [...track.clips].sort((a, b) => a.start - b.start);
      for (let index = 1; index < sorted.length; index += 1) {
        const previous = sorted[index - 1]!;
        const current = sorted[index]!;
        if (current.start < previous.start + previous.duration - EPSILON) {
          issues.push({
            rule: 'caption-overlap',
            severity: 'warning',
            message: `Caption clips ${previous.id} and ${current.id} overlap on track ${track.id}.`,
            trackId: track.id,
            clipId: current.id,
          });
        }
      }
    }
  }
}

/** Lint a project document and return every finding with counts. */
export function lintProject(project: Project, options: LintOptions = {}): LintReport {
  const issues: LintIssue[] = [];
  const assetIds = new Set(project.assets.map((asset) => asset.id));
  const compIds = new Set(project.compositions.map((comp) => comp.id));
  const groupIds = new Set(project.groups.map((group) => group.id));
  const clipIds = new Set<string>();
  const referencedAssets = new Set<string>();
  const allTracks: Track[] = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
  for (const track of allTracks) {
    for (const clip of track.clips) {
      if (clipIds.has(clip.id)) {
        issues.push({ rule: 'duplicate-clip-id', severity: 'error', message: `Clip id ${clip.id} appears more than once.`, trackId: track.id, clipId: clip.id });
      }
      clipIds.add(clip.id);
      if (clip.assetId != null) referencedAssets.add(clip.assetId);
    }
  }
  const assets = new Map(project.assets.map((asset) => [asset.id, { id: asset.id, kind: asset.kind, hasAudio: asset.hasAudio }]));
  const context = { assetIds, compIds, assets, clipIds, groupIds, minContrast: options.minContrast ?? 4.5 };

  lintTracks(project.tracks, project, context, issues, 'the timeline');
  for (const comp of project.compositions) {
    lintTracks(comp.tracks, project, context, issues, `composition ${comp.id}`);
    const clips = comp.tracks.reduce((total, track) => total + track.clips.length, 0);
    if (clips === 0) {
      issues.push({ rule: 'empty-composition', severity: 'warning', message: `Composition ${comp.id} has no clips.` });
    }
  }

  const totalClips = allTracks.reduce((total, track) => total + track.clips.length, 0);
  if (totalClips === 0) {
    issues.push({ rule: 'empty-timeline', severity: 'warning', message: 'The project has no clips on any track.' });
  }
  for (const asset of project.assets) {
    if (options.root !== undefined && !existsSync(join(options.root, asset.path))) {
      issues.push({
        rule: 'missing-file',
        severity: 'error',
        message: `Asset ${asset.id} file ${asset.path} is missing from the project folder.`,
        assetId: asset.id,
        hint: 'Re-import the media or restore the file under assets/.',
      });
    }
    if (!referencedAssets.has(asset.id)) {
      issues.push({ rule: 'unused-asset', severity: 'info', message: `Asset ${asset.id} (${asset.path}) is not used by any clip.`, assetId: asset.id });
    }
  }

  const filtered = options.includeInfo === false ? issues.filter((issue) => issue.severity !== 'info') : issues;
  const errors = filtered.filter((issue) => issue.severity === 'error').length;
  const warnings = filtered.filter((issue) => issue.severity === 'warning').length;
  const infos = filtered.filter((issue) => issue.severity === 'info').length;
  return { ok: errors === 0, errors, warnings, infos, issues: filtered };
}

export type RenderReadiness = {
  ready: boolean;
  /** Error findings that would break a render (missing references, missing files). */
  blocking: LintIssue[];
  warnings: LintIssue[];
  counts: { clips: number; assets: number; missingFiles: number; unbundledFonts: number };
};

/**
 * Render preflight: the lint gate reduced to what a render needs — no blocking errors, with
 * the warnings and the asset/font counts to look at before committing to a render.
 */
export function renderReadiness(project: Project, options: LintOptions = {}): RenderReadiness {
  const report = lintProject(project, options);
  const blocking = report.issues.filter((issue) => issue.severity === 'error');
  const warnings = report.issues.filter((issue) => issue.severity === 'warning');
  const clips = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)].reduce((total, track) => total + track.clips.length, 0);
  return {
    ready: blocking.length === 0,
    blocking,
    warnings,
    counts: {
      clips,
      assets: project.assets.length,
      missingFiles: report.issues.filter((issue) => issue.rule === 'missing-file').length,
      unbundledFonts: report.issues.filter((issue) => issue.rule === 'font-unbundled').length,
    },
  };
}

/** Plain-text report for the CLI: one line per finding, then a summary line. */
export function renderLintText(report: LintReport): string {
  const lines = report.issues.map((issue) => {
    const where = issue.clipId !== undefined ? ` [${issue.clipId}]` : issue.trackId !== undefined ? ` [${issue.trackId}]` : '';
    const hint = issue.hint === undefined ? '' : ` — ${issue.hint}`;
    return `${issue.severity} ${issue.rule}${where}: ${issue.message}${hint}`;
  });
  lines.push(
    `${report.errors} error${report.errors === 1 ? '' : 's'}, ${report.warnings} warning${report.warnings === 1 ? '' : 's'}, ${report.infos} info`,
  );
  return lines.join('\n');
}

/** Markdown report for docs and agent hand-offs. */
export function renderLintMarkdown(report: LintReport): string {
  const lines = ['# Lint report', '', `Errors: ${report.errors} · Warnings: ${report.warnings} · Info: ${report.infos}`, ''];
  if (report.issues.length === 0) {
    lines.push('No findings.');
    return lines.join('\n');
  }
  lines.push('| Severity | Rule | Where | Message |', '|---|---|---|---|');
  for (const issue of report.issues) {
    const where = issue.clipId ?? issue.trackId ?? issue.assetId ?? '';
    lines.push(`| ${issue.severity} | ${issue.rule} | ${where} | ${issue.message.replace(/\|/g, '\\|')} |`);
  }
  return lines.join('\n');
}

/** Summary counts for JSON output. */
export function lintSummary(report: LintReport): { ok: boolean; errors: number; warnings: number; infos: number } {
  return { ok: report.ok, errors: report.errors, warnings: report.warnings, infos: report.infos };
}
