import { XuemintError, type Project } from '@xuemint/schema';
import { decodeClipFrame, loadModelRef, type LearnedModel } from './learned.js';
import { runOnnx, tensor, type OnnxTensor } from './onnx.js';

/**
 * MediaPipe Face Landmarker (BM8, task 55 rank 8): BlazeFace short-range face detection plus the
 * 478-point Face Landmarker mesh, run through the pure-TypeScript ONNX engine. The pipeline is
 * ported from EffectCraft's `crates/segment/src/{mediapipe.rs,face.rs}` (MIT OR Apache-2.0):
 * 896 SSD anchors with weighted NMS, a square 1.5x eye-levelled ROI and the canonical MediaPipe
 * face-mesh topology. The ONNX weights come from yakhyo/mediapipe-face-mesh-onnx (Apache-2.0),
 * exported from Google's MediaPipe (Apache-2.0).
 */

export type PixelFrame = { width: number; height: number; data: Uint8Array };

export type FaceDetection = {
  /** Frame pixels: x0, y0, x1, y1. */
  bbox: [number, number, number, number];
  /** Six keypoints in frame pixels: right eye, left eye, nose tip, mouth centre, right ear, left ear. */
  keypoints: Array<{ x: number; y: number }>;
  score: number;
};

export type FaceRoi = {
  cx: number;
  cy: number;
  size: number;
  angle: number;
};

export type FaceLandmarkPoint = { x: number; y: number; z?: number };

export type FaceLandmarkRegions = {
  outline: FaceLandmarkPoint[];
  landmarks: Record<string, FaceLandmarkPoint>;
  leftIris: FaceLandmarkPoint[];
  rightIris: FaceLandmarkPoint[];
};

export type FaceLandmarkerFace = {
  points: FaceLandmarkPoint[];
  count: number;
  score: number;
  detection: FaceDetection | null;
  roi: FaceRoi;
  regions: FaceLandmarkRegions;
};

export type FaceLandmarkerResult = {
  width: number;
  height: number;
  faces: FaceLandmarkerFace[];
  count: number;
  inputSize: number;
};

export type FaceDetectorOptions = {
  threshold?: number;
  inputSize?: number;
  mean?: [number, number, number];
  std?: [number, number, number];
};

export type FaceMeshOptions = {
  inputSize?: number;
  mean?: [number, number, number];
  std?: [number, number, number];
};

export type FaceLandmarkerOptions = {
  /** Options for the BlazeFace detector (input size, threshold, normalisation). */
  detector?: FaceDetectorOptions;
  /** Options for the Face Landmarker mesh (input size, normalisation). */
  mesh?: FaceMeshOptions;
  /** Minimum detector score (default 0.5). */
  threshold?: number;
  /** Re-crop from the first mesh's eye line and run the mesh a second time (default true). */
  refine?: boolean;
  /** Minimum presence score for a face to be returned (default 0.5). */
  minScore?: number;
  /** ROI scale relative to the long side of the face box (default 1.5, MediaPipe's 25% margin). */
  roiScale?: number;
};

/** MediaPipe's canonical face-mesh outline (`FACEMESH_FACE_OVAL`, in order). */
export const FACE_MESH_OUTLINE: readonly number[] = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162,
  21, 54, 103, 67, 109,
];

