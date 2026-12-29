import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { XuemintError, type Project } from '@xuemint/schema';
import { resolveFfmpeg } from './ffmpeg.js';
import { decodeRgbFrame } from './tracking.js';
import { parseOnnx, runOnnx, tensor, type OnnxModel, type OnnxTensor } from './onnx.js';
import type { SubjectFrame } from './subject.js';
import type { RgbFrame } from './tracking.js';

/**
 * Learned models (BM8): run ONNX segmentation (matte) and face-landmark models on CPU through
 * the pure-TypeScript ONNX engine. Models are not bundled; `MODEL_PRESETS` lists permissive
 * (Apache-2.0) models with their download URL and SHA-256, and `fetchModel` downloads and
 * verifies one into the project's `.xuemint/models/` folder.
 */
export type LearnedModel = {
  model: OnnxModel;
  inputName: string;
  inputDims: Array<number | null>;
  path?: string;
};

function wrapModel(model: OnnxModel, path?: string): LearnedModel {
  const input = model.inputs[0];
  if (input === undefined) throw new XuemintError('INVALID_ARGS', 'The ONNX model has no inputs.', {});
  return { model, inputName: input.name, inputDims: input.dims, ...(path === undefined ? {} : { path }) };
}

/** Parse an ONNX model from bytes. */
export function modelFromBytes(bytes: Uint8Array, path?: string): LearnedModel {
  try {
    return wrapModel(parseOnnx(bytes), path);
  } catch (error) {
    throw new XuemintError('INVALID_ARGS', `The ONNX model could not be read: ${error instanceof Error ? error.message : String(error)}`, {});
  }
}

/** Load an ONNX model file from disk. */
export async function loadOnnxModel(path: string): Promise<LearnedModel> {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await readFile(path));
  } catch (error) {
    throw new XuemintError('ASSET_UNREADABLE', `Could not read the ONNX model "${path}".`, { path, cause: String(error) });
  }
  return modelFromBytes(bytes, path);
}

export type ModelPreset = {
  id: string;
  kind: 'matte' | 'landmarks' | 'detector' | 'sam-encoder' | 'sam-decoder';
  label: string;
  url: string;
  sha256: string;
  license: string;
  inputSize: number;
  mean: [number, number, number];
  std: [number, number, number];
  description: string;
};

