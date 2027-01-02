import { describe, expect, it } from 'vitest';
import { encodersForFormat, isHardwareEncoder } from '@xuemint/schema';
import { compile, hardwareEncoders, selectEncoder } from '../src/index.js';
import { makeProject, videoAsset } from './fixtures.js';

describe('BM6 GPU acceleration: hardware encoders and decode', () => {
  it('recognises hardware encoder names and lists them from an ffmpeg build', () => {
    expect(isHardwareEncoder('h264_nvenc')).toBe(true);
    expect(isHardwareEncoder('hevc_qsv')).toBe(true);
    expect(isHardwareEncoder('h264_amf')).toBe(true);
    expect(isHardwareEncoder('h264_mf')).toBe(true);
    expect(isHardwareEncoder('h264_videotoolbox')).toBe(true);
    expect(isHardwareEncoder('libx264')).toBe(false);
    expect(isHardwareEncoder('prores_ks')).toBe(false);
    expect(hardwareEncoders(['libx264', 'h264_nvenc', 'hevc_qsv', 'prores_ks', 'h264_amf'])).toEqual([
      'h264_nvenc',
      'hevc_qsv',
      'h264_amf',
    ]);
  });

  it('prefers NVENC, QSV and AMF ahead of the software fallbacks', () => {
    expect(encodersForFormat('h264', 'win32').slice(0, 3)).toEqual(['h264_nvenc', 'h264_qsv', 'h264_amf']);
    expect(encodersForFormat('h265', 'win32').slice(0, 3)).toEqual(['hevc_nvenc', 'hevc_qsv', 'hevc_amf']);
    expect(encodersForFormat('h265', 'linux')[0]).toBe('hevc_nvenc');
    expect(selectEncoder({ platform: 'win32', available: ['h264_nvenc', 'h264_mf', 'libopenh264'] }, {}).encoder).toBe('h264_nvenc');
    expect(selectEncoder({ platform: 'win32', available: ['h264_mf', 'libopenh264'] }, {}).encoder).toBe('libopenh264');
    expect(selectEncoder({ platform: 'win32', available: ['h264_mf'] }, {}).encoder).toBe('h264_mf');
    expect(selectEncoder({ platform: 'linux', available: ['hevc_nvenc', 'libx265'], format: 'h265' }, {}).encoder).toBe('hevc_nvenc');
    expect(selectEncoder({ platform: 'win32', available: ['h264_nvenc'], format: 'h264' }, {}).args).toEqual(['-b:v', '12M']);
  });

  it('adds -hwaccel auto to video inputs only when requested', () => {
    const project = makeProject({
      assets: [videoAsset],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [{ id: 'clp_1', assetId: 'ast_a', start: 0, duration: 2, in: 0, speed: 1, volume: 1, text: null } as never],
        },
      ],
    });
    const plain = compile(project, { projectDir: '/tmp', includeAudio: false });
    expect(plain.inputs).not.toContain('-hwaccel');
    const gpu = compile(project, { projectDir: '/tmp', includeAudio: false, hwaccel: true });
    const index = gpu.inputs.indexOf('-hwaccel');
    expect(index).toBeGreaterThanOrEqual(0);
    expect(gpu.inputs[index + 1]).toBe('auto');
    expect(gpu.inputs.indexOf('-i', index)).toBeGreaterThan(index);
  });
});
