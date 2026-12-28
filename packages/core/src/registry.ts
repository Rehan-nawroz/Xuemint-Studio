import { XuemintError, defaultShapeItem, newId, type Project, type ShapeItem } from '@xuemint/schema';
import {
  ALL_TEXT_PRESETS,
  CAPTION_PRESETS,
  EFFECT_PRESETS,
  FILTER_PRESETS,
  SPEED_RAMP_PRESETS,
  TEMPLATE_PRESETS,
  TEXT_FX_PRESETS,
  TEXT_PRESETS,
  TRANSITION_PRESETS,
  VFX_PRESETS,
  adjustmentPlacementOps,
  presetOps,
  shapePlacementOps,
  titlePlacementOps,
  type PresetOp,
} from './presets.js';

/**
 * The installable block registry: every curated preset in the creative catalogues plus a set
 * of hand-built multi-layer blocks (lower thirds, title cards, social bugs, overlays). Each
 * entry installs as ordinary editable layers through the same operations the tools use, so an
 * installed block can be restyled, trimmed or deleted like anything else on the timeline.
 */

export type RegistryKind = 'block' | 'component';

export type RegistryEntry = {
  id: string;
  name: string;
  kind: RegistryKind;
  category: string;
  description: string;
  tags: string[];
  /** The catalogue preset this entry installs, when it wraps one. */
  preset?: string;
  /** The composite recipe for hand-built blocks. */
  recipe?: string;
};

export type RegistryFilter = {
  kind?: RegistryKind;
  tag?: string;
  category?: string;
};

export type RegistryInstallOptions = {
  /** Seconds on the timeline where the block starts (default 0). */
  at?: number;
  /** Length of the installed block in seconds (default 3 for composite blocks). */
  duration?: number;
  /** Words a text-bearing block carries. */
  value?: string;
  /** Aim a clip-scoped preset at one clip instead of every picture clip. */
  clipId?: string;
};

export type RegistryInstall = {
  entry: RegistryEntry;
  ops: PresetOp[];
  trackId?: string;
  clipId?: string;
  start?: number;
};

function entry(
  id: string,
  name: string,
  kind: RegistryKind,
  category: string,
  description: string,
  tags: readonly string[],
  extra: { preset?: string; recipe?: string } = {},
): RegistryEntry {
  const unique = [...new Set([category, kind, ...tags].map((tag) => tag.toLowerCase()).filter((tag) => tag !== ''))];
  return {
    id,
    name,
    kind,
    category,
    description,
    tags: unique,
    ...(extra.preset === undefined ? {} : { preset: extra.preset }),
    ...(extra.recipe === undefined ? {} : { recipe: extra.recipe }),
  };
}

function presetEntries(): RegistryEntry[] {
  const entries: RegistryEntry[] = [];
  for (const preset of TEXT_PRESETS) {
    entries.push(
      entry(preset.id, preset.name, 'block', preset.category, `${preset.name}: ${preset.category} title look${preset.value === undefined ? '' : ` for “${preset.value}”`}.`, preset.tags ?? [], {
        preset: preset.id,
      }),
    );
  }
  for (const preset of TEXT_FX_PRESETS) {
    entries.push(
      entry(preset.id, preset.name, 'block', preset.category, `${preset.name}: ${preset.category} text effect${preset.value === undefined ? '' : ` for “${preset.value}”`}.`, preset.tags ?? [], {
        preset: preset.id,
      }),
    );
  }
  for (const preset of VFX_PRESETS) {
    entries.push(
      entry(preset.id, preset.name, 'component', preset.category, `${preset.name}: ${preset.category} visual effect (${preset.effects.map((effect) => effect.id).join(' + ')}).`, preset.tags, {
        preset: preset.id,
      }),
    );
  }
  for (const preset of TRANSITION_PRESETS) {
    entries.push(
      entry(preset.id, preset.name, 'component', preset.category, `${preset.name}: ${preset.category} transition (${preset.kind}, ${preset.duration}s).`, preset.tags, {
        preset: preset.id,
      }),
    );
  }
  for (const preset of EFFECT_PRESETS) {
    entries.push(
      entry(preset.id, preset.name, 'component', preset.category, `${preset.name}: ${preset.category} camera move (${preset.motion}).`, preset.tags, {
        preset: preset.id,
      }),
    );
  }
  for (const preset of FILTER_PRESETS) {
    entries.push(
      entry(preset.id, preset.name, 'component', preset.category, `${preset.name}: ${preset.category} colour grade (${preset.look} look).`, [preset.category, preset.look], {
        preset: preset.id,
      }),
    );
  }
  for (const preset of CAPTION_PRESETS) {
    entries.push(
      entry(preset.id, preset.name, 'component', preset.category, `${preset.name}: ${preset.category} caption style, ${preset.position}.`, [preset.category, 'caption', preset.position], {
        preset: preset.id,
      }),
    );
  }
  for (const preset of TEMPLATE_PRESETS) {
    entries.push(
      entry(preset.id, preset.name, 'block', preset.category, `${preset.name}: ${preset.category} whole-film template — ${preset.note}`, [preset.category, 'template', preset.filter, preset.effect], {
        preset: preset.id,
      }),
    );
  }
  for (const preset of SPEED_RAMP_PRESETS) {
    entries.push(
      entry(preset.id, preset.name, 'component', 'ramp', `${preset.name}: speed ramp — ${preset.note}`, ['ramp', 'speed', 'retime'], {
        preset: preset.id,
      }),
    );
  }
  return entries;
}