/** Named points of the canonical face mesh (iris centres 468/473 exist on the 478-point model). */
export const FACE_MESH_LANDMARKS: ReadonlyArray<{ name: string; index: number }> = [
  { name: 'leftEyebrowInner', index: 107 },
  { name: 'leftEyebrowMiddle', index: 105 },
  { name: 'leftEyebrowOuter', index: 70 },
  { name: 'rightEyebrowInner', index: 336 },
  { name: 'rightEyebrowMiddle', index: 334 },
  { name: 'rightEyebrowOuter', index: 300 },
  { name: 'leftEyeInner', index: 133 },
  { name: 'leftEyeOuter', index: 33 },
  { name: 'leftEyeTop', index: 159 },
  { name: 'leftEyeBottom', index: 145 },
  { name: 'leftPupil', index: 468 },
  { name: 'rightEyeInner', index: 362 },
  { name: 'rightEyeOuter', index: 263 },
  { name: 'rightEyeTop', index: 386 },
  { name: 'rightEyeBottom', index: 374 },
  { name: 'rightPupil', index: 473 },
  { name: 'noseTip', index: 1 },
  { name: 'leftNostril', index: 79 },
  { name: 'rightNostril', index: 309 },
  { name: 'mouthLeft', index: 61 },
  { name: 'mouthRight', index: 291 },
  { name: 'mouthTop', index: 13 },
  { name: 'mouthBottom', index: 14 },
];

/** Mesh points whose line levels the crop: the outer eye corners. */
export const FACE_EYE_LINE: readonly [number, number] = [33, 263];

const DET_SIZE = 128;
const MESH_SIZE = 256;
const MESH_POINTS = 478;
const MIN_SCORE = 0.5;
const NMS_IOU = 0.3;
const ROI_SCALE = 1.5;

function channelsOf(frame: PixelFrame): number {
  const perPixel = frame.data.length / (frame.width * frame.height);
  return perPixel >= 4 ? 4 : 3;
}

function framePixel(frame: PixelFrame, x: number, y: number, out: [number, number, number]): void {
  const channels = channelsOf(frame);
  const i = (y * frame.width + x) * channels;
  out[0] = frame.data[i] ?? 0;
  out[1] = frame.data[i + 1] ?? 0;
  out[2] = frame.data[i + 2] ?? 0;
}

function bilinearSample(frame: PixelFrame, x: number, y: number, border: 'zero' | 'replicate', out: [number, number, number]): void {
  const w = frame.width;
  const h = frame.height;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const read = (px: number, py: number, target: [number, number, number]): void => {
    if (px < 0 || py < 0 || px >= w || py >= h) {
      if (border === 'zero') {
        target[0] = 0;
        target[1] = 0;
        target[2] = 0;
        return;
      }
      framePixel(frame, Math.max(0, Math.min(w - 1, px)), Math.max(0, Math.min(h - 1, py)), target);
      return;
    }
    framePixel(frame, px, py, target);
  };
  const a: [number, number, number] = [0, 0, 0];
  const b: [number, number, number] = [0, 0, 0];
  const c: [number, number, number] = [0, 0, 0];
  const d: [number, number, number] = [0, 0, 0];
  read(x0, y0, a);
  read(x0 + 1, y0, b);
  read(x0, y0 + 1, c);
  read(x0 + 1, y0 + 1, d);
  for (let k = 0; k < 3; k += 1) out[k] = (a[k]! * (1 - fx) + b[k]! * fx) * (1 - fy) + (c[k]! * (1 - fx) + d[k]! * fx) * fy;
}

/** Frame position of the normalised square position `(u, v)` (0..1) inside a rotated ROI. */
export function roiToFrame(roi: FaceRoi, u: number, v: number): { x: number; y: number } {
  const cos = Math.cos(roi.angle);
  const sin = Math.sin(roi.angle);
  const lx = (u - 0.5) * roi.size;
  const ly = (v - 0.5) * roi.size;
  return { x: roi.cx + cos * lx - sin * ly, y: roi.cy + sin * lx + cos * ly };
}

/** Sample a rotated square ROI into an NCHW float tensor, each channel mapped to `[lo, hi]`. */
function cropRoi(frame: PixelFrame, roi: FaceRoi, n: number, lo: number, hi: number, border: 'zero' | 'replicate'): Float32Array {
  const out = new Float32Array(3 * n * n);
  const sample: [number, number, number] = [0, 0, 0];
  for (let j = 0; j < n; j += 1) {
    for (let i = 0; i < n; i += 1) {
      const pos = roiToFrame(roi, i / n, j / n);
      bilinearSample(frame, pos.x, pos.y, border, sample);
      for (let k = 0; k < 3; k += 1) {
        const value = Math.max(0, Math.min(255, Math.round(sample[k]!))) / 255;
        out[k * n * n + j * n + i] = lo + value * (hi - lo);
      }
    }
  }
  return out;
}

