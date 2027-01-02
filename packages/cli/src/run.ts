import { resolve } from 'node:path';
import { XuemintError, durationOf, type Project } from '@xuemint/schema';
import { ProjectStore, type Author } from '@xuemint/core';
import { probeMedia } from '@xuemint/render';
import { UsageError, parseArgv, type ParsedArgs } from './flags.js';
import { createProject, status } from './commands/project.js';
import {
  addAsset,
  adjustClip,
  nullClip,
  assetCommand,
  duplicateClip,
  moveClip,
  removeClip,
  splitClip,
  textClip,
  trackCommand,
  trimClip,
  undoCommand,
} from './commands/edit.js';
import { audioCommand, stillCommand, subsCommand } from './commands/export.js';
import { renderCommand } from './commands/render.js';
import { compareCommand } from './commands/compare.js';
import { beatsCommand } from './commands/beats.js';
import { exprCommand, scriptCommand } from './commands/expr.js';
import { interopCommand } from './commands/interop.js';
import { reverseCommand, styleSampleCommand } from './commands/reverse.js';
import { captionsCommand, recutCommand } from './commands/captions.js';
import { audioAnalyzeCommand, audioFxCommand, carveCommand, levellerCommand, normalizeAudioCommand, rhythmCommand, sectionsCommand } from './commands/audio-fx.js';
import { batchCommand, distributeCommand, workerCommand } from './commands/batch.js';
import { libraryCommand } from './commands/library.js';
import { registryCommand } from './commands/registry.js';
import { controlCommand } from './commands/control.js';
import { lintCommand } from './commands/lint.js';
import { timecodeCommand } from './commands/timecode.js';
import { shareCommand } from './commands/share.js';
import { setCommand } from './commands/set.js';
import { listOperations } from './commands/ops.js';
import { pluginCommand } from './commands/plugin.js';
import { vfxCommand } from './commands/vfx.js';
import { templateCommand } from './commands/template.js';
import { fontCommand } from './commands/font.js';
import { lutCommand } from './commands/lut.js';
import { applyCommand, clearCommand } from './commands/timeline.js';
import { importCommand } from './commands/import.js';
import { compCommand } from './commands/comp.js';
import { groupCommand } from './commands/group.js';
import { linkCommand } from './commands/link.js';
import { dataCommand } from './commands/data.js';
import { shapeCommand } from './commands/shape.js';
import { cameraCommand } from './commands/camera.js';
import { colorCommand } from './commands/color.js';
import { proxyCommand } from './commands/proxy.js';
import { cacheCommand } from './commands/cache.js';
import { modelCommand } from './commands/model.js';
import { particlesCommand } from './commands/particles.js';
import { waveformCommand } from './commands/waveform.js';
import { stabilizeCommand } from './commands/stabilize.js';
import { subjectCommand } from './commands/subject.js';
import { warpCommand } from './commands/warp.js';
import { trackingCommand } from './commands/tracking.js';

export type CliIo = {
  out(line: string): void;
  err(line: string): void;
  cwd: string;
  env: Record<string, string | undefined>;
};

/** Everything a command may use; `run` opens the store and closes it after the command. */
export type CommandContext = {
  store: ProjectStore;
  project: Project;
  parsed: ParsedArgs;
  io: CliIo;
  author: Author;
};

/* `raw` is a command's whole output, printed instead of the usual envelope. */
export type CommandResult = { project: Project; note: string; raw?: string };

export type CliVerb = { summary: string; usage: string; ops: string[] };