type CompositeOptions = { at: number; duration: number; value?: string };

type CompositeResult = { ops: PresetOp[]; trackId: string; clipId: string; start: number };

function rect(center: { x: number; y: number }, size: { w: number; h: number }, fill: string, opacity = 1, roundness = 0): ShapeItem {
  const base = defaultShapeItem('rect');
  return {
    ...base,
    center,
    size,
    roundness,
    fill: { ...base.fill, color: fill, opacity },
  };
}

function addShapeClip(project: Project, at: number, duration: number, shapes: ShapeItem[]): CompositeResult {
  const placement = shapePlacementOps(project, at, duration, shapes[0]!.kind);
  return {
    ops: [...placement.ops, { op: 'clip.setShape', args: { clipId: placement.clipId, shape: { shapes } } }],
    trackId: placement.trackId,
    clipId: placement.clipId,
    start: placement.start,
  };
}

function textArgs(value: string, height: number, style: Record<string, unknown>): Record<string, unknown> {
  return { value, fontSize: Math.round(height * 0.06), ...style };
}

function addTextClip(project: Project, at: number, duration: number, text: Record<string, unknown>): CompositeResult {
  const placement = titlePlacementOps(project, at, duration);
  return {
    ops: [...placement.ops, { op: 'clip.setText', args: { clipId: placement.clipId, ...text } }],
    trackId: placement.trackId,
    clipId: placement.clipId,
    start: placement.start,
  };
}

function addTextOnTrack(trackId: string, start: number, duration: number, text: Record<string, unknown>): { op: PresetOp; clipId: string } {
  const clipId = newId('clp');
  return {
    clipId,
    op: { op: 'clip.add', args: { id: clipId, trackId, assetId: null, start, duration, text } },
  };
}

function lowerThird(project: Project, options: CompositeOptions): CompositeResult {
  const { at, duration, value } = options;
  const h = project.height;
  const bar = addShapeClip(project, at, duration, [rect({ x: 0.24, y: 0.83 }, { w: 0.4, h: 0.1 }, '#0F172A', 0.88, 0.12)]);
  const text = addTextClip(project, at, duration, textArgs(value ?? 'Lower third', h, {
    fontFamily: 'Arial',
    fontSize: Math.round(h * 0.05),
    bold: true,
    color: '#FFFFFF',
    align: 'left',
    x: 0.06,
    y: 0.83,
    shadow: 1,
    shadowColor: '#000000',
    animation: 'slide-left',
  }));
  return { ops: [...bar.ops, ...text.ops], trackId: text.trackId, clipId: text.clipId, start: text.start };
}

function titleCard(project: Project, options: CompositeOptions): CompositeResult {
  const { at, duration, value } = options;
  const h = project.height;
  const backdrop = addShapeClip(project, at, duration, [rect({ x: 0.5, y: 0.5 }, { w: 1, h: 1 }, '#000000', 0.6)]);
  const title = addTextClip(project, at, duration, textArgs(value ?? 'Title card', h, {
    fontFamily: 'Arial Black',
    fontSize: Math.round(h * 0.11),
    bold: true,
    color: '#FFFFFF',
    align: 'center',
    x: 0.5,
    y: 0.5,
    outlineColor: '#000000',
    outlineWidth: 3,
    shadow: 2,
    shadowColor: '#000000',
    animation: 'zoom',
  }));
  return { ops: [...backdrop.ops, ...title.ops], trackId: title.trackId, clipId: title.clipId, start: title.start };
}

