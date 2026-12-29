import { XuemintError } from '@xuemint/schema';
import { runOnnx, tensor, type OnnxTensor } from './onnx.js';
import type { LearnedModel } from './learned.js';

/**
 * MobileSAM promptable segmentation (BM8, task 55 rank 8): the Apache-2.0 MobileSAM TinyViT-5M
 * image encoder and SAM prompt/mask decoder, run as ONNX graphs through the pure-TypeScript
 * engine. The ONNX export is Acly's (MIT), mirrored by t9749/mobilesam-onnx; the model contract
 * follows EffectCraft's `crates/segment/src/mobilesam.rs` (MIT OR Apache-2.0): the frame is
 * resized so its long side is 1024, encoded to a 64x64x256 embedding, and decoded from point
 * (foreground/background), box (labels 2 and 3) and optional low-resolution mask prompts.
 */

export type SamFrame = { width: number; height: number; data: Uint8Array };

export type SamPromptPoint = { x: number; y: number; foreground?: boolean };

export type SamPromptBox = [number, number, number, number];

export type SamPrompt = {
  /** Prompt points in frame pixels; `foreground` defaults to true. */
  points?: SamPromptPoint[];
  /** Prompt box in frame pixels: x0, y0, x1, y1. */
  box?: SamPromptBox;
  /** Prior low-resolution mask logits (256 x 256) from an earlier decode. */
  mask?: Float32Array | readonly number[];
  /** Logit threshold for the returned binary mask (default 0). */
  threshold?: number;
};

export type SamModels = { encoder: LearnedModel; decoder: LearnedModel };

export type SamEmbedding = {
  embeddings: OnnxTensor;
  /** Frame size the embedding was computed for. */
  width: number;
  height: number;
  /** Encoder input size (long side 1024, padded to 1024 x 1024 inside the graph). */
  resizedWidth: number;
  resizedHeight: number;
};

export type SamResult = {
  mask: Uint8Array;
  coverage: number;
  width: number;
  height: number;
  /** Predicted IoU from the decoder (0..1). */
  score: number;
  /** Mask logits at frame size (positive = object). */
  logits: Float32Array;
  /** Low-resolution mask logits (256 x 256) for a follow-up decode on the same frame. */
  lowRes: Float32Array;
};

const LONG_SIDE = 1024;
const LOW_RES = 256;

function channelsOf(frame: SamFrame): number {
  return frame.data.length / (frame.width * frame.height) >= 4 ? 4 : 3;
}

/** Size the frame is resized to before encoding: the long side becomes 1024, aspect preserved. */
export function samResizeSize(width: number, height: number, longSide = LONG_SIDE): { width: number; height: number } {
  const scale = longSide / Math.max(1, width, height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

function resizeRgb(frame: SamFrame, outW: number, outH: number): Float32Array {
  const channels = channelsOf(frame);
  const out = new Float32Array(outW * outH * 3);
  for (let y = 0; y < outH; y += 1) {
    const sy = ((y + 0.5) * frame.height) / outH - 0.5;
    const y0 = Math.max(0, Math.min(frame.height - 1, Math.floor(sy)));
    const y1 = Math.min(frame.height - 1, y0 + 1);
    const fy = Math.max(0, Math.min(1, sy - y0));
    for (let x = 0; x < outW; x += 1) {
      const sx = ((x + 0.5) * frame.width) / outW - 0.5;
      const x0 = Math.max(0, Math.min(frame.width - 1, Math.floor(sx)));
      const x1 = Math.min(frame.width - 1, x0 + 1);
      const fx = Math.max(0, Math.min(1, sx - x0));
      for (let c = 0; c < 3; c += 1) {
        const v00 = frame.data[(y0 * frame.width + x0) * channels + c] ?? 0;
        const v10 = frame.data[(y0 * frame.width + x1) * channels + c] ?? 0;
        const v01 = frame.data[(y1 * frame.width + x0) * channels + c] ?? 0;
        const v11 = frame.data[(y1 * frame.width + x1) * channels + c] ?? 0;
        out[(y * outW + x) * 3 + c] = v00 * (1 - fy) * (1 - fx) + v10 * (1 - fy) * fx + v01 * fy * (1 - fx) + v11 * fy * fx;
      }
    }
  }
  return out;
}

function runModel(model: LearnedModel, feeds: Record<string, OnnxTensor>): Record<string, OnnxTensor> {
  try {
    return runOnnx(model.model, feeds);
  } catch (error) {
    throw new XuemintError('INVALID_ARGS', `The SAM ONNX model failed to run: ${error instanceof Error ? error.message : String(error)}`, {});
  }
}

/** Encode one frame with the MobileSAM image encoder (input `input_image` [H, W, 3] RGB 0..255). */
export function samEncode(frame: SamFrame, encoder: LearnedModel): SamEmbedding {
  if (frame.width < 1 || frame.height < 1) throw new XuemintError('INVALID_ARGS', 'SAM needs a non-empty frame.', {});
  const size = samResizeSize(frame.width, frame.height);
  const rgb = resizeRgb(frame, size.width, size.height);
  const inputName = encoder.model.inputs[0]?.name ?? encoder.inputName;
  const outputs = runModel(encoder, { [inputName]: tensor([size.height, size.width, 3], rgb) });
  const embeddings = outputs.image_embeddings ?? Object.values(outputs)[0];
  if (embeddings === undefined) throw new XuemintError('INVALID_ARGS', 'The SAM encoder returned no image embeddings.', { outputs: Object.keys(outputs) });
  return { embeddings, width: frame.width, height: frame.height, resizedWidth: size.width, resizedHeight: size.height };
}

function decoderInputName(decoder: LearnedModel, pattern: RegExp, fallback: string): string {
  return decoder.model.inputs.find((input) => pattern.test(input.name))?.name ?? fallback;
}

function resizePlane(values: Float32Array, inW: number, inH: number, outW: number, outH: number): Float32Array {
  if (inW === outW && inH === outH) return Float32Array.from(values);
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
      const v00 = values[y0 * inW + x0] ?? 0;
      const v10 = values[y0 * inW + x1] ?? 0;
      const v01 = values[y1 * inW + x0] ?? 0;
      const v11 = values[y1 * inW + x1] ?? 0;
      out[y * outW + x] = v00 * (1 - fy) * (1 - fx) + v10 * (1 - fy) * fx + v01 * fy * (1 - fx) + v11 * fy * fx;
    }
  }
  return out;
}