/** The verb table is the CLI's whole surface, and every name here is a registry operation. */
export const CLI_VERBS: Record<string, CliVerb> = {
  new: { summary: 'Create a project', usage: 'new <dir> [--name <name>] [--size 1920x1080] [--fps 30] [--transparent] [--proxies] [--color-working srgb|rec709|rec2020|p3|acescg] [--color-output srgb|rec709|rec2020|p3|hdr10|hlg] [--float]', ops: [] },
  status: { summary: 'Show a project', usage: 'status <dir> [--json]', ops: [] },
  add: {
    summary: 'Import an asset and place it, or place a composition',
    usage:
      'add <dir> --asset <file> [--track <id>] [--at 0] [--duration <s>] [--volume 0] | add <dir> --comp <id> [--track <id>] [--at 0] [--in 0] [--duration <s>]',
    ops: ['clip.add', 'track.add'],
  },
  comp: {
    summary: 'Create, list, rename or remove compositions',
    usage: 'comp <dir> add <name> | comp <dir> list | comp <dir> rename <id> <name> | comp <dir> rm <id> [--force]',
    ops: ['comp.add', 'comp.update', 'comp.remove'],
  },
  group: {
    summary: 'Create, list, update, assign or remove layer groups',
    usage:
      'group <dir> list | group <dir> add [--name <name>] [--clips <id,id>] [--collapsed] | group <dir> update <groupId> [--name <name>] [--collapsed|--expanded] [--x 0.5] [--y 0.5] [--scale 1] [--rotation 0] [--opacity 1] [--motion <id>] [--motion-strength 1] [--look <look>] [--look-strength 1] [--brightness 0] [--contrast 0] [--saturation 0] [--temperature 0] [--invert 0] [--grade <json>] [--effects <json>] [--keyframes <json>] | group <dir> assign <groupId>|none <clipId>... | group <dir> rm <groupId>',
    ops: ['group.add', 'group.update', 'group.assign', 'group.remove'],
  },
  link: {
    summary: 'Create, list, update or remove property links and generators',
    usage:
      'link <dir> list | link <dir> add --target clip:<clipId>:<property>|group:<groupId>:<property> --source <json> [--map <json>] [--id <id>] [--disabled] | link <dir> update <linkId> [--target ...] [--source <json>] [--map <json>] [--enabled|--disabled] | link <dir> rm <linkId>',
    ops: ['link.add', 'link.update', 'link.remove'],
  },
  color: {
    summary: 'Set the managed colour settings (working space, output space, float, HDR metadata) or show them',
    usage:
      'color <dir> [--working srgb|rec709|rec2020|p3|acescg] [--output srgb|rec709|rec2020|p3|hdr10|hlg] [--float|--no-float] [--max-cll 1000] [--max-fall 400] [--mastering \'G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,1)\'] | color <dir> show',
    ops: ['project.update'],
  },
  camera: {
    summary: 'Set the 2.5D camera, show it, or manage its point lights',
    usage:
      'camera <dir> [--enabled|--disabled] [--x 0.5] [--y 0.5] [--z 1] [--rotate-x 0] [--rotate-y 0] [--rotate-z 0] [--fov 53.13] [--focus 1] [--aperture 0] [--projection perspective|orthographic] [--renderer raster|pathtrace] [--path-samples 8] [--keys \'[{"at":0,"x":0.2},{"at":2,"x":0.8}]\' | --keys-file <file.json>] [--reset] | camera <dir> show | camera <dir> view [--view front|top|left|right|custom] | camera <dir> light add --x 0.5 --y 0.5 [--z 1] [--color #ffffff] [--intensity 1] [--radius 2] [--shadows] [--id <id>] | camera <dir> light update <lightId> [--x 0.5] [--y 0.5] [--z 1] [--color #ffffff] [--intensity 1] [--radius 2] [--shadows|--no-shadows] | camera <dir> light rm <lightId>',
    ops: ['camera.set', 'light.add', 'light.update', 'light.remove'],
  },
  data: {
    summary: 'Store, list or remove named numeric series for data-driven links',
    usage: 'data <dir> list | data <dir> set <key> \'[0.2, 0.8, 0.5]\' | data <dir> rm <key>',
    ops: ['data.set', 'data.remove'],
  },
  text: {
    summary: 'Add a caption, or change one with --clip',
    usage:
      'text <dir> --text "<text>" [--at 0] [--duration 2] [--track <id>] [--clip <id>] [--font <family>] [--font-size 48] [--color #rrggbb] [--x 0.5] [--y 0.5] [--align left|center|right] [--bold|--no-bold] [--italic|--no-italic] [--underline|--no-underline] [--uppercase|--no-uppercase] [--letter-spacing 0] [--runs \'[{"start":0,"end":4,"bold":true}]\' | --runs-file <file.json>] [--animators \'<json>\'] [--font-variations \'<json>\'] [--fill solid|gradient] [--fill-color2 #rrggbb] [--fill-angle 180] [--reveal none|words|letters] [--reveal-interval 0.16] [--animation none|fade|rise|drop|slide|pop|zoom|blur|stamp|slide-left|slide-right|slide-up|slide-down|flip|spin|swing|bounce|elastic|wave|scatter|glitch|flicker|wipe|shutter|focus|typewriter|karaoke|sway|iris|diagonal|blinds|clock|split|curtain] [--highlight-color #rrggbb] [--curve 0] [--outline-width 0] [--outline-color #rrggbb] [--shadow 0] [--shadow-color #rrggbb] [--box|--no-box] [--box-color #rrggbb] [--box-opacity 0.6] [--glow 0] [--glow-color #rrggbb] [--glow-strength 0.85] [--outline2 0] [--outline2-color #rrggbb] [--frame none|solid|dashed|double] [--frame-color #rrggbb] [--frame-width 3] [--frame-padding 12] [--extrude 0] [--extrude-angle 45] [--extrude-color #rrggbb] [--rgb-split 0] [--rgb-angle 0] [--texture none|grunge|distress|speckle|scanline|weathered] [--texture-strength 0.5] [--motion-blur 0] [--motion-blur-angle 0] [--shadow-layers 0] [--shadow-blur 0] [--text-blend normal|multiply|screen|overlay|soft-light|hard-light|difference|exclusion|lighten|darken|color-dodge] [--easing linear|ease-in|ease-out|ease-in-out|back] [--exit none|fade|blur|drop|rise|zoom-out|slide-left|slide-right|glitch|flicker|spin] [--exit-duration 0.35]',
    ops: ['clip.add', 'clip.setText', 'track.add'],
  },
  adjust: {
    summary: 'Place an adjustment layer that grades or effects every layer beneath it',
    usage: 'adjust <dir> [--track <id>] [--at 0] [--duration 2] [--above-text]',
    ops: ['clip.add', 'track.add'],
  },
  model: {
    summary: 'Edit a 3D model layer: rotation, spin, size, colour, ambient, wireframe and rotation keys',
    usage:
      'model <dir> set <clipId> [--yaw 0] [--pitch 0] [--roll 0] [--spin 0] [--size 0.8] [--color #ffffff] [--ambient 0.35] [--wireframe] | model <dir> show <clipId> | model <dir> key add <clipId> --at 0 [--yaw 0] [--pitch 0] [--roll 0] | model <dir> key rm <clipId> <index>',
    ops: ['clip.setModel'],
  },
  shape: {
    summary: 'Add a vector shape layer, replace its shapes, or show them',
    usage:
      "shape <dir> add [--kind rect|ellipse|polygon|path] [--track <id>] [--at 0] [--duration 3] | shape <dir> set <clipId> --shape '<shape layer JSON>' | --file <layer.json> | shape <dir> show <clipId>",
    ops: ['clip.add', 'clip.setShape', 'track.add'],
  },
  waveform: {
    summary: 'Add an audio-reactive waveform layer, edit it, or show it',
    usage:
      'waveform <dir> add --source <clipId> [--style bars|dots|dashes|line] [--bars 64] [--gap 0.35] [--height 0.22] [--min-height 0.04] [--slant -30] [--variation 0.35] [--pulse 1.2] [--seed 1] [--center-gap 0] [--color #ffffff] [--color2 #ffffff] [--opacity 1] [--glow 0] [--blend normal|add|screen] [--track <id>] [--at 0] [--duration 4] | waveform <dir> set <clipId> [--source <clipId>] [--style ...] [--bars 64] [--gap 0.35] [--height 0.22] [--min-height 0.04] [--slant -30] [--variation 0.35] [--pulse 1.2] [--seed 1] [--center-gap 0] [--color #ffffff] [--color2 #ffffff] [--opacity 1] [--glow 0] [--blend normal|add|screen] | waveform <dir> show <clipId>',
    ops: ['clip.add', 'clip.setWaveform', 'track.add'],
  },
  particles: {
    summary: 'Add a particle layer, edit its settings, or show them',
    usage:
      'particles <dir> add [--preset dust|sparks|snow|confetti|smoke|trail|crowd|bokeh|light-leak|streak] [--sprite <assetId>] [--track <id>] [--at 0] [--duration 4] | particles <dir> set <clipId> [--preset ...] [--count 60] [--seed 1] [--emitter x,y,w,h] [--direction -90] [--spread 180] [--speed 0.04] [--gravity -0.01] [--wind 0] [--turbulence 0.3] [--lifetime 6] [--size 0.006] [--size-variance 0.5] [--color #fff4d6] [--color2 #ffffff] [--opacity 0.8] [--shape circle|square|spark|snowflake|confetti|smoke|bokeh|streak] [--sprite <assetId>|none] [--blend normal|add|screen] [--fade none|in|out|both] [--trail 0] [--loop|--no-loop] | particles <dir> show <clipId>',
    ops: ['clip.add', 'clip.setParticles', 'track.add'],
  },
  tracking: {
    summary: 'Track a clip into a motion track, list, show, remove or bake tracks',
    usage:
      'tracking <dir> add <clipId> [--kind point|planar|face|camera] [--region x,y,w,h] [--start s] [--end s] [--fps 10] [--name <name>] [--apply position|x|y|scale|rotation] [--no-store] | tracking <dir> list | tracking <dir> show <trackId> | tracking <dir> rm <trackId> | tracking <dir> apply <trackId> <clipId> [--property position|x|y|scale|rotation] [--tolerance 0.002] | tracking <dir> landmarks <clipId> --model <onnx> [--at 0] [--out <file.json>] | tracking <dir> landmarks <clipId> [--preset face-landmarker|face-mesh|<onnx>] [--detector <id|onnx>] [--no-refine] [--at 0] [--out <file.json>]',
    ops: ['motionTrack.add', 'motionTrack.update', 'motionTrack.remove', 'motionTrack.apply'],
  },
  stabilize: {
    summary: 'Warp-stabilise a clip, show its stabilisation or remove it',
    usage:
      'stabilize <dir> apply <clipId> [--smoothness 0.5] [--crop 0.05] [--method position|similarity] [--rolling-shutter 0] [--no-store] | stabilize <dir> show <clipId> | stabilize <dir> rm <clipId>',
    ops: ['stabilize.set', 'stabilize.remove'],
  },
  subject: {
    summary: "Isolate a clip's subject automatically, show the isolation or remove it",
    usage:
      'subject <dir> apply <clipId> [--seed x,y] [--tolerance 0.15] [--feather 0.02] [--edge-snap 0.5] [--mode show|hide] [--points 24] [--model <onnx>] [--sam] [--point x,y[:fg|bg]] [--box x0,y0,x1,y1] [--sam-encoder <id|onnx>] [--sam-decoder <id|onnx>] [--sam-frames first|all] [--refine] [--helper <command>] [--no-store] | subject <dir> show <clipId> | subject <dir> rm <clipId>',
    ops: ['subject.set', 'subject.remove'],
  },
  warp: {
    summary: 'Warp a clip with puppet pins, a control mesh or liquify strokes, show it or remove it',
    usage:
      'warp <dir> apply <clipId> [--pins JSON] [--mesh JSON] [--liquify JSON] [--no-store] | warp <dir> show <clipId> | warp <dir> rm <clipId>',
    ops: ['warp.set', 'warp.remove'],
  },
  null: {
    summary: 'Place a null object controller whose transform drives its children',
    usage: 'null <dir> [--track <id>] [--at 0] [--duration 2] [--x 0.5] [--y 0.5] [--scale 1] [--rotation 0]',
    ops: ['clip.add', 'track.add'],
  },
  mv: { summary: 'Move a clip', usage: 'mv <dir> --clip <id> [--to <s>] [--track <id>]', ops: ['clip.move'] },
  trim: { summary: 'Trim a clip', usage: 'trim <dir> --clip <id> [--start <s>] [--duration <s>]', ops: ['clip.trim'] },
  split: { summary: 'Split a clip in two', usage: 'split <dir> --clip <id> --at <s>', ops: ['clip.split'] },
  rm: { summary: 'Remove a clip', usage: 'rm <dir> --clip <id>', ops: ['clip.remove'] },
  track: {
    summary: 'Add or remove a track',
    usage: 'track <dir> add <video|audio|caption> [--name <name>] [--comp <id>] | track <dir> rm <id> [--force]',
    ops: ['track.add', 'track.remove'],
  },
  set: {
    summary: 'Change placement, fades, keyframes, colour, bars, VFX, transitions, blend, sound or track flags',
    usage:
      'set <dir> clip <id> [--x 0.5] [--y 0.5] [--scale 1] [--rotation 0] [--z 0] [--rotate-x 0] [--rotate-y 0] [--opacity 1] [--fade-in 0] [--fade-out 0] [--speed 1] [--volume 1] [--invert 0] [--pitch 0] [--auto-fill] [--font <family>] [--font-size 48] [--color #rrggbb] [--align left|center|right] [--bold|--no-bold] [--italic|--no-italic] [--underline|--no-underline] [--uppercase|--no-uppercase] [--letter-spacing 0] [--fill solid|gradient] [--fill-color2 #rrggbb] [--fill-angle 180] [--reveal none|words|letters] [--animation <name>] [--font-variations \'<json>\'] [--outline-width 0] [--outline-color #rrggbb] [--shadow 0] [--shadow-color #rrggbb] [--box|--no-box] [--box-color #rrggbb] [--box-opacity 0.6] [--glow 0] [--glow-color #rrggbb] [--texture none|grunge|distress|speckle|scanline|weathered] [--texture-strength 0.5] [--shadow-layers 0] [--shadow-blur 0] [--text-x 0.5|none] [--text-y 0.5|none] [--motion <id>] [--motion-strength 1] [--motion-edge none|mirror|tile|stretch] [--shutter-angle 180] [--shutter-samples 8] [--shutter-phase -90] [--blend overlay] [--effects \'[{"id":"rgb-split","strength":1}]\' | --effects-file <file.json>] [--plugin-effects \'[{"plugin":"acme.fx","effect":"red-gain","params":{"gain":2}}]\' | --plugin-effects-file <file.json>] [--template-values \'{"title":"Hello"}\'] [--transition \'{"kind":"wipe-left","duration":0.4}\' | none] [--keyframes \'{"scale":[...]}\' | --keyframes-file <file.json>] [--selective \'{"target":"#0000ff","hue":-120}\' | --selective-file <file.json>] [--bars \'{"top":0.12,"bottom":0.12,"color":"#ffffff"}\' | --bars-file <file.json>] [--masks \'[{"x":0.6,"y":0.8,"width":0.4,"height":0.15,"mode":"blur"}]\' | --masks-file <file.json>] [--mask \'[{"shape":"ellipse","points":[{"x":0.3,"y":0.3},{"x":0.7,"y":0.7}],"mode":"blur"}]\' | --mask-file <file.json>] [--matte <clipId>|none] [--matte-mode alpha|alpha-inverted|luma|luma-inverted] [--eq \'{"low":6,"mid":-3,"high":2}\' | --eq-file <file.json>] [--duck \'{"by":"trk_voice","amount":12}\' | --duck-file <file.json>] [--reverb \'{"send":0.5,"decay":2}\' | --reverb-file <file.json>] [--compressor \'{"threshold":-18,"ratio":4}\' | --compressor-file <file.json>] [--multiband \'{"lowHz":200,"highHz":4000,"low":{"ratio":4}}\' | --multiband-file <file.json>] [--grade \'{"exposure":0.5}\' | --grade-file <file.json>] [--comp-id <id>|none] [--above-text|--no-above-text] [--adjustment|--no-adjustment] [--parent <clipId>|none] [--null|--no-null] [--group <groupId>|none] | set <dir> track <id> [--name <name>] [--index 0] [--locked|--no-locked] [--hidden|--no-hidden] [--muted|--no-muted]',
    ops: ['clip.update', 'clip.setText', 'track.update'],
  },
  dup: { summary: 'Duplicate a clip after itself', usage: 'dup <dir> <clipId> [--at <s>]', ops: ['clip.duplicate'] },
  asset: { summary: 'Remove an asset', usage: 'asset <dir> rm <assetId> [--force]', ops: ['asset.remove'] },
  font: {
    summary: 'Bundle a font, list bundled fonts, or remove one',
    usage: 'font <dir> add <file.ttf> | font <dir> list | font <dir> rm <fontId>',
    ops: ['font.remove'],
  },
  lut: {
    summary: 'Import a .cube LUT, list imported LUTs, or remove one',
    usage: 'lut <dir> add <file.cube> | lut <dir> list | lut <dir> rm <lutId>',
    ops: ['lut.remove'],
  },
  still: { summary: 'Export one frame as a still', usage: 'still <dir> --at <s> -o <out.png> [--width <px>] [--pathtrace] [--samples <n>] [--no-cache] [--root <workspace>]', ops: [] },
  vfx: {
    summary: 'List plugin VFX contributions or the built-in VFX registry and EffectCraft roadmap',
    usage: 'vfx <dir> list [--root <workspace>] | vfx <dir> registry [--category <glitch|light|blur|stylize|distort|film|layer|time|key|sim>] [--missing] [--json]',
    ops: [],
  },
  template: {
    summary: 'Expose a composition as a reusable template and set its exposed values',
    usage: 'template <dir> list | template <dir> add <comp> --name <name> --properties <json> | template <dir> update <template> [--name <name>] [--properties <json>] | template <dir> rm <template> [--force] | template <dir> set <clipId> --values <json>',
    ops: ['template.add', 'template.update', 'template.remove'],
  },
  proxy: {
    summary: 'Build, list or clear low-resolution proxy media for the video assets',
    usage: 'proxy <dir> build | proxy <dir> show | proxy <dir> clear',
    ops: [],
  },
  cache: {
    summary: 'Show or clear the render cache (cached stills and rendered outputs)',
    usage: 'cache <dir> show | cache <dir> clear',
    ops: [],
  },
  subs: { summary: 'Write subtitles as SRT or VTT', usage: 'subs <dir> [--format srt|vtt] [-o <out>]', ops: [] },
  audio: { summary: 'Export the finished mix as WAV or AIFF', usage: 'audio <dir> -o <out.wav|out.aiff> [--format wav|aiff] [--sample-rate 44100|48000|96000]', ops: [] },
  import: {
    summary: 'Import an asset without placing it, optionally trimmed or reframed',
    usage:
      'import <dir> <file> [--trim-start 0] [--trim-end 2.5] [--trim-duration 2] [--aspect 9:16] [--focus-x 0.5] [--focus-y 0.5] [--width 1080] [--height 1920]',
    ops: [],
  },
  undo: { summary: 'Undo the last edit', usage: 'undo <dir>', ops: [] },
  render: {
    summary: 'Render the film',
    usage: 'render <dir> -o <out.mp4|out.mov|out.webm|out.gif|frames-dir> [--format h264|h265|av1|prores|prores4444|dnxhr|webm|hls|gif|png|exr|tiff|targa|jpeg] [--template web-h264|...] [--alpha] [--preset 1080p|720p|vertical-1080|square-1080|portrait-1440|landscape-4k|portrait-4k|square-4k] [--range 2.5:5.0] [--loudness -14] [--true-peak -1.5] [--master-gain 4] [--loudness-range 7] [--compressor \'{"threshold":-18,"ratio":4}\' | --compressor-file <file.json>] [--sample-rate 44100|48000|96000] [--workers 1..8] [--no-cache] [--proxies] [--hwaccel] [--gpu] [--fields progressive|upper|lower] [--pulldown off|wwssw|wssww] [--crop x,y,w,h] [--resize WxH] [--exr-compression none|rle|zip1|zip16] [--exr-bit-depth half|float] [--post-render <command>] [--post-render-args "<args>"] [--log <file.jsonl>] [--variables \'{}\' | --variables-file <file.json>] [--strict-variables] [--root <workspace>]',
    ops: [],
  },
  compare: {
    summary: 'Compare a render against a reference, detect cuts, or match a shot',
    usage: 'compare <dir> --file <out.mp4> [--reference <ref.mp4>] [--cuts] [--cuts-fps 15] [--cuts-threshold 22] [--match-source <src.mp4> --at <s>] [--fps 10] [--start <s>] [--end <s>] [--json]',
    ops: [],
  },
  beats: {
    summary: 'Detect tempo, beats and onsets in audio',
    usage: 'beats <dir> (--file <audio> | --asset <id>) [--start <s>] [--end <s>] [--store] [--json]',
    ops: [],
  },
  expr: {
    summary: 'Evaluate a sandboxed JavaScript expression (array-aware maths, expression helpers and object model)',
    usage: 'expr <dir> --expr "<javascript>" [--time <s>] [--value <n|a,b>] [--clip <id>] [--property <name>] [--seed <n>] [--json]',
    ops: [],
  },
  script: {
    summary: 'Run a sandboxed script (app.project, layers, properties) and apply its edits',
    usage: 'script <dir> (--file <script.js> | --code "<javascript>") [--dry-run] [--json]',
    ops: ['clip.update'],
  },
  batch: {
    summary: 'Render one output per row of a rows file with row variables applied',
    usage: 'batch <dir> --rows <rows.json> --out <template.mp4> [--format h264] [--preset ...] [--workers 1..8] [--concurrency 1..4] [--fail-fast] [--resume] [--strict-variables] [--manifest <file>] [--json]',
    ops: [],
  },
  distribute: {
    summary: 'Split a render into range chunks on a shared job queue and join the results',
    usage: 'distribute <dir> -o <out.mp4> --queue <dir> [--chunks 4] [--format h264] [--preset ...] [--workers 1..8] [--local] [--timeout 600] [--json]',
    ops: [],
  },
  worker: {
    summary: 'Claim and render jobs from a shared render queue directory',
    usage: 'worker --queue <dir> [--max-jobs 1] [--poll 250] [--json]',
    ops: [],
  },
  'audio-fx': {
    summary: 'List and apply audio FX chain presets, profiles and jobs (voice, music, repair, character, space, utility)',
    usage: 'audio-fx list [--json] | audio-fx apply <dir> <preset|job> [--clip <id>] [--profile voice|music|sfx] [--json]',
    ops: ['clip.update'],
  },
  carve: {
    summary: 'Make room for the voice track under the music: sidechain ducking, or measured band dips with --strength',
    usage: 'carve <dir> --voice <trackId> [--music <trackId>] [--amount 12] [--attack 15] [--release 250] [--threshold -30] [--strength 0.25] [--json]',
    ops: ['clip.update'],
  },
  leveller: {
    summary: 'Even out a clip\'s levels by writing adaptive volume keyframes',
    usage: 'leveller <dir> --clip <clipId> [--strength 0.5] [--dry-run] [--json]',
    ops: ['clip.update'],
  },
  sections: {
    summary: 'Detect musical sections in an audio or video file',
    usage: 'sections <dir> --file <audio|video> [--min-length 4] [--no-snap] [--json]',
    ops: [],
  },
  'audio-analyze': {
    summary: 'Report tempo, beats, onsets, sections and loudness for one file',
    usage: 'audio-analyze <dir> --file <audio|video> [--min-length 4] [--no-snap] [--json]',
    ops: [],
  },
  rhythm: {
    summary: 'Report beats, downbeats, meter and a tempo curve for one file',
    usage: 'rhythm <dir> --file <audio|video> [--start 0] [--end] [--json]',
    ops: [],
  },
  'normalize-audio': {
    summary: 'Normalize a clip\'s loudness to a LUFS target or match a reference clip',
    usage: 'normalize-audio <dir> --clip <clipId> [--lufs -16] [--reference <clipId>] [--tolerance 0.5] [--dry-run] [--json]',
    ops: ['clip.update'],
  },
  captions: {
    summary: 'Import SRT/VTT/JSON captions or transcribe speech into caption clips',
    usage:
      'captions <dir> import --file <captions.srt|vtt|json> [--track <id>] [--replace] [--style caption-clean] [--at 0] [--max-chars 42] [--max-duration 4] [--json] | captions <dir> transcribe --file <audio|video> [--language en] [--model <ggml.bin>] [--engine auto|ffmpeg|whisper|whisper-cli|command] [--command <program>] [--command-args "<args>"] [--out <file.srt|vtt>] [--track <id>] [--replace] [--style ...] [--json]',
    ops: ['track.add', 'track.update', 'clip.add', 'clip.remove'],
  },
  recut: {
    summary: 'Remove long pauses from a clip by detecting silences and joining the kept stretches',
    usage: 'recut <dir> --clip <clipId> [--min-pause 0.6] [--padding 0.08] [--noise -35] [--no-ripple] [--dry-run] [--json]',
    ops: ['clip.recut'],
  },
  reverse: {
    summary: 'Analyse a reference video into a rebuild plan (canvas, cuts, shots, look, palette, beats)',
    usage: 'reverse <dir> --file <video> [--fps 15] [--threshold 22] [--colors 6] [--write] [--json]',
    ops: [],
  },
  'style-sample': {
    summary: 'Sample a reference video style (pacing, look, palette, tempo) and suggest registry entries',
    usage: 'style-sample <dir> --file <video> [--fps 15] [--threshold 22] [--colors 6] [--write] [--json]',
    ops: [],
  },
  interop: {
    summary: 'Import artwork and timelines, or export Lottie, FCPXML, OTIO, EDL, AAF and OMF',
    usage: 'interop <dir> lottie --file <x.json|file.lottie> [--at 0] [--duration <s>] [--track <id>] [--json] | interop <dir> lottie-export [--out <file.json|file.lottie>] [--name <name>] [--json] | interop <dir> svg --file <x.svg> [--at 0] [--duration <s>] [--track <id>] [--json] | interop <dir> fcpxml|otio|edl|aaf|omf [--out <file>] | interop <dir> fcpxml-import|otio-import|edl-import|aaf-import|omf-import --file <file> [--at 0] [--fps <rate>] [--json]',
    ops: ['clip.add', 'clip.setShape', 'clip.setText'],
  },
  library: {
    summary: 'Search and import free-library stills, clips, SFX and music',
    usage: 'library list [--q words] [--kind image|video|audio] [--tag whoosh] [--category drums] [--bpm 120] [--bpm-min 90] [--bpm-max 130] [--json] | library import <dir> <id>',
    ops: [],
  },
  registry: {
    summary: 'Search and install ready-made blocks, presets and components',
    usage: 'registry list [--q words] [--kind block|component] [--tag tag] [--category category] [--json] | registry install <dir> <id> [--at 0] [--duration 3] [--text "..."] [--clip <id>] [--json]',
    ops: ['track.add', 'clip.add', 'clip.setText', 'clip.setShape', 'clip.update'],
  },
  lint: {
    summary: 'Lint a project for broken references, missing files, text overflow, contrast, shape bounds and motion issues',
    usage: 'lint <dir> [--strict] [--ready] [--json]',
    ops: [],
  },
  timecode: {
    summary: 'Format or parse SMPTE timecode with rational frame rates and drop-frame support',
    usage: 'timecode <seconds> --fps 29.97 [--drop-frame|--no-drop-frame] [--json] | timecode "<HH:MM:SS;FF>" --fps 29.97 --parse [--json]',
    ops: [],
  },
  share: {
    summary: 'Write a self-contained share page with the xuemint-player web component',
    usage: 'share <dir> [-o share.html] [--video out/film.mp4] [--poster out/poster.jpg] [--captions captions.srt] [--title "..."] [--json]',
    ops: [],
  },
  publish: {
    summary: 'Write a static publish folder (index.html, player.js, film, poster, captions)',
    usage: 'publish <dir> --out <folder> [--video out/film.mp4] [--poster out/poster.jpg] [--captions captions.srt] [--title "..."] [--json]',
    ops: [],
  },
  control: {
    summary: 'Scriptable control channel: list commands, execute one, read state, screenshot a page',
    usage: 'control list [--q words] [--read-only] [--json] | control describe <id> [--json] | control execute <dir> <id> [--params \'{...}\' | --params-file <file.json>] [--json] | control state <dir> [--json] | control screenshot --url <url> -o <file.png> [--width 1440] [--height 900] [--wait 500] [--json]',
    ops: [],
  },
  clear: {
    summary: 'Remove every clip and track, or empty the tracks with --keep-tracks',
    usage: 'clear <dir> [--keep-tracks]',
    ops: ['timeline.clear'],
  },
  apply: {
    summary: 'Apply several operations at once from a JSON file',
    usage: 'apply <dir> --ops <file.json> [--base-revision <n>]',
    ops: [],
  },
  ops: { summary: 'List the editing operations', usage: 'ops [--json]', ops: [] },
  plugin: {
    summary: 'Install, enable and run workspace plugins',
    usage:
      'plugin list | plugin install <folder> [--enable] [--grant project.read,...] | plugin remove <id> | plugin enable <id> [--grant ...] | plugin disable <id> | plugin run <id> <action> [--input \'{}\'] [--project <dir>] [--confirm] | plugin wasm <file> [--sandbox] | plugin helper --command <program> [--args \'[]\']',
    ops: [],
  },
};