function endCard(project: Project, options: CompositeOptions): CompositeResult {
  const { at, duration, value } = options;
  const h = project.height;
  const backdrop = addShapeClip(project, at, duration, [rect({ x: 0.5, y: 0.5 }, { w: 1, h: 1 }, '#000000', 0.75)]);
  const title = addTextClip(project, at, duration, textArgs(value ?? 'Thanks for watching', h, {
    fontFamily: 'Arial Black',
    fontSize: Math.round(h * 0.085),
    bold: true,
    color: '#FFFFFF',
    align: 'center',
    x: 0.5,
    y: 0.46,
    animation: 'rise',
  }));
  const sub = addTextOnTrack(title.trackId, title.start, duration, {
    value: 'Subscribe for more',
    fontFamily: 'Arial',
    fontSize: Math.round(h * 0.035),
    color: '#E5E7EB',
    align: 'center',
    x: 0.5,
    y: 0.58,
    animation: 'fade',
  });
  return { ops: [...backdrop.ops, ...title.ops, sub.op], trackId: title.trackId, clipId: title.clipId, start: title.start };
}

function chapterCard(project: Project, options: CompositeOptions): CompositeResult {
  const { at, duration, value } = options;
  const h = project.height;
  const backdrop = addShapeClip(project, at, duration, [rect({ x: 0.5, y: 0.5 }, { w: 1, h: 1 }, '#000000', 0.7)]);
  const kicker = addTextClip(project, at, duration, textArgs('CHAPTER 01', h, {
    fontFamily: 'Arial',
    fontSize: Math.round(h * 0.03),
    bold: true,
    letterSpacing: 6,
    color: '#FBBF24',
    align: 'center',
    x: 0.5,
    y: 0.42,
    animation: 'fade',
  }));
  const title = addTextOnTrack(kicker.trackId, kicker.start, duration, {
    value: value ?? 'Chapter title',
    fontFamily: 'Arial Black',
    fontSize: Math.round(h * 0.09),
    bold: true,
    color: '#FFFFFF',
    align: 'center',
    x: 0.5,
    y: 0.52,
    animation: 'rise',
  });
  return { ops: [...backdrop.ops, ...kicker.ops, title.op], trackId: kicker.trackId, clipId: title.clipId, start: kicker.start };
}

function quoteCard(project: Project, options: CompositeOptions): CompositeResult {
  const { at, duration, value } = options;
  const h = project.height;
  const backdrop = addShapeClip(project, at, duration, [rect({ x: 0.5, y: 0.5 }, { w: 1, h: 1 }, '#000000', 0.65)]);
  const quote = addTextClip(project, at, duration, textArgs(value ?? '“The words that matter.”', h, {
    fontFamily: 'Georgia',
    fontSize: Math.round(h * 0.06),
    italic: true,
    color: '#FFFFFF',
    align: 'center',
    x: 0.5,
    y: 0.46,
    animation: 'fade',
  }));
  const attribution = addTextOnTrack(quote.trackId, quote.start, duration, {
    value: '— Author',
    fontFamily: 'Arial',
    fontSize: Math.round(h * 0.032),
    color: '#CBD5E1',
    align: 'center',
    x: 0.5,
    y: 0.58,
    animation: 'fade',
  });
  return { ops: [...backdrop.ops, ...quote.ops, attribution.op], trackId: quote.trackId, clipId: quote.clipId, start: quote.start };
}

function statCard(project: Project, options: CompositeOptions): CompositeResult {
  const { at, duration, value } = options;
  const h = project.height;
  const backdrop = addShapeClip(project, at, duration, [rect({ x: 0.5, y: 0.5 }, { w: 1, h: 1 }, '#000000', 0.7)]);
  const number = addTextClip(project, at, duration, textArgs(value ?? '100%', h, {
    fontFamily: 'Arial Black',
    fontSize: Math.round(h * 0.16),
    bold: true,
    color: '#FFFFFF',
    align: 'center',
    x: 0.5,
    y: 0.45,
    animation: 'pop',
  }));
  const label = addTextOnTrack(number.trackId, number.start, duration, {
    value: 'Label',
    fontFamily: 'Arial',
    fontSize: Math.round(h * 0.035),
    bold: true,
    uppercase: true,
    letterSpacing: 3,
    color: '#FBBF24',
    align: 'center',
    x: 0.5,
    y: 0.6,
    animation: 'fade',
  });
  return { ops: [...backdrop.ops, ...number.ops, label.op], trackId: number.trackId, clipId: number.clipId, start: number.start };
}

