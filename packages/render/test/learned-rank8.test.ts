import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject } from '@xuemint/schema';
import {
  FACE_MESH_LANDMARKS,
  FACE_MESH_OUTLINE,
  MODEL_PRESETS,
  affineFromPoints,
  angleAndLength,
  buildGrayPyramid,
  detectFaces,
  faceDetectorAnchors,
  faceLandmarkRegions,
  faceLandmarker,
  faceRoiFromDetection,
  homographyApply,
  homographyFromPoints,
  isolateSubject,
  leastSquares,
  lkTrackPoint,
  modelFromBytes,
  parseOnnx,
  ransac,
  roiToFrame,
  runOnnx,
  samDecode,
  samEncode,
  samResizeSize,
  samSegment,
  similarityFromPoints,
  solveLinear,
  tensor,
  trackPointNcc,
  trackPointsLk,
  unwrapDegrees,
  weightedNms,
  type FaceDetection,
  type GrayPyramid,
  type RgbFrame,
} from '../src/index.js';
import { encodePng } from '../src/sticker-art.js';
import {
  batchedMatMulModel,
  convTransposeModel,
  faceDetectorModel,
  faceMeshModel,
  samDecoderModel,
  samEncoderModel,
  whereModel,
} from './rank8-fixtures.js';

function frameOf(width: number, height: number, channels: 3 | 4, fill: (x: number, y: number) => number): Uint8Array {
  const data = new Uint8Array(width * height * channels);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const value = fill(x, y);
      const i = (y * width + x) * channels;
      data[i] = value;
      data[i + 1] = value;
      data[i + 2] = value;
      if (channels === 4) data[i + 3] = 255;
    }
  }
  return data;
}

describe('rank 8 ONNX operators', () => {
  it('runs ConvTranspose with stride 2', () => {
    const model = parseOnnx(convTransposeModel());
    const out = runOnnx(model, { x: tensor([1, 1, 2, 2], [1, 2, 3, 4]) });
    expect(out.y!.dims).toEqual([1, 1, 4, 4]);
    expect([...out.y!.data]).toEqual([1, 1, 2, 2, 1, 1, 2, 2, 3, 3, 4, 4, 3, 3, 4, 4]);
  });

  it('runs MatMul with a real batch dimension and broadcast batch', () => {
    const model = parseOnnx(batchedMatMulModel());
    const out = runOnnx(model, { a: tensor([2, 2, 2], [1, 2, 3, 4, 5, 6, 7, 8]) });
    expect(out.y!.dims).toEqual([2, 2, 2]);
    expect([...out.y!.data]).toEqual([2, 6, 6, 12, 10, 18, 14, 24]);
  });

  it('runs Where selecting true/false branches per element', () => {
    const model = parseOnnx(whereModel());
    const out = runOnnx(model, {});
    expect([...out.y!.data]).toEqual([1, 20]);
  });
});