function projectDir(parsed: ParsedArgs, io: CliIo): string {
  const given = parsed.positionals[0];
  if (given === undefined) {
    throw new UsageError('a project directory is required, for example: xuemint status ./film');
  }
  return resolve(io.cwd, given);
}

export function resolveAuthor(env: Record<string, string | undefined>): Author {
  const raw = env.XUEMINT_AUTHOR?.trim();
  if (raw === undefined || raw === '') return { kind: 'user', name: 'cli' };
  const separator = raw.indexOf(':');
  const kind = separator > 0 ? raw.slice(0, separator) : '';
  const name = separator > 0 ? raw.slice(separator + 1).trim() : '';
  if ((kind !== 'user' && kind !== 'agent' && kind !== 'chat') || name === '') {
    throw new UsageError(`XUEMINT_AUTHOR must look like user:ana or agent:claude, not "${raw}"`);
  }
  return { kind, name };
}

type ProjectEnvelope = { dir: string; id: string; revision: number; duration: number; tracks: number; clips: number };

function summarize(project: Project, dir: string): ProjectEnvelope {
  const clips = project.tracks.reduce((total, track) => total + track.clips.length, 0);
  return {
    dir,
    id: project.id,
    revision: project.revision,
    duration: Number(durationOf(project).toFixed(3)),
    tracks: project.tracks.length,
    clips,
  };
}