/** Permissive learned models that work with `modelMatte` and `faceLandmarks`. */
export const MODEL_PRESETS: readonly ModelPreset[] = [
  {
    id: 'u2netp',
    kind: 'matte',
    label: 'U²-NetP salient object matte',
    url: 'https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx',
    sha256: '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8',
    license: 'Apache-2.0 (U²-Net by Xuebin Qin et al.)',
    inputSize: 320,
    mean: [0.485, 0.456, 0.406],
    std: [0.229, 0.224, 0.225],
    description: '4.6 MB U²-Net small model that segments the main subject of a picture; input 1x3x320x320 ImageNet-normalised, output 1x1x320x320 saliency.',
  },
  {
    id: 'face-mesh',
    kind: 'landmarks',
    label: 'MediaPipe Face Mesh (468 landmarks)',
    url: 'https://github.com/yakhyo/mediapipe-face-mesh-onnx/releases/download/weights/face_mesh_Nx3x192x192.onnx',
    sha256: '3ca77cf59c18e4da0eccb46695bf604683fa564253e3385892981a5c274fb10f',
    license: 'Apache-2.0 (MediaPipe Face Mesh by Google, ONNX export by yakhyo)',
    inputSize: 192,
    mean: [0, 0, 0],
    std: [1, 1, 1],
    description: 'MediaPipe Face Mesh: input 1x3x192x192 face crop RGB 0..1, output 468 landmarks (x, y, z) in crop pixels plus a presence logit.',
  },
  {
    id: 'face-landmarker',
    kind: 'landmarks',
    label: 'MediaPipe Face Landmarker (478 landmarks)',
    url: 'https://github.com/yakhyo/mediapipe-face-mesh-onnx/releases/download/weights/face_landmarker_Nx3x256x256.onnx',
    sha256: '111795f8703cdeb6d0c68a9f3cc966a0f23f8786bb00f4577a11f461fc4276ac',
    license: 'Apache-2.0 (MediaPipe Face Landmarker by Google, ONNX export by yakhyo)',
    inputSize: 256,
    mean: [0, 0, 0],
    std: [1, 1, 1],
    description: 'MediaPipe Face Landmarker: input 1x3x256x256 face crop RGB 0..1, output 478 landmarks (468 mesh + 10 iris points) in crop pixels plus a presence logit.',
  },
  {
    id: 'face-detector',
    kind: 'detector',
    label: 'BlazeFace short-range face detector',
    url: 'https://github.com/yakhyo/mediapipe-face-mesh-onnx/releases/download/weights/face_detection_short_range.onnx',
    sha256: '2f2689b040becf555706d2cb978d2f0e3296ea82413734fba9a856c66c5f2b17',
    license: 'Apache-2.0 (MediaPipe BlazeFace by Google, ONNX export by yakhyo)',
    inputSize: 128,
    mean: [0.5, 0.5, 0.5],
    std: [0.5, 0.5, 0.5],
    description: 'BlazeFace short-range: 128x128 letterboxed RGB -1..1 input, 896 SSD anchors (box + 6 keypoints) and score logits.',
  },
  {
    id: 'mobile-sam-encoder',
    kind: 'sam-encoder',
    label: 'MobileSAM image encoder (TinyViT-5M)',
    url: 'https://huggingface.co/t9749/mobilesam-onnx/resolve/main/mobile_sam_image_encoder.onnx',
    sha256: '580f5fb648ea1062c0aabc26217aed56921985f03f0cbbd852bba81d760cc749',
    license: 'Apache-2.0 (MobileSAM by Chaoning Zhang et al.; MIT ONNX export by Acly)',
    inputSize: 1024,
    mean: [123.675, 116.28, 103.53],
    std: [58.395, 57.12, 57.375],
    description: 'MobileSAM TinyViT-5M encoder: input HxWx3 RGB 0..255 (long side 1024, zero-padded to 1024x1024 inside the graph), output 1x256x64x64 image embeddings.',
  },
  {
    id: 'mobile-sam-decoder',
    kind: 'sam-decoder',
    label: 'MobileSAM prompt decoder',
    url: 'https://huggingface.co/t9749/mobilesam-onnx/resolve/main/sam_mask_decoder_single.onnx',
    sha256: '93915fc7c993ab9d59ab8c9ccd3bce37f7509c81ab4150a74abd4d2abbd8570d',
    license: 'Apache-2.0 (MobileSAM by Chaoning Zhang et al.; MIT ONNX export by Acly)',
    inputSize: 1024,
    mean: [0, 0, 0],
    std: [1, 1, 1],
    description: 'MobileSAM prompt decoder: image embeddings, point/box coordinates and labels, optional 256x256 mask prior and orig_im_size [h, w]; outputs mask logits, iou_predictions and low_res_masks.',
  },
];

export function modelPreset(id: string): ModelPreset {
  const preset = MODEL_PRESETS.find((candidate) => candidate.id === id);
  if (preset === undefined) {
    throw new XuemintError('INVALID_ARGS', `Unknown model preset "${id}"; use ${MODEL_PRESETS.map((p) => p.id).join(', ')}.`, { id });
  }
  return preset;
}