function countdown(project: Project, options: CompositeOptions): CompositeResult {
  const { at, duration, value } = options;
  const h = project.height;
  const text = addTextClip(project, at, duration, textArgs(value ?? '3', h, {
    fontFamily: 'Arial Black',
    fontSize: Math.round(h * 0.3),
    bold: true,
    color: '#FFFFFF',
    align: 'center',
    x: 0.5,
    y: 0.5,
    outlineColor: '#000000',
    outlineWidth: 6,
    animation: 'pop',
  }));
  return { ops: text.ops, trackId: text.trackId, clipId: text.clipId, start: text.start };
}

function progressBar(project: Project, options: CompositeOptions): CompositeResult {
  const { at, duration } = options;
  const bar = addShapeClip(project, at, duration, [rect({ x: 0.5, y: 0.96 }, { w: 0.12, h: 0.014 }, '#FFFFFF', 0.9, 0.5)]);
  const sweep: PresetOp = {
    op: 'clip.update',
    args: {
      clipId: bar.clipId,
      keyframes: {
        x: [
          { at: 0, value: 0.1, ease: 'linear' },
          { at: duration, value: 0.9, ease: 'linear' },
        ],
      },
    },
  };
  return { ops: [...bar.ops, sweep], trackId: bar.trackId, clipId: bar.clipId, start: bar.start };
}

function subscribeBug(project: Project, options: CompositeOptions): CompositeResult {
  const { at, duration, value } = options;
  const h = project.height;
  const pill = addShapeClip(project, at, duration, [rect({ x: 0.86, y: 0.92 }, { w: 0.2, h: 0.07 }, '#EF4444', 1, 0.5)]);
  const text = addTextClip(project, at, duration, textArgs(value ?? 'Subscribe', h, {
    fontFamily: 'Arial',
    fontSize: Math.round(h * 0.032),
    bold: true,
    color: '#FFFFFF',
    align: 'center',
    x: 0.86,
    y: 0.92,
    animation: 'fade',
  }));
  return { ops: [...pill.ops, ...text.ops], trackId: text.trackId, clipId: text.clipId, start: text.start };
}

function socialHandle(project: Project, options: CompositeOptions): CompositeResult {
  const { at, duration, value } = options;
  const h = project.height;
  const text = addTextClip(project, at, duration, textArgs(value ?? '@yourhandle', h, {
    fontFamily: 'Arial',
    fontSize: Math.round(h * 0.03),
    bold: true,
    color: '#FFFFFF',
    align: 'right',
    x: 0.96,
    y: 0.94,
    box: true,
    boxColor: '#000000',
    boxOpacity: 0.6,
    boxPadding: 12,
    animation: 'fade',
  }));
  return { ops: text.ops, trackId: text.trackId, clipId: text.clipId, start: text.start };
}

function watermark(project: Project, options: CompositeOptions): CompositeResult {
  const { at, duration, value } = options;
  const h = project.height;
  const text = addTextClip(project, at, duration, textArgs(value ?? 'YOUR LOGO', h, {
    fontFamily: 'Arial',
    fontSize: Math.round(h * 0.028),
    bold: true,
    letterSpacing: 2,
    color: '#FFFFFF',
    align: 'right',
    x: 0.96,
    y: 0.06,
    animation: 'fade',
  }));
  const dim: PresetOp = { op: 'clip.update', args: { clipId: text.clipId, opacity: 0.7 } };
  return { ops: [...text.ops, dim], trackId: text.trackId, clipId: text.clipId, start: text.start };
}

function letterboxBars(project: Project, options: CompositeOptions): CompositeResult {
  const { at, duration } = options;
  const bars = addShapeClip(project, at, duration, [
    rect({ x: 0.5, y: 0.06 }, { w: 1, h: 0.12 }, '#000000'),
    rect({ x: 0.5, y: 0.94 }, { w: 1, h: 0.12 }, '#000000'),
  ]);
  return { ops: bars.ops, trackId: bars.trackId, clipId: bars.clipId, start: bars.start };
}