/* Every command answers with the same envelope, so a later UI can reuse the output verbatim. */
function emit(io: CliIo, json: boolean, result: CommandResult, dir: string): void {
  const summary = summarize(result.project, dir);
  if (result.raw !== undefined) {
    io.out(result.raw);
    return;
  }
  if (json) {
    io.out(JSON.stringify({ ok: true, project: summary }));
    return;
  }
  if (result.note !== '') io.out(result.note);
  io.out(`${result.project.name} (${result.project.id}) revision ${result.project.revision}`);
  io.out(
    `${result.project.width}x${result.project.height} @ ${result.project.fps} fps, ${summary.duration}s — ${summary.tracks} track(s), ${summary.clips} clip(s)`,
  );
}

function report(error: unknown, io: CliIo, json: boolean): number {
  if (error instanceof UsageError) {
    io.err(`xuemint: ${error.message}`);
    if (json) io.out(JSON.stringify({ ok: false, code: 'USAGE', message: error.message }));
    return 2;
  }
  const failure =
    error instanceof XuemintError
      ? error
      : new XuemintError('IO_FAILED', error instanceof Error ? error.message : String(error));
  if (json) {
    io.out(JSON.stringify({ ok: false, code: failure.code, message: failure.message, details: failure.details ?? {} }));
  } else {
    io.err(`ERROR ${failure.code}: ${failure.message}`);
  }
  return 1;
}