function normalizeChannels(chw: Float32Array, n: number, mean: [number, number, number], std: [number, number, number]): Float32Array {
  const out = new Float32Array(chw.length);
  for (let k = 0; k < 3; k += 1) {
    const offset = k * n * n;
    for (let i = 0; i < n * n; i += 1) out[offset + i] = (chw[offset + i]! - mean[k]!) / std[k]!;
  }
  return out;
}

function modelInputSize(model: LearnedModel, fallback: number, override?: number): number {
  const dims = model.inputDims;
  const h = typeof dims[2] === 'number' && dims[2]! > 0 ? dims[2]! : undefined;
  const w = typeof dims[3] === 'number' && dims[3]! > 0 ? dims[3]! : undefined;
  return override ?? h ?? w ?? fallback;
}

function runOutputs(model: LearnedModel, input: OnnxTensor): Record<string, OnnxTensor> {
  try {
    return runOnnx(model.model, { [model.inputName]: input });
  } catch (error) {
    throw new XuemintError('INVALID_ARGS', `The ONNX model failed to run: ${error instanceof Error ? error.message : String(error)}`, {});
  }
}

let cachedAnchors: Array<[number, number]> | null = null;

/** SSD anchor centres for BlazeFace short-range at 128x128: stride 8 (16x16, two anchors) then stride 16 (8x8, six anchors). */
export function faceDetectorAnchors(): Array<[number, number]> {
  if (cachedAnchors !== null) return cachedAnchors;
  const out: Array<[number, number]> = [];
  for (const [stride, layers] of [
    [8, 1],
    [16, 3],
  ] as const) {
    const cells = Math.ceil(DET_SIZE / stride);
    for (let y = 0; y < cells; y += 1) {
      for (let x = 0; x < cells; x += 1) {
        for (let layer = 0; layer < 2 * layers; layer += 1) out.push([(x + 0.5) / cells, (y + 0.5) / cells]);
      }
    }
  }
  cachedAnchors = out;
  return out;
}

function boxIou(a: readonly number[], b: readonly number[]): number {
  const iw = Math.max(0, Math.min(a[2]!, b[2]!) - Math.max(a[0]!, b[0]!));
  const ih = Math.max(0, Math.min(a[3]!, b[3]!) - Math.max(a[1]!, b[1]!));
  const inter = iw * ih;
  const union = (a[2]! - a[0]!) * (a[3]! - a[1]!) + (b[2]! - b[0]!) * (b[3]! - b[1]!) - inter;
  return union > 0 && Number.isFinite(union) ? inter / union : 0;
}

/** Weighted non-maximum suppression: overlapping detections average (box and keypoints) by score. */
export function weightedNms(detections: FaceDetection[], iouThreshold = NMS_IOU): FaceDetection[] {
  const remaining = [...detections].sort((a, b) => b.score - a.score);
  const out: FaceDetection[] = [];
  while (remaining.length > 0) {
    const top = remaining.shift()!;
    const cluster = [top];
    const rest: FaceDetection[] = [];
    for (const candidate of remaining) {
      if (boxIou(candidate.bbox, top.bbox) > iouThreshold) cluster.push(candidate);
      else rest.push(candidate);
    }
    remaining.length = 0;
    remaining.push(...rest);
    const total = cluster.reduce((sum, detection) => sum + detection.score, 0);
    if (!(total > 0)) {
      out.push(top);
      continue;
    }
    const bbox: [number, number, number, number] = [0, 0, 0, 0];
    const keypoints = top.keypoints.map(() => ({ x: 0, y: 0 }));
    for (const detection of cluster) {
      const weight = detection.score / total;
      for (let i = 0; i < 4; i += 1) bbox[i] = bbox[i]! + detection.bbox[i]! * weight;
      for (let i = 0; i < keypoints.length; i += 1) {
        keypoints[i]!.x += (detection.keypoints[i]?.x ?? 0) * weight;
        keypoints[i]!.y += (detection.keypoints[i]?.y ?? 0) * weight;
      }
    }
    out.push({ bbox, keypoints, score: top.score });
  }
  return out;
}