/** Decode a prompt against a cached embedding: returns the frame-sized mask and logits. */
export function samDecode(embedding: SamEmbedding, decoder: LearnedModel, prompt: SamPrompt = {}): SamResult {
  const points = prompt.points ?? [];
  const coords: number[] = [];
  const labels: number[] = [];
  for (const point of points) {
    coords.push((point.x * embedding.resizedWidth) / embedding.width, (point.y * embedding.resizedHeight) / embedding.height);
    labels.push(point.foreground === false ? 0 : 1);
  }
  if (prompt.box !== undefined) {
    const [x0, y0, x1, y1] = prompt.box;
    const sx = embedding.resizedWidth / embedding.width;
    const sy = embedding.resizedHeight / embedding.height;
    coords.push(x0 * sx, y0 * sy, x1 * sx, y1 * sy);
    labels.push(2, 3);
  }
  if (labels.length === 0) throw new XuemintError('INVALID_ARGS', 'MobileSAM needs a prompt: give at least one point or a box.', {});
  const maskPrior = prompt.mask === undefined ? new Float32Array(LOW_RES * LOW_RES) : Float32Array.from(prompt.mask);
  if (maskPrior.length !== LOW_RES * LOW_RES) {
    throw new XuemintError('INVALID_ARGS', `The SAM mask prior must have ${LOW_RES * LOW_RES} values (256 x 256).`, { length: maskPrior.length });
  }
  const feeds: Record<string, OnnxTensor> = {
    [decoderInputName(decoder, /embedding/i, 'image_embeddings')]: embedding.embeddings,
    [decoderInputName(decoder, /point_coords/i, 'point_coords')]: tensor([1, labels.length, 2], coords),
    [decoderInputName(decoder, /point_labels/i, 'point_labels')]: tensor([1, labels.length], labels),
    [decoderInputName(decoder, /mask_input/i, 'mask_input')]: tensor([1, 1, LOW_RES, LOW_RES], maskPrior),
    [decoderInputName(decoder, /has_mask_input/i, 'has_mask_input')]: tensor([1], [prompt.mask === undefined ? 0 : 1]),
    [decoderInputName(decoder, /orig_im_size/i, 'orig_im_size')]: tensor([2], [embedding.height, embedding.width]),
  };
  const outputs = runModel(decoder, feeds);
  const maskTensor = outputs.masks ?? Object.values(outputs).find((value) => value.dims.length === 4);
  if (maskTensor === undefined) throw new XuemintError('INVALID_ARGS', 'The SAM decoder returned no mask tensor.', { outputs: Object.keys(outputs) });
  const outH = maskTensor.dims[maskTensor.dims.length - 2] ?? embedding.height;
  const outW = maskTensor.dims[maskTensor.dims.length - 1] ?? embedding.width;
  const logits = resizePlane(maskTensor.data, outW, outH, embedding.width, embedding.height);
  const threshold = prompt.threshold ?? 0;
  const mask = new Uint8Array(embedding.width * embedding.height);
  let area = 0;
  for (let i = 0; i < mask.length; i += 1) {
    if (logits[i]! > threshold) {
      mask[i] = 1;
      area += 1;
    }
  }
  const lowResTensor = outputs.low_res_masks;
  const lowRes = lowResTensor === undefined ? new Float32Array(LOW_RES * LOW_RES) : Float32Array.from(lowResTensor.data.subarray(0, LOW_RES * LOW_RES));
  const score = outputs.iou_predictions?.data[0] ?? 0;
  return { mask, coverage: area / mask.length, width: embedding.width, height: embedding.height, score, logits, lowRes };
}

/** Encode a frame (unless a cached embedding is given) and decode the prompt into a mask. */
export function samSegment(frame: SamFrame, models: SamModels, prompt: SamPrompt = {}, options: { embedding?: SamEmbedding } = {}): SamResult & { embedding: SamEmbedding } {
  const embedding = options.embedding ?? samEncode(frame, models.encoder);
  const result = samDecode(embedding, models.decoder, prompt);
  return { ...result, embedding };
}