function dispatch(verb: string, context: CommandContext): Promise<CommandResult> {
  switch (verb) {
    case 'status':
      return status(context);
    case 'add':
      return addAsset(context);
    case 'text':
      return textClip(context);
    case 'adjust':
      return adjustClip(context);
    case 'shape':
      return shapeCommand(context);
    case 'null':
      return nullClip(context);
    case 'mv':
      return moveClip(context);
    case 'trim':
      return trimClip(context);
    case 'split':
      return splitClip(context);
    case 'rm':
      return removeClip(context);
    case 'track':
      return trackCommand(context);
    case 'comp':
      return compCommand(context);
    case 'group':
      return groupCommand(context);
    case 'link':
      return linkCommand(context);
    case 'data':
      return dataCommand(context);
    case 'camera':
      return cameraCommand(context);
    case 'color':
      return colorCommand(context);
    case 'proxy':
      return proxyCommand(context);
    case 'cache':
      return cacheCommand(context);
    case 'vfx':
      return vfxCommand(context);
    case 'template':
      return templateCommand(context);
    case 'model':
      return modelCommand(context);
    case 'particles':
      return particlesCommand(context);
    case 'waveform':
      return waveformCommand(context);
    case 'tracking':
      return trackingCommand(context);
    case 'stabilize':
      return stabilizeCommand(context);
    case 'subject':
      return subjectCommand(context);
    case 'warp':
      return warpCommand(context);
    case 'set':
      return setCommand(context);
    case 'dup':
      return duplicateClip(context);
    case 'asset':
      return assetCommand(context);
    case 'font':
      return fontCommand(context);
    case 'lut':
      return lutCommand(context);
    case 'clear':
      return clearCommand(context);
    case 'apply':
      return applyCommand(context);
    case 'still':
      return stillCommand(context);
    case 'subs':
      return subsCommand(context);
    case 'audio':
      return audioCommand(context);
    case 'import':
      return importCommand(context);
    case 'undo':
      return undoCommand(context);
    case 'render':
      return renderCommand(context);
    case 'compare':
      return compareCommand(context);
    case 'beats':
      return beatsCommand(context);
    case 'expr':
      return exprCommand(context);
    case 'script':
      return scriptCommand(context);
    case 'interop':
      return interopCommand(context);
    case 'batch':
      return batchCommand(context);
    case 'distribute':
      return distributeCommand(context);
    case 'carve':
      return carveCommand(context);
    case 'leveller':
      return levellerCommand(context);
    case 'sections':
      return sectionsCommand(context);
    case 'audio-analyze':
      return audioAnalyzeCommand(context);
    case 'rhythm':
      return rhythmCommand(context);
    case 'normalize-audio':
      return normalizeAudioCommand(context);
    case 'captions':
      return captionsCommand(context);
    case 'recut':
      return recutCommand(context);
    case 'reverse':
      return reverseCommand(context);
    case 'style-sample':
      return styleSampleCommand(context);
    default:
      throw new UsageError(`unknown command "${verb}"`);
  }
}