function sigmoid(value: number): number {
  return 1 / (1 + Math.exp(-Math.max(-100, Math.min(100, value))));
}

/** Detect faces with a BlazeFace short-range ONNX model; returns boxes and keypoints in frame pixels. */
export function detectFaces(frame: PixelFrame, model: LearnedModel, options: FaceDetectorOptions = {}): FaceDetection[] {
  const size = modelInputSize(model, DET_SIZE, options.inputSize);
  const mean = options.mean ?? [0.5, 0.5, 0.5];
  const std = options.std ?? [0.5, 0.5, 0.5];
  const threshold = options.threshold ?? MIN_SCORE;
  const roi: FaceRoi = { cx: frame.width / 2, cy: frame.height / 2, size: Math.max(frame.width, frame.height), angle: 0 };
  const input = normalizeChannels(cropRoi(frame, roi, size, 0, 1, 'zero'), size, mean, std);
  const outputs = runOutputs(model, tensor([1, 3, size, size], input));
  const anchors = faceDetectorAnchors();
  const regressors = outputs.regressors ?? Object.values(outputs).find((value) => value.dims[value.dims.length - 1] === 16);
  const scores = outputs.scores ?? Object.values(outputs).find((value) => value !== regressors && value.data.length >= anchors.length);
  if (regressors === undefined || scores === undefined) {
    throw new XuemintError('INVALID_ARGS', 'The face detector output has no regressors/scores tensors.', {
      outputs: Object.keys(outputs),
      dims: Object.values(outputs).map((value) => value.dims),
    });
  }
  const s = size;
  const toFrame = (u: number, v: number): { x: number; y: number } => roiToFrame(roi, u, v);
  const detections: FaceDetection[] = [];
  for (let i = 0; i < anchors.length; i += 1) {
    const logit = scores.data[i] ?? -Infinity;
    const score = sigmoid(logit);
    if (score < threshold) continue;
    const base = i * 16;
    if (base + 16 > regressors.data.length) break;
    const anchor = anchors[i]!;
    const cx = regressors.data[base]! / s + anchor[0];
    const cy = regressors.data[base + 1]! / s + anchor[1];
    const bw = regressors.data[base + 2]! / s;
    const bh = regressors.data[base + 3]! / s;
    const corners = [toFrame(cx - bw / 2, cy - bh / 2), toFrame(cx + bw / 2, cy - bh / 2), toFrame(cx - bw / 2, cy + bh / 2), toFrame(cx + bw / 2, cy + bh / 2)];
    const xs = corners.map((point) => point.x);
    const ys = corners.map((point) => point.y);
    const keypoints: Array<{ x: number; y: number }> = [];
    for (let k = 0; k < 6; k += 1) {
      const u = regressors.data[base + 4 + 2 * k]! / s + anchor[0];
      const v = regressors.data[base + 5 + 2 * k]! / s + anchor[1];
      keypoints.push(toFrame(u, v));
    }
    detections.push({
      bbox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
      keypoints,
      score,
    });
  }
  return weightedNms(detections);
}

/** The square 1.5x eye-levelled crop a face mesh runs in. */
export function faceRoiFromDetection(detection: FaceDetection, roiScale = ROI_SCALE): FaceRoi {
  const [x0, y0, x1, y1] = detection.bbox;
  const eyeA = detection.keypoints[0];
  const eyeB = detection.keypoints[1];
  const angle = eyeA !== undefined && eyeB !== undefined ? Math.atan2(eyeB.y - eyeA.y, eyeB.x - eyeA.x) : 0;
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, size: Math.max(x1 - x0, y1 - y0) * roiScale, angle };
}