/** Download a model file (optionally verifying its SHA-256) and return the written path. */
export async function fetchModel(
  url: string,
  dest: string,
  options: { sha256?: string; fetch?: typeof fetch } = {},
): Promise<{ path: string; bytes: number; sha256: string }> {
  const doFetch = options.fetch ?? globalThis.fetch;
  const response = await doFetch(url);
  if (!response.ok) {
    throw new XuemintError('ASSET_UNREADABLE', `The model download failed with HTTP ${response.status}.`, { url, status: response.status });
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (options.sha256 !== undefined && options.sha256 !== '' && sha256 !== options.sha256) {
    throw new XuemintError('ASSET_UNREADABLE', 'The downloaded model does not match its expected SHA-256.', { url, expected: options.sha256, actual: sha256 });
  }
  await mkdir(dirname(dest), { recursive: true });
  await writeFile(dest, bytes);
  return { path: dest, bytes: bytes.length, sha256 };
}

/** Download a preset model into `<projectDir>/.xuemint/models/<id>.onnx` and load it. */
export async function loadPresetModel(projectDir: string, id: string, options: { fetch?: typeof fetch } = {}): Promise<LearnedModel> {
  const preset = modelPreset(id);
  const dest = `${projectDir}/.xuemint/models/${preset.id}.onnx`;
  try {
    return await loadOnnxModel(dest);
  } catch {
    const downloaded = await fetchModel(preset.url, dest, {
      ...(preset.sha256 === '' ? {} : { sha256: preset.sha256 }),
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    });
    return modelFromBytes(new Uint8Array(await readFile(downloaded.path)), downloaded.path);
  }
}

/** True when `ref` names one of `MODEL_PRESETS`. */
export function isModelPreset(ref: string): boolean {
  return MODEL_PRESETS.some((preset) => preset.id === ref);
}

/** Load a model reference: a preset id (downloaded and cached under `.xuemint/models/`) or a project-relative ONNX path. */
export async function loadModelRef(projectDir: string, ref: string, options: { fetch?: typeof fetch } = {}): Promise<LearnedModel> {
  if (isModelPreset(ref)) return loadPresetModel(projectDir, ref, options);
  return loadOnnxModel(isAbsolute(ref) ? ref : join(projectDir, ref));
}

export type ClipFrameDecodeOptions = {
  clipId: string;
  /** Clip-local time in seconds (default 0). */
  at?: number;
  /** Decode width in pixels (default 320; height follows the project aspect). */
  width?: number;
  ffmpeg?: string;
};

export type ClipFrameDecodeResult = {
  clipId: string;
  at: number;
  width: number;
  height: number;
  frame: RgbFrame;
};

/** Decode one RGB frame of a picture clip at a clip-local time. */
export async function decodeClipFrame(project: Project, projectDir: string, options: ClipFrameDecodeOptions): Promise<ClipFrameDecodeResult> {
  const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
  let clip: Project['tracks'][number]['clips'][number] | undefined;
  for (const track of tracks) {
    const found = track.clips.find((candidate) => candidate.id === options.clipId);
    if (found !== undefined) {
      clip = found;
      break;
    }
  }
  if (clip === undefined) throw new XuemintError('CLIP_NOT_FOUND', `No clip ${options.clipId} in this project.`, { clipId: options.clipId });
  if (clip.assetId === null) throw new XuemintError('INVALID_ARGS', `Clip ${options.clipId} has no picture media.`, { clipId: options.clipId });
  const asset = project.assets.find((candidate) => candidate.id === clip.assetId);
  if (asset === undefined) throw new XuemintError('ASSET_NOT_FOUND', `Clip ${options.clipId} references a missing asset.`, { clipId: options.clipId });
  if (asset.kind !== 'video' && asset.kind !== 'image') {
    throw new XuemintError('INVALID_ARGS', `Clip ${options.clipId} is ${asset.kind}, not picture media.`, { clipId: options.clipId });
  }
  const ffmpeg = options.ffmpeg ?? (await resolveFfmpeg()).ffmpeg;
  const file = isAbsolute(asset.path) ? asset.path : join(projectDir, asset.path);
  const width = Math.max(32, Math.round(options.width ?? 320));
  const height = Math.max(32, Math.round((width * project.height) / project.width));
  const at = Math.max(0, Math.min(clip.duration, options.at ?? 0));
  const frame = await decodeRgbFrame(ffmpeg, file, { width, height, at: clip.in + at, isImage: asset.kind === 'image' });
  return { clipId: options.clipId, at, width, height, frame };
}

function bilinearRgb(frame: { width: number; height: number; data: Uint8Array }, outW: number, outH: number): Float32Array {
  const out = new Float32Array(outW * outH * 3);
  const { width, height, data } = frame;
  for (let y = 0; y < outH; y += 1) {
    const sy = ((y + 0.5) * height) / outH - 0.5;
    const y0 = Math.max(0, Math.min(height - 1, Math.floor(sy)));
    const y1 = Math.min(height - 1, y0 + 1);
    const fy = Math.max(0, Math.min(1, sy - y0));
    for (let x = 0; x < outW; x += 1) {
      const sx = ((x + 0.5) * width) / outW - 0.5;
      const x0 = Math.max(0, Math.min(width - 1, Math.floor(sx)));
      const x1 = Math.min(width - 1, x0 + 1);
      const fx = Math.max(0, Math.min(1, sx - x0));
      for (let c = 0; c < 3; c += 1) {
        const v00 = data[(y0 * width + x0) * 4 + c] ?? 0;
        const v10 = data[(y0 * width + x1) * 4 + c] ?? 0;
        const v01 = data[(y1 * width + x0) * 4 + c] ?? 0;
        const v11 = data[(y1 * width + x1) * 4 + c] ?? 0;
        out[(y * outW + x) * 3 + c] = v00 * (1 - fy) * (1 - fx) + v10 * (1 - fy) * fx + v01 * fy * (1 - fx) + v11 * fy * fx;
      }
    }
  }
  return out;
}

function resizeMask(mask: Float32Array, inW: number, inH: number, outW: number, outH: number): Float32Array {
  const out = new Float32Array(outW * outH);
  for (let y = 0; y < outH; y += 1) {
    const sy = ((y + 0.5) * inH) / outH - 0.5;
    const y0 = Math.max(0, Math.min(inH - 1, Math.floor(sy)));
    const y1 = Math.min(inH - 1, y0 + 1);
    const fy = Math.max(0, Math.min(1, sy - y0));
    for (let x = 0; x < outW; x += 1) {
      const sx = ((x + 0.5) * inW) / outW - 0.5;
      const x0 = Math.max(0, Math.min(inW - 1, Math.floor(sx)));
      const x1 = Math.min(inW - 1, x0 + 1);
      const fx = Math.max(0, Math.min(1, sx - x0));
      const v00 = mask[y0 * inW + x0]!;
      const v10 = mask[y0 * inW + x1]!;
      const v01 = mask[y1 * inW + x0]!;
      const v11 = mask[y1 * inW + x1]!;
      out[y * outW + x] = v00 * (1 - fy) * (1 - fx) + v10 * (1 - fy) * fx + v01 * fy * (1 - fx) + v11 * fy * fx;
    }
  }
  return out;
}

function inputSizeOf(model: LearnedModel, fallback: number, override?: number): { width: number; height: number } {
  const dims = model.inputDims;
  const h = typeof dims[2] === 'number' && dims[2]! > 0 ? dims[2]! : undefined;
  const w = typeof dims[3] === 'number' && dims[3]! > 0 ? dims[3]! : undefined;
  const size = override ?? h ?? w ?? fallback;
  return { width: w ?? size, height: h ?? size };
}

function runModel(model: LearnedModel, input: OnnxTensor): OnnxTensor[] {
  let outputs: Record<string, OnnxTensor>;
  try {
    outputs = runOnnx(model.model, { [model.inputName]: input });
  } catch (error) {
    throw new XuemintError('INVALID_ARGS', `The ONNX model failed to run: ${error instanceof Error ? error.message : String(error)}`, {});
  }
  return Object.values(outputs);
}

export type ModelMatteOptions = {
  inputSize?: number;
  mean?: [number, number, number];
  std?: [number, number, number];
  /** Mask threshold 0..1 (default 0.5). */
  threshold?: number;
};

export type ModelMatteResult = { mask: Uint8Array; coverage: number; width: number; height: number };

/**
 * Run a segmentation model on one RGBA frame: the frame is resized to the model input, normalised,
 * run through the ONNX graph, and the first spatial output map is resized back and thresholded
 * into a 0/1 mask at the frame's own size.
 */
export function modelMatte(frame: SubjectFrame, model: LearnedModel, options: ModelMatteOptions = {}): ModelMatteResult {
  const { width: inW, height: inH } = inputSizeOf(model, 320, options.inputSize);
  const mean = options.mean ?? [0.485, 0.456, 0.406];
  const std = options.std ?? [0.229, 0.224, 0.225];
  const rgb = bilinearRgb(frame, inW, inH);
  const input = new Float32Array(3 * inW * inH);
  for (let i = 0; i < inW * inH; i += 1) {
    for (let c = 0; c < 3; c += 1) input[c * inW * inH + i] = (rgb[i * 3 + c]! / 255 - mean[c]!) / std[c]!;
  }
  const outputs = runModel(model, tensor([1, 3, inH, inW], input));
  let map: OnnxTensor | null = null;
  for (const output of outputs) {
    if (output.dims.length >= 2 && output.dims[output.dims.length - 1]! >= 2 && output.dims[output.dims.length - 2]! >= 2) {
      map = output;
      break;
    }
  }
  if (map === null) throw new XuemintError('INVALID_ARGS', 'The model output has no spatial map to use as a matte.', { dims: outputs.map((o) => o.dims) });
  const mapH = map.dims[map.dims.length - 2]!;
  const mapW = map.dims[map.dims.length - 1]!;
  const plane = mapH * mapW;
  const values = new Float32Array(plane);
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < plane; i += 1) {
    const value = map.data[i] ?? 0;
    values[i] = value;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  if (min < -0.01 || max > 1.01) {
    for (let i = 0; i < plane; i += 1) values[i] = 1 / (1 + Math.exp(-values[i]!));
  }
  const resized = resizeMask(values, mapW, mapH, frame.width, frame.height);
  const threshold = options.threshold ?? 0.5;
  const mask = new Uint8Array(frame.width * frame.height);
  let area = 0;
  for (let i = 0; i < mask.length; i += 1) {
    if (resized[i]! >= threshold) {
      mask[i] = 1;
      area += 1;
    }
  }
  return { mask, coverage: area / mask.length, width: frame.width, height: frame.height };
}

export type FaceLandmark = { x: number; y: number; z?: number };

export type FaceLandmarkOptions = {
  inputSize?: number;
  mean?: [number, number, number];
  std?: [number, number, number];
  /** Square crop of the frame to feed the model, in frame fractions; defaults to the whole frame. */
  crop?: { x: number; y: number; width: number; height: number };
};

export type FaceLandmarksResult = { points: FaceLandmark[]; count: number; inputSize: number };

/**
 * Run a face-landmark model on one RGB frame (or a square face crop of it): the crop is resized
 * to the model input, normalised, run through the ONNX graph, and the landmark output (N x 2/3,
 * in input pixels or already normalised) is returned as fractions of the crop.
 */
export function faceLandmarks(frame: RgbFrame, model: LearnedModel, options: FaceLandmarkOptions = {}): FaceLandmarksResult {
  const { width: inW, height: inH } = inputSizeOf(model, 192, options.inputSize);
  const mean = options.mean ?? [0, 0, 0];
  const std = options.std ?? [1, 1, 1];
  const crop = options.crop ?? { x: 0, y: 0, width: 1, height: 1 };
  const cx = Math.max(0, Math.min(frame.width - 1, Math.round(crop.x * frame.width)));
  const cy = Math.max(0, Math.min(frame.height - 1, Math.round(crop.y * frame.height)));
  const cw = Math.max(1, Math.min(frame.width - cx, Math.round(crop.width * frame.width)));
  const ch = Math.max(1, Math.min(frame.height - cy, Math.round(crop.height * frame.height)));
  const rgba = new Uint8Array(cw * ch * 4);
  for (let y = 0; y < ch; y += 1) {
    for (let x = 0; x < cw; x += 1) {
      const src = ((cy + y) * frame.width + (cx + x)) * 3;
      const dst = (y * cw + x) * 4;
      rgba[dst] = frame.data[src] ?? 0;
      rgba[dst + 1] = frame.data[src + 1] ?? 0;
      rgba[dst + 2] = frame.data[src + 2] ?? 0;
      rgba[dst + 3] = 255;
    }
  }
  const rgb = bilinearRgb({ width: cw, height: ch, data: rgba }, inW, inH);
  const input = new Float32Array(3 * inW * inH);
  for (let i = 0; i < inW * inH; i += 1) {
    for (let c = 0; c < 3; c += 1) input[c * inW * inH + i] = (rgb[i * 3 + c]! / 255 - mean[c]!) / std[c]!;
  }
  const outputs = runModel(model, tensor([1, 3, inH, inW], input));
  let landmarkTensor: OnnxTensor | null = null;
  for (const output of outputs) {
    const last = output.dims[output.dims.length - 1] ?? 0;
    if ((last === 2 || last === 3) && output.dims.length >= 2 && output.data.length >= last * 2) {
      landmarkTensor = output;
      break;
    }
  }
  if (landmarkTensor === null) throw new XuemintError('INVALID_ARGS', 'The model output has no landmark tensor (N x 2 or N x 3).', { dims: outputs.map((o) => o.dims) });
  const stride = landmarkTensor.dims[landmarkTensor.dims.length - 1]!;
  const count = Math.floor(landmarkTensor.data.length / stride);
  let maxValue = 0;
  for (let i = 0; i < count * stride; i += 1) maxValue = Math.max(maxValue, Math.abs(landmarkTensor.data[i]!));
  const scale = maxValue > 1.5 ? 1 / Math.max(inW, inH) : 1;
  const points: FaceLandmark[] = [];
  for (let i = 0; i < count; i += 1) {
    const base = i * stride;
    const x = (landmarkTensor.data[base] ?? 0) * scale;
    const y = (landmarkTensor.data[base + 1] ?? 0) * scale;
    const point: FaceLandmark = { x: Math.round(x * 10000) / 10000, y: Math.round(y * 10000) / 10000 };
    if (stride === 3) point.z = Math.round((landmarkTensor.data[base + 2] ?? 0) * scale * 10000) / 10000;
    points.push(point);
  }
  return { points, count, inputSize: inW };
}

export type ClipLandmarksOptions = {
  clipId: string;
  model: { path: string; inputSize?: number; mean?: [number, number, number]; std?: [number, number, number]; crop?: { x: number; y: number; width: number; height: number } };
  /** Clip-local time in seconds (default 0). */
  at?: number;
  /** Decode width in pixels (default 320; height follows the project aspect). */
  width?: number;
  ffmpeg?: string;
};

export type ClipLandmarksResult = {
  clipId: string;
  at: number;
  width: number;
  height: number;
  points: FaceLandmark[];
  count: number;
  inputSize: number;
};

/** Decode one frame of a picture clip and run a face-landmark model on it. */
export async function faceLandmarksForClip(project: Project, projectDir: string, options: ClipLandmarksOptions): Promise<ClipLandmarksResult> {
  const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
  let clip: Project['tracks'][number]['clips'][number] | undefined;
  for (const track of tracks) {
    const found = track.clips.find((candidate) => candidate.id === options.clipId);
    if (found !== undefined) {
      clip = found;
      break;
    }
  }
  if (clip === undefined) throw new XuemintError('CLIP_NOT_FOUND', `No clip ${options.clipId} in this project.`, { clipId: options.clipId });
  if (clip.assetId === null) throw new XuemintError('INVALID_ARGS', `Clip ${options.clipId} has no picture media.`, { clipId: options.clipId });
  const asset = project.assets.find((candidate) => candidate.id === clip.assetId);
  if (asset === undefined) throw new XuemintError('ASSET_NOT_FOUND', `Clip ${options.clipId} references a missing asset.`, { clipId: options.clipId });
  if (asset.kind !== 'video' && asset.kind !== 'image') {
    throw new XuemintError('INVALID_ARGS', `Clip ${options.clipId} is ${asset.kind}, not picture media.`, { clipId: options.clipId });
  }
  const ffmpeg = options.ffmpeg ?? (await resolveFfmpeg()).ffmpeg;
  const file = isAbsolute(asset.path) ? asset.path : join(projectDir, asset.path);
  const width = Math.max(32, Math.round(options.width ?? 320));
  const height = Math.max(32, Math.round((width * project.height) / project.width));
  const at = Math.max(0, Math.min(clip.duration, options.at ?? 0));
  const frame = await decodeRgbFrame(ffmpeg, file, { width, height, at: clip.in + at, isImage: asset.kind === 'image' });
  const model = await loadOnnxModel(isAbsolute(options.model.path) ? options.model.path : join(projectDir, options.model.path));
  const result = faceLandmarks(frame, model, {
    ...(options.model.inputSize === undefined ? {} : { inputSize: options.model.inputSize }),
    ...(options.model.mean === undefined ? {} : { mean: options.model.mean }),
    ...(options.model.std === undefined ? {} : { std: options.model.std }),
    ...(options.model.crop === undefined ? {} : { crop: options.model.crop }),
  });
  return { clipId: options.clipId, at, width, height, ...result };
}