function printHelp(io: CliIo): void {
  io.out('xuemint — edit a film from the terminal');
  io.out('');
  io.out('usage: xuemint <command> [options]');
  io.out('');
  io.out('commands:');
  for (const verb of Object.values(CLI_VERBS)) io.out(`  ${verb.usage}`);
  io.out('');
  io.out('Every change goes into the project history, so undo always has somewhere to go.');
}

/**
 * The whole CLI in one function: parse, open one store, run one command, close the store. A
 * `XuemintError` exits 1 with `ERROR <CODE>: <message>`; a usage mistake exits 2.
 */
export async function run(argv: string[], io: CliIo): Promise<number> {
  let parsed: ParsedArgs;
  try {
    parsed = parseArgv(argv);
  } catch (error) {
    return report(error, io, false);
  }

  const verb = parsed.verb;
  if (verb === undefined || verb === 'help' || parsed.switches.has('help')) {
    printHelp(io);
    return 0;
  }
  if (CLI_VERBS[verb] === undefined) {
    printHelp(io);
    io.err(`xuemint: unknown command "${verb}"`);
    return 2;
  }

  const json = parsed.switches.has('json');
  try {
    if (verb === 'ops') {
      listOperations(io, json);
      return 0;
    }
    if (verb === 'plugin') {
      return await pluginCommand(parsed, io, json);
    }
    if (verb === 'library') {
      return await libraryCommand(parsed, io, json);
    }
    if (verb === 'registry') {
      return await registryCommand(parsed, io, json);
    }
    if (verb === 'control') {
      return await controlCommand(parsed, io, json);
    }
    if (verb === 'lint') {
      return await lintCommand(parsed, io, json);
    }
    if (verb === 'timecode') {
      return await timecodeCommand(parsed, io, json);
    }
    if (verb === 'share' || verb === 'publish') {
      return await shareCommand(parsed, io, json);
    }
    if (verb === 'audio-fx') {
      return await audioFxCommand(parsed, io, json);
    }
    if (verb === 'worker') {
      return await workerCommand(parsed, io, json);
    }
    if (verb === 'new') {
      const dir = projectDir(parsed, io);
      const project = await createProject(dir, parsed);
      emit(io, json, { project, note: `Created ${project.name} in ${dir}.` }, dir);
      return 0;
    }

    const dir = projectDir(parsed, io);
    const author = resolveAuthor(io.env);
    const store = await ProjectStore.open(dir, { probe: probeMedia });
    try {
      const result = await dispatch(verb, { store, project: store.read(), parsed, io, author });
      emit(io, json, result, store.dir);
      return 0;
    } finally {
      await store.close();
    }
  } catch (error) {
    return report(error, io, json);
  }
}