/** The crop that frames a face from its own mesh points, levelled on the outer eye corners. */
export function faceRoiFromPoints(points: readonly FaceLandmarkPoint[], eyeLine: readonly [number, number] = FACE_EYE_LINE, roiScale = ROI_SCALE): FaceRoi | null {
  if (points.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  const a = points[eyeLine[0]];
  const b = points[eyeLine[1]];
  const angle = a !== undefined && b !== undefined ? Math.atan2(b.y - a.y, b.x - a.x) : 0;
  return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, size: Math.max(maxX - minX, maxY - minY) * roiScale, angle };
}

export type FaceMeshResult = { points: FaceLandmarkPoint[]; count: number; score: number; inputSize: number };

/** Run a Face Mesh / Face Landmarker ONNX model in a rotated ROI; points are in frame pixels. */
export function faceMeshInRoi(frame: PixelFrame, model: LearnedModel, roi: FaceRoi, options: FaceMeshOptions = {}): FaceMeshResult {
  const n = modelInputSize(model, MESH_SIZE, options.inputSize);
  const mean = options.mean ?? [0, 0, 0];
  const std = options.std ?? [1, 1, 1];
  const input = normalizeChannels(cropRoi(frame, roi, n, 0, 1, 'replicate'), n, mean, std);
  const outputs = runOutputs(model, tensor([1, 3, n, n], input));
  const values = Object.values(outputs);
  const landmarkTensor =
    outputs.landmarks ??
    values.find((value) => value.dims.length >= 2 && (value.dims[value.dims.length - 1] === 3 || value.dims[value.dims.length - 1] === 2) && value.data.length >= n * 2);
  if (landmarkTensor === undefined) {
    throw new XuemintError('INVALID_ARGS', 'The face mesh output has no landmark tensor.', { dims: values.map((value) => value.dims) });
  }
  const stride = landmarkTensor.dims[landmarkTensor.dims.length - 1] ?? 3;
  const count = Math.min(MESH_POINTS, Math.floor(landmarkTensor.data.length / stride));
  const points: FaceLandmarkPoint[] = [];
  for (let i = 0; i < count; i += 1) {
    const base = i * stride;
    const u = (landmarkTensor.data[base] ?? 0) / n;
    const v = (landmarkTensor.data[base + 1] ?? 0) / n;
    const pos = roiToFrame(roi, u, v);
    const point: FaceLandmarkPoint = { x: Math.round(pos.x * 10000) / 10000, y: Math.round(pos.y * 10000) / 10000 };
    if (stride >= 3) point.z = Math.round((landmarkTensor.data[base + 2] ?? 0) * (roi.size / n) * 10000) / 10000;
    points.push(point);
  }
  const scoreTensor = outputs.score ?? values.find((value) => value !== landmarkTensor);
  const rawScore = scoreTensor?.data[0];
  const score = rawScore === undefined ? 1 : sigmoid(rawScore);
  return { points, count, score, inputSize: n };
}

/** Named regions of a MediaPipe face mesh (outline, named landmarks, irises). */
export function faceLandmarkRegions(points: readonly FaceLandmarkPoint[]): FaceLandmarkRegions {
  const outline = FACE_MESH_OUTLINE.filter((index) => index < points.length).map((index) => ({ ...points[index]! }));
  const landmarks: Record<string, FaceLandmarkPoint> = {};
  for (const entry of FACE_MESH_LANDMARKS) {
    const point = points[entry.index];
    if (point !== undefined) landmarks[entry.name] = { ...point };
  }
  const leftIris = points.length > 472 ? points.slice(468, 473).map((point) => ({ ...point })) : [];
  const rightIris = points.length > 477 ? points.slice(473, 478).map((point) => ({ ...point })) : [];
  return { outline, landmarks, leftIris, rightIris };
}

/**
 * Full MediaPipe Face Landmarker pipeline: BlazeFace detection, one mesh pass per face in the
 * eye-levelled 1.5x ROI, an optional second pass refined from the first mesh's eye line, and
 * the named mesh regions. Returns faces in frame pixels, best first.
 */
