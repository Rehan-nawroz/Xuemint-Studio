import { describe, expect, it } from 'vitest';
import { COLOR_DEFAULTS } from '@xuemint/schema';
import { validateSettings } from '../src/pages/ProjectSettingsDialog.js';

const valid = {
  name: 'Trip',
  width: 1920,
  height: 1080,
  fps: 30,
  background: '#0F1F1B',
  transparentBackground: false,
  proxies: false,
  color: { ...COLOR_DEFAULTS, hdr: { ...COLOR_DEFAULTS.hdr } },
};

describe('project settings validation', () => {
  it('accepts a complete draft', () => {
    expect(validateSettings(valid)).toBeNull();
  });

  it('rejects an empty name, fractional size and bad colour', () => {
    expect(validateSettings({ ...valid, name: '  ' })).toMatch(/name/i);
    expect(validateSettings({ ...valid, width: 1920.5 })).toMatch(/width/i);
    expect(validateSettings({ ...valid, fps: 0 })).toMatch(/frame rate/i);
    expect(validateSettings({ ...valid, background: 'rose' })).toMatch(/hex/i);
  });

  it('rejects out-of-range HDR metadata and a malformed mastering display', () => {
    expect(validateSettings({ ...valid, color: { ...valid.color, hdr: { ...valid.color.hdr, maxCll: 20000 } } })).toMatch(/HDR values/);
    expect(validateSettings({ ...valid, color: { ...valid.color, hdr: { ...valid.color.hdr, maxFall: -1 } } })).toMatch(/HDR values/);
    expect(validateSettings({ ...valid, color: { ...valid.color, hdr: { ...valid.color.hdr, maxCll: 100.5 } } })).toMatch(/HDR values/);
    expect(validateSettings({ ...valid, color: { ...valid.color, hdr: { ...valid.color.hdr, masteringDisplay: 'G(1,2)' } } })).toMatch(/HDR values/);
    expect(validateSettings({ ...valid, color: { ...valid.color, output: 'hdr10', float: true } })).toBeNull();
  });
});
