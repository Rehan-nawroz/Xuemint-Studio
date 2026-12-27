import { describe, expect, it } from 'vitest';
import { validateSettings } from '../src/pages/ProjectSettingsDialog.js';

const valid = { name: 'Trip', width: 1920, height: 1080, fps: 30, background: '#0F1F1B', transparentBackground: false };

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
});