export function faceLandmarker(frame: PixelFrame, detector: LearnedModel, mesh: LearnedModel, options: FaceLandmarkerOptions = {}): FaceLandmarkerResult {
  const minScore = options.minScore ?? MIN_SCORE;
  const roiScale = options.roiScale ?? ROI_SCALE;
  const refine = options.refine ?? true;
  const detections = detectFaces(frame, detector, {
    ...options.detector,
    threshold: options.threshold ?? options.detector?.threshold ?? minScore,
  });
  const meshOptions: FaceMeshOptions = { ...options.mesh };
  const faces: FaceLandmarkerFace[] = [];
  for (const detection of detections) {
    let roi = faceRoiFromDetection(detection, roiScale);
    if (!(roi.size > 4) || !Number.isFinite(roi.size)) continue;
    let first = faceMeshInRoi(frame, mesh, roi, meshOptions);
    if (first.score < minScore) continue;
    let chosen = first;
    let chosenRoi = roi;
    if (refine) {
      const refinedRoi = faceRoiFromPoints(first.points, FACE_EYE_LINE, roiScale);
      if (refinedRoi !== null && refinedRoi.size > 4 && Number.isFinite(refinedRoi.size)) {
        const second = faceMeshInRoi(frame, mesh, refinedRoi, meshOptions);
        if (second.score >= minScore) {
          chosen = second;
          chosenRoi = refinedRoi;
        }
      }
    }
    roi = chosenRoi;
    faces.push({
      points: chosen.points,
      count: chosen.count,
      score: chosen.score,
      detection,
      roi,
      regions: faceLandmarkRegions(chosen.points),
    });
  }
  faces.sort((a, b) => b.score - a.score);
  return { width: frame.width, height: frame.height, faces, count: faces.length, inputSize: modelInputSize(mesh, MESH_SIZE, options.mesh?.inputSize) };
}


export type FaceLandmarkerClipOptions = {
  clipId: string;
  /** Clip-local time in seconds (default 0). */
  at?: number;
  /** Decode width in pixels (default 320; height follows the project aspect). */
  width?: number;
  /** Mesh preset id or project-relative ONNX path (default `face-landmarker`). */
  mesh?: string;
  /** Detector preset id or project-relative ONNX path (default `face-detector`). */
  detector?: string;
  refine?: boolean;
  minScore?: number;
  threshold?: number;
  roiScale?: number;
  ffmpeg?: string;
  fetch?: typeof fetch;
};

export type FaceLandmarkerClipResult = FaceLandmarkerResult & { clipId: string; at: number };

/** Decode one frame of a picture clip and run the full MediaPipe Face Landmarker pipeline on it. */
export async function faceLandmarkerForClip(project: Project, projectDir: string, options: FaceLandmarkerClipOptions): Promise<FaceLandmarkerClipResult> {
  const decoded = await decodeClipFrame(project, projectDir, {
    clipId: options.clipId,
    ...(options.at === undefined ? {} : { at: options.at }),
    ...(options.width === undefined ? {} : { width: options.width }),
    ...(options.ffmpeg === undefined ? {} : { ffmpeg: options.ffmpeg }),
  });
  const fetchOptions = options.fetch === undefined ? {} : { fetch: options.fetch };
  const mesh = await loadModelRef(projectDir, options.mesh ?? 'face-landmarker', fetchOptions);
  const detector = await loadModelRef(projectDir, options.detector ?? 'face-detector', fetchOptions);
  const result = faceLandmarker(decoded.frame, detector, mesh, {
    ...(options.refine === undefined ? {} : { refine: options.refine }),
    ...(options.minScore === undefined ? {} : { minScore: options.minScore }),
    ...(options.threshold === undefined ? {} : { threshold: options.threshold }),
    ...(options.roiScale === undefined ? {} : { roiScale: options.roiScale }),
  });
  return { clipId: decoded.clipId, at: decoded.at, ...result };
}