describe('rank 8 face landmarker', () => {
  it('generates the 896 BlazeFace anchors in stride order', () => {
    const anchors = faceDetectorAnchors();
    expect(anchors).toHaveLength(896);
    expect(anchors[0]).toEqual([0.5 / 16, 0.5 / 16]);
    expect(anchors[1]).toEqual(anchors[0]);
    expect(anchors[2]).toEqual([1.5 / 16, 0.5 / 16]);
    expect(anchors[512]).toEqual([0.5 / 8, 0.5 / 8]);
    expect(anchors[517]).toEqual(anchors[512]);
    expect(anchors[518]).toEqual([1.5 / 8, 0.5 / 8]);
  });

  it('averages overlapping detections in weighted NMS and terminates on degenerate boxes', () => {
    const det = (x: number, score: number): FaceDetection => ({
      bbox: [x, 0, x + 10, 10],
      keypoints: [{ x, y: 0 }, { x, y: 0 }, { x, y: 0 }, { x, y: 0 }, { x, y: 0 }, { x, y: 0 }],
      score,
    });
    const out = weightedNms([det(0, 0.9), det(1, 0.9), det(50, 0.6)]);
    expect(out).toHaveLength(2);
    expect(out[0]!.bbox[0]).toBeCloseTo(0.5, 5);
    expect(out[0]!.score).toBe(0.9);
    expect(out[1]!.bbox[0]).toBe(50);
    const nan = det(0, 0.7);
    nan.bbox = [Number.NaN, Number.NaN, Number.NaN, Number.NaN];
    expect(weightedNms([nan, nan, nan])).toHaveLength(3);
    const zero = det(0, 0);
    zero.bbox = [0, 0, 0, 0];
    expect(weightedNms([zero, zero])).toHaveLength(2);
  });

  it('derives the eye-levelled 1.5x ROI and maps crop positions back to frame pixels', () => {
    const detection: FaceDetection = {
      bbox: [10, 20, 50, 60],
      keypoints: [
        { x: 20, y: 30 },
        { x: 40, y: 40 },
        { x: 30, y: 45 },
        { x: 30, y: 52 },
        { x: 12, y: 40 },
        { x: 48, y: 40 },
      ],
      score: 0.9,
    };
    const roi = faceRoiFromDetection(detection);
    expect(roi.cx).toBe(30);
    expect(roi.cy).toBe(40);
    expect(roi.size).toBe(60);
    expect(roi.angle).toBeCloseTo(Math.atan2(10, 20), 6);
    expect(roiToFrame(roi, 0.5, 0.5)).toEqual({ x: 30, y: 40 });
    const a = roiToFrame(roi, 0.25, 0.5);
    expect(a.x).toBeCloseTo(30 + Math.cos(roi.angle) * -15, 6);
    expect(a.y).toBeCloseTo(40 + Math.sin(roi.angle) * -15, 6);
  });

  it('extracts named landmarks, outline and irises from a 478-point mesh', () => {
    const points = Array.from({ length: 478 }, (_, i) => ({ x: i, y: i * 2, z: 0 }));
    const regions = faceLandmarkRegions(points);
    expect(regions.outline).toHaveLength(36);
    expect(regions.outline[0]).toEqual({ x: 10, y: 20, z: 0 });
    expect(regions.landmarks.noseTip).toEqual({ x: 1, y: 2, z: 0 });
    expect(regions.landmarks.leftPupil).toEqual({ x: 468, y: 936, z: 0 });
    expect(regions.leftIris).toHaveLength(5);
    expect(regions.rightIris).toHaveLength(5);
    expect(regions.leftIris[0]).toEqual({ x: 468, y: 936, z: 0 });
    expect(regions.rightIris[4]).toEqual({ x: 477, y: 954, z: 0 });
    expect(FACE_MESH_OUTLINE).toHaveLength(36);
    expect(FACE_MESH_LANDMARKS).toHaveLength(23);
  });

  it('detects a synthetic face and runs the 478-point mesh in frame pixels', () => {
    const frame: RgbFrame = { width: 128, height: 128, data: frameOf(128, 128, 3, () => 128) };
    const detector = modelFromBytes(faceDetectorModel());
    const detections = detectFaces(frame, detector);
    expect(detections).toHaveLength(1);
    const detection = detections[0]!;
    expect(detection.score).toBeGreaterThan(0.99);
    expect(detection.bbox[0]).toBeCloseTo(38.4, 2);
    expect(detection.bbox[1]).toBeCloseTo(32, 2);
    expect(detection.bbox[2]).toBeCloseTo(89.6, 2);
    expect(detection.bbox[3]).toBeCloseTo(96, 2);
    expect(detection.keypoints[0]!.x).toBeCloseTo(53.76, 2);
    expect(detection.keypoints[1]!.x).toBeCloseTo(74.24, 2);
    const mesh = modelFromBytes(faceMeshModel());
    const result = faceLandmarker(frame, detector, mesh, { refine: false });
    expect(result.count).toBe(1);
    expect(result.width).toBe(128);
    expect(result.inputSize).toBe(256);
    const face = result.faces[0]!;
    expect(face.count).toBe(478);
    expect(face.score).toBeGreaterThan(0.99);
    expect(face.regions.outline).toHaveLength(36);
    expect(face.regions.landmarks.noseTip!.x).toBeCloseTo(64, 2);
    expect(face.regions.landmarks.noseTip!.y).toBeCloseTo(68.5, 2);
    expect(face.regions.landmarks.leftEyeOuter!.x).toBeCloseTo(52, 2);
    expect(face.regions.landmarks.leftEyeOuter!.y).toBeCloseTo(57.25, 2);
    expect(face.regions.landmarks.rightEyeOuter!.x).toBeCloseTo(76, 2);
    expect(face.regions.landmarks.leftPupil!.x).toBeCloseTo(55, 2);
    expect(face.regions.landmarks.rightPupil!.x).toBeCloseTo(73, 2);
    const refined = faceLandmarker(frame, detector, mesh, { refine: true });
    expect(refined.count).toBe(1);
    expect(refined.faces[0]!.count).toBe(478);
    expect(refined.faces[0]!.score).toBeGreaterThan(0.99);
  });
});