function adjustmentBlock(project: Project, options: CompositeOptions, name: string, patch: Record<string, unknown>): CompositeResult {
  const placement = adjustmentPlacementOps(project, options.at, options.duration, name);
  return {
    ops: [...placement.ops, { op: 'clip.update', args: { clipId: placement.clipId, ...patch } }],
    trackId: placement.trackId,
    clipId: placement.clipId,
    start: placement.start,
  };
}

const COMPOSITE_RECIPES: Record<string, (project: Project, options: CompositeOptions) => CompositeResult> = {
  'lower-third': lowerThird,
  'title-card': titleCard,
  'end-card': endCard,
  'chapter-card': chapterCard,
  'quote-card': quoteCard,
  'stat-card': statCard,
  countdown,
  'progress-bar': progressBar,
  'subscribe-bug': subscribeBug,
  'social-handle': socialHandle,
  watermark,
  'letterbox-bars': letterboxBars,
  'color-wash': (project, options) => adjustmentBlock(project, options, 'Color wash', { grade: { split: { shadows: '#0EA5E9', highlights: '#F97316', amount: 0.35, balance: 0 } } }),
  'film-grain-overlay': (project, options) => adjustmentBlock(project, options, 'Film grain', { grade: { effects: { grain: 0.35 } } }),
  'vignette-overlay': (project, options) => adjustmentBlock(project, options, 'Vignette', { grade: { effects: { vignette: 0.45 } } }),
};

function compositeEntries(): RegistryEntry[] {
  return [
    entry('lower-third', 'Lower third', 'block', 'overlay', 'A dark bar with a left-aligned name or caption line at the lower left.', ['name', 'caption', 'bar', 'news', 'interview'], { recipe: 'lower-third' }),
    entry('title-card', 'Title card', 'block', 'title-card', 'A dimmed backdrop with a large centred title that zooms in.', ['intro', 'opening', 'title', 'headline'], { recipe: 'title-card' }),
    entry('end-card', 'End card', 'block', 'title-card', 'A dark backdrop with “Thanks for watching” and a subscribe line.', ['outro', 'ending', 'subscribe', 'credits'], { recipe: 'end-card' }),
    entry('chapter-card', 'Chapter card', 'block', 'title-card', 'A chapter kicker over a large chapter title on a dimmed backdrop.', ['chapter', 'section', 'divider', 'part'], { recipe: 'chapter-card' }),
    entry('quote-card', 'Quote card', 'block', 'title-card', 'An italic pull quote with an attribution line on a dimmed backdrop.', ['quote', 'testimonial', 'pull-quote', 'review'], { recipe: 'quote-card' }),
    entry('stat-card', 'Stat card', 'block', 'title-card', 'A big number with an uppercase label underneath on a dimmed backdrop.', ['number', 'data', 'metric', 'percentage'], { recipe: 'stat-card' }),
    entry('countdown', 'Countdown number', 'block', 'overlay', 'A huge outlined number that pops in, for countdowns and list beats.', ['number', 'countdown', 'list', 'top-5'], { recipe: 'countdown' }),
    entry('progress-bar', 'Progress bar', 'block', 'overlay', 'A thin pill bar that sweeps across the bottom of the frame.', ['progress', 'bar', 'sweep', 'timer'], { recipe: 'progress-bar' }),
    entry('subscribe-bug', 'Subscribe bug', 'block', 'social', 'A red pill with a Subscribe label in the lower right.', ['subscribe', 'cta', 'youtube', 'social'], { recipe: 'subscribe-bug' }),
    entry('social-handle', 'Social handle', 'block', 'social', 'A boxed @handle in the lower right corner.', ['handle', 'tag', 'social', 'username'], { recipe: 'social-handle' }),
    entry('watermark', 'Watermark', 'block', 'social', 'A small dimmed logo or wordmark in the upper right corner.', ['logo', 'brand', 'watermark', 'corner'], { recipe: 'watermark' }),
    entry('letterbox-bars', 'Letterbox bars', 'block', 'frame', 'Two black cinematic bars across the top and bottom of the frame.', ['cinema', 'bars', 'widescreen', 'frame'], { recipe: 'letterbox-bars' }),
    entry('color-wash', 'Color wash', 'component', 'grade', 'An adjustment layer that split-tones everything beneath it with cool shadows and warm highlights.', ['split-tone', 'tint', 'grade', 'adjustment'], { recipe: 'color-wash' }),
    entry('film-grain-overlay', 'Film grain overlay', 'component', 'grade', 'An adjustment layer that adds film grain to everything beneath it.', ['grain', 'texture', 'film', 'adjustment'], { recipe: 'film-grain-overlay' }),
    entry('vignette-overlay', 'Vignette overlay', 'component', 'grade', 'An adjustment layer that darkens the corners of everything beneath it.', ['vignette', 'corners', 'lens', 'adjustment'], { recipe: 'vignette-overlay' }),
  ];
}