describe('rank 8 MobileSAM promptable segmentation', () => {
  it('resizes frames to a 1024 long side and encodes embeddings', () => {
    expect(samResizeSize(160, 90)).toEqual({ width: 1024, height: 576 });
    expect(samResizeSize(90, 160)).toEqual({ width: 576, height: 1024 });
    const encoder = modelFromBytes(samEncoderModel());
    const frame = { width: 160, height: 90, data: frameOf(160, 90, 4, () => 128) };
    const embedding = samEncode(frame, encoder);
    expect(embedding.embeddings.dims).toEqual([1, 256, 64, 64]);
    expect(embedding.resizedWidth).toBe(1024);
    expect(embedding.resizedHeight).toBe(576);
    expect(embedding.width).toBe(160);
    expect(embedding.height).toBe(90);
  });

  it('decodes point and box prompts into a thresholded frame-sized mask', () => {
    const encoder = modelFromBytes(samEncoderModel());
    const decoder = modelFromBytes(samDecoderModel(160, 90));
    const frame = { width: 160, height: 90, data: frameOf(160, 90, 4, () => 64) };
    const embedding = samEncode(frame, encoder);
    const result = samDecode(embedding, decoder, { points: [{ x: 80, y: 45 }] });
    expect(result.width).toBe(160);
    expect(result.height).toBe(90);
    expect(result.mask).toHaveLength(160 * 90);
    expect(result.coverage).toBeCloseTo(0.25, 3);
    expect(result.mask[45 * 160 + 80]).toBe(1);
    expect(result.mask[0]).toBe(0);
    expect(result.score).toBeCloseTo(0.9, 5);
    expect(result.lowRes).toHaveLength(256 * 256);
    const boxed = samDecode(embedding, decoder, { box: [10, 10, 100, 80], threshold: -5 });
    expect(boxed.coverage).toBe(1);
    const strict = samDecode(embedding, decoder, { box: [10, 10, 100, 80], threshold: 5 });
    expect(strict.coverage).toBe(0);
    const prior = new Float32Array(256 * 256);
    expect(samDecode(embedding, decoder, { points: [{ x: 80, y: 45 }], mask: prior }).coverage).toBeCloseTo(0.25, 3);
    expect(() => samDecode(embedding, decoder, {})).toThrow(/needs a prompt/);
    expect(() => samDecode(embedding, decoder, { points: [{ x: 1, y: 1 }], mask: new Float32Array(4) })).toThrow(/256 x 256/);
    const models = { encoder, decoder };
    const segment = samSegment(frame, models, { points: [{ x: 80, y: 45, foreground: false }] }, { embedding });
    expect(segment.embedding).toBe(embedding);
    expect(segment.coverage).toBeCloseTo(0.25, 3);
  });

  it('lists the MobileSAM, Face Landmarker and BlazeFace presets with SHA-256 hashes', () => {
    const byId = new Map(MODEL_PRESETS.map((preset) => [preset.id, preset]));
    for (const id of ['face-mesh', 'face-landmarker', 'face-detector', 'mobile-sam-encoder', 'mobile-sam-decoder', 'u2netp']) {
      const preset = byId.get(id);
      expect(preset, id).toBeDefined();
      expect(preset!.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(preset!.license).toContain('Apache-2.0');
    }
    expect(byId.get('face-mesh')!.mean).toEqual([0, 0, 0]);
    expect(byId.get('face-mesh')!.std).toEqual([1, 1, 1]);
    expect(byId.get('face-landmarker')!.inputSize).toBe(256);
    expect(byId.get('face-detector')!.inputSize).toBe(128);
    expect(byId.get('mobile-sam-encoder')!.sha256).toBe('580f5fb648ea1062c0aabc26217aed56921985f03f0cbbd852bba81d760cc749');
    expect(byId.get('mobile-sam-decoder')!.sha256).toBe('93915fc7c993ab9d59ab8c9ccd3bce37f7509c81ab4150a74abd4d2abbd8570d');
    expect(byId.get('mobile-sam-encoder')!.license).toContain('MIT');
  });
});

describe('rank 8 subject isolation with MobileSAM', () => {
  let dir = '';
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'xuemint-sam-'));
  });
  afterAll(async () => {
    if (dir !== '') await rm(dir, { recursive: true, force: true });
  });

  it('seeds the subject mask from a MobileSAM prompt and traces the outline', async () => {
    const projectDir = join(dir, 'film');
    await mkdir(join(projectDir, 'assets'), { recursive: true });
    await mkdir(join(projectDir, '.xuemint', 'models'), { recursive: true });
    const width = 64;
    const height = 36;
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const inside = x >= 20 && x < 44 && y >= 8 && y < 28;
        const i = (y * width + x) * 4;
        rgba[i] = inside ? 255 : 0;
        rgba[i + 1] = 0;
        rgba[i + 2] = inside ? 0 : 255;
        rgba[i + 3] = 255;
      }
    }
    await writeFile(join(projectDir, 'assets', 'card.png'), encodePng(width, height, Buffer.from(rgba)));
    await writeFile(join(projectDir, '.xuemint', 'models', 'sam-enc.onnx'), samEncoderModel());
    await writeFile(join(projectDir, '.xuemint', 'models', 'sam-dec.onnx'), samDecoderModel(160, 90));
    const project = parseProject({
      schemaVersion: 4,
      revision: 0,
      updatedAt: new Date(0).toISOString(),
      id: 'prj_sam',
      name: 'SAM',
      width,
      height,
      fps: 10,
      background: '#000000',
      assets: [{ id: 'ast_card', kind: 'image', path: 'assets/card.png', duration: 2, width, height }],
      tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_card', assetId: 'ast_card', start: 0, duration: 1, in: 0 }] }],
    });
    const solved = await isolateSubject(project, projectDir, {
      clipId: 'clp_card',
      sam: {
        encoder: '.xuemint/models/sam-enc.onnx',
        decoder: '.xuemint/models/sam-dec.onnx',
        box: [0.25, 0.25, 0.75, 0.75],
      },
      points: 12,
    });
    expect(solved.subject.sampleCount).toBe(1);
    expect(solved.coverage).toBeGreaterThan(0.2);
    expect(solved.coverage).toBeLessThan(0.3);
    expect(solved.samples[0]!.points).toHaveLength(12);
    const seeded = await isolateSubject(project, projectDir, {
      clipId: 'clp_card',
      seed: { x: 0.5, y: 0.5 },
      sam: { encoder: '.xuemint/models/sam-enc.onnx', decoder: '.xuemint/models/sam-dec.onnx' },
      points: 8,
    });
    expect(seeded.subject.sampleCount).toBe(1);
    expect(seeded.samples[0]!.points).toHaveLength(8);
    await expect(
      isolateSubject(project, projectDir, {
        clipId: 'clp_card',
        sam: { encoder: '.xuemint/models/sam-enc.onnx', decoder: '.xuemint/models/sam-dec.onnx' },
      }),
    ).rejects.toThrow(/needs a prompt/);
    await expect(
      isolateSubject(project, projectDir, {
        clipId: 'clp_card',
        seed: { x: 0.5, y: 0.5 },
        model: { path: '.xuemint/models/sam-enc.onnx' },
        sam: { encoder: '.xuemint/models/sam-enc.onnx', decoder: '.xuemint/models/sam-dec.onnx' },
      }),
    ).rejects.toThrow(/not both/);
  });
});