let cached: RegistryEntry[] | null = null;

/** Every installable registry entry: the curated presets plus the hand-built composite blocks. */
export function registryEntries(): RegistryEntry[] {
  if (cached === null) cached = [...compositeEntries(), ...presetEntries()];
  return cached;
}

export function findRegistryEntry(id: string): RegistryEntry | undefined {
  return registryEntries().find((candidate) => candidate.id === id);
}

export function registryCategories(): string[] {
  return [...new Set(registryEntries().map((candidate) => candidate.category))].sort();
}

function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== '');
}

function scoreEntry(candidate: RegistryEntry, tokens: string[]): number {
  const id = candidate.id.toLowerCase();
  const name = candidate.name.toLowerCase();
  const category = candidate.category.toLowerCase();
  const description = candidate.description.toLowerCase();
  const tags = candidate.tags.map((tag) => tag.toLowerCase());
  let score = 0;
  for (const token of tokens) {
    let hit = 0;
    if (id === token) hit += 12;
    else if (id.includes(token)) hit += 6;
    if (name === token) hit += 10;
    else if (name.includes(token)) hit += 5;
    if (category === token) hit += 4;
    else if (category.includes(token)) hit += 2;
    if (tags.some((tag) => tag === token)) hit += 4;
    else if (tags.some((tag) => tag.includes(token))) hit += 2;
    if (description.includes(token)) hit += 1;
    if (hit === 0) return 0;
    score += hit;
  }
  return score;
}

/**
 * Search the registry by words (all words must match somewhere), narrowing by kind, tag or
 * category. An empty query lists everything in id order.
 */
export function searchRegistry(query = '', filter: RegistryFilter = {}): RegistryEntry[] {
  const tokens = words(query);
  const narrowed = registryEntries().filter((candidate) => {
    if (filter.kind !== undefined && candidate.kind !== filter.kind) return false;
    if (filter.category !== undefined && candidate.category !== filter.category) return false;
    if (filter.tag !== undefined && !candidate.tags.includes(filter.tag.toLowerCase())) return false;
    return true;
  });
  if (tokens.length === 0) return [...narrowed].sort((a, b) => a.id.localeCompare(b.id));
  return narrowed
    .map((candidate) => ({ candidate, score: scoreEntry(candidate, tokens) }))
    .filter((scored) => scored.score > 0)
    .sort((a, b) => b.score - a.score || a.candidate.id.localeCompare(b.candidate.id))
    .map((scored) => scored.candidate);
}

/**
 * Expand one registry entry into the operations that install it. Preset entries delegate to
 * `presetOps`; composite blocks build their layers from ordinary track, clip and update ops.
 */
export function installRegistryEntry(project: Project, id: string, options: RegistryInstallOptions = {}): RegistryInstall {
  const found = findRegistryEntry(id);
  if (found === undefined) {
    throw new XuemintError('INVALID_ARGS', `No registry entry "${id}". Search with registry list.`, { id });
  }
  if (found.preset !== undefined) {
    const ops = presetOps(project, {
      preset: found.preset,
      ...(options.at === undefined ? {} : { at: options.at }),
      ...(options.value === undefined ? {} : { value: options.value }),
      ...(options.clipId === undefined ? {} : { clipId: options.clipId }),
    });
    return { entry: found, ops };
  }
  const recipe = found.recipe === undefined ? undefined : COMPOSITE_RECIPES[found.recipe];
  if (recipe === undefined) {
    throw new XuemintError('INVALID_ARGS', `Registry entry "${id}" has no installer.`, { id });
  }
  const result = recipe(project, {
    at: options.at ?? 0,
    duration: options.duration ?? 3,
    ...(options.value === undefined ? {} : { value: options.value }),
  });
  return { entry: found, ops: result.ops, trackId: result.trackId, clipId: result.clipId, start: result.start };
}