function grayFrame(width: number, height: number, shiftX: number, shiftY: number): { width: number; height: number; data: Uint8Array } {
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const u = x - shiftX;
      const v = y - shiftY;
      const value = 128 + 45 * Math.sin(u * 0.35 + 0.4) + 35 * Math.sin(v * 0.45 + 1.2) + 25 * Math.sin((u + v) * 0.22 + 2.1);
      data[y * width + x] = Math.max(0, Math.min(255, Math.round(value)));
    }
  }
  return { width, height, data };
}

describe('rank 8 motion solves and NCC/Lucas-Kanade tracking', () => {
  it('solves linear systems and recovers similarity, affine and homography maps', () => {
    expect(solveLinear([[2, 1], [1, 3]], [5, 10])).toEqual([1, 3]);
    expect(solveLinear([[0, 0], [0, 0]], [1, 1])).toBeNull();
    const h: [[number, number, number], [number, number, number], [number, number, number]] = [
      [0.9, 0.12, 30],
      [-0.08, 1.1, -12],
      [0.0004, -0.0002, 1],
    ];
    const src: Array<[number, number]> = [
      [100, 100],
      [700, 120],
      [680, 500],
      [90, 520],
    ];
    const dst = src.map((p) => homographyApply(h, p));
    const got = homographyFromPoints(src, dst)!;
    for (let i = 0; i < 3; i += 1) {
      for (let j = 0; j < 3; j += 1) expect(got[i]![j]!).toBeCloseTo(h[i]![j]!, 5);
    }
    expect(homographyApply(got, [400, 300])[0]).toBeCloseTo(homographyApply(h, [400, 300])[0], 5);
    expect(homographyFromPoints([[0, 0], [1, 1], [2, 2], [3, 3]], dst)).toBeNull();
    const a = affineFromPoints([[0, 0], [10, 0], [0, 10]], [[5, 5], [15, 7], [3, 15]])!;
    const mapped = homographyApply(a, [10, 10]);
    expect(mapped[0]).toBeCloseTo(13, 6);
    expect(mapped[1]).toBeCloseTo(17, 6);
    const s = similarityFromPoints([[0, 0], [10, 0]], [[1, 1], [1, 21]])!;
    const rotated = homographyApply(s, [0, 10]);
    expect(rotated[0]).toBeCloseTo(-19, 6);
    expect(rotated[1]).toBeCloseTo(1, 6);
    const { angle, length } = angleAndLength([1, 1], [1, 21]);
    expect(angle).toBeCloseTo(90, 6);
    expect(length).toBeCloseTo(20, 6);
    expect(unwrapDegrees(350, -5)).toBeCloseTo(355, 6);
  });

  it('fits translation, similarity, affine and homography models with least squares and RANSAC', () => {
    const src: Array<[number, number]> = Array.from({ length: 24 }, (_, i) => [(i % 6) * 20 + 10, Math.floor(i / 6) * 15 + 8]);
    const rad = (10 * Math.PI) / 180;
    const scale = 1.1;
    const dst: Array<[number, number]> = src.map(([x, y]) => [scale * (x * Math.cos(rad) - y * Math.sin(rad)) + 12, scale * (x * Math.sin(rad) + y * Math.cos(rad)) - 7]);
    for (const model of ['translation', 'translation-scale', 'similarity', 'affine', 'homography'] as const) {
      const h = leastSquares(model, src, dst);
      expect(h, model).not.toBeNull();
      const p = homographyApply(h!, src[0]!);
      if (model === 'translation') {
        const meanDx = dst.reduce((sum, point, i) => sum + (point[0] - src[i]![0]), 0) / dst.length;
        const meanDy = dst.reduce((sum, point, i) => sum + (point[1] - src[i]![1]), 0) / dst.length;
        expect(p[0]).toBeCloseTo(src[0]![0] + meanDx, 6);
        expect(p[1]).toBeCloseTo(src[0]![1] + meanDy, 6);
      } else if (model !== 'translation-scale') {
        expect(p[0]).toBeCloseTo(dst[0]![0], 4);
        expect(p[1]).toBeCloseTo(dst[0]![1], 4);
      }
    }
    const noisy = dst.map(([x, y], i) => [x + (i % 3) * 0.05, y - (i % 2) * 0.04] as [number, number]);
    const withOutliers = noisy.map(([x, y], i) => (i % 7 === 0 ? ([x + 40, y - 35] as [number, number]) : ([x, y] as [number, number])));
    const fit = ransac('similarity', src, withOutliers, { threshold: 1.5, iterations: 200, seed: 7 })!;
    expect(fit).not.toBeNull();
    expect(fit.inliers.filter(Boolean).length).toBeGreaterThanOrEqual(18);
    expect(fit.rms).toBeLessThan(1);
    const mapped = homographyApply(fit.homography, src[3]!);
    expect(mapped[0]).toBeCloseTo(dst[3]![0], 0);
    expect(mapped[1]).toBeCloseTo(dst[3]![1], 0);
  });

  it('builds a grayscale pyramid and tracks points with Lucas-Kanade and forward-backward checks', () => {
    const a = grayFrame(96, 72, 0, 0);
    const b = grayFrame(96, 72, 3, -2);
    const pa = buildGrayPyramid(a, 2);
    const pb = buildGrayPyramid(b, 2);
    expect(pa.widths).toEqual([96, 48, 24]);
    expect(pa.heights).toEqual([72, 36, 18]);
    expect(pa.grads).toHaveLength(3);
    const tracked = lkTrackPoint(pa, pb, [48, 36]);
    expect(tracked).not.toBeNull();
    expect(tracked![0]).toBeCloseTo(51, 0);
    expect(tracked![1]).toBeCloseTo(34, 0);
    expect(Math.hypot(tracked![0] - 51, tracked![1] - 34)).toBeLessThan(0.5);
    const list = trackPointsLk(pa, pb, [
      [48, 36],
      [30, 40],
    ]);
    expect(list[0]).not.toBeNull();
    expect(list[1]).not.toBeNull();
    const flatA = buildGrayPyramid({ width: 64, height: 64, data: new Uint8Array(64 * 64).fill(128) }, 2);
    const flatB = buildGrayPyramid({ width: 64, height: 64, data: new Uint8Array(64 * 64).fill(128) }, 2);
    expect(trackPointsLk(flatA, flatB, [[32, 32]])).toEqual([null]);
  });

  it('tracks a point with coarse-to-fine NCC and sub-pixel refinement', () => {
    const a = grayFrame(96, 72, 0, 0);
    const b = grayFrame(96, 72, 3, -2);
    const pa: GrayPyramid = buildGrayPyramid(a, 3);
    const pb: GrayPyramid = buildGrayPyramid(b, 3);
    const result = trackPointNcc(pa, pb, [48, 36], { radius: 4, searchRadius: 8 });
    expect(result).not.toBeNull();
    expect(result!.score).toBeGreaterThan(0.9);
    expect(Math.hypot(result!.point[0] - 51, result!.point[1] - 34)).toBeLessThan(0.6);
    const flat = buildGrayPyramid({ width: 64, height: 64, data: new Uint8Array(64 * 64).fill(128) }, 2);
    expect(trackPointNcc(flat, flat, [32, 32]).score).toBe(0);
  });

});
