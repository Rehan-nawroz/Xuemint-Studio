// @vitest-environment jsdom
import './setup.js';
import { beforeEach, expect, it } from 'vitest';
import { clampDockWidth, DOCK_DEFAULT, readDockWidth, rememberDockWidth } from '../src/app/dock-width.js';

beforeEach(() => window.localStorage.clear());

it('keeps the right dock between readable bounds', () => {
  expect(clampDockWidth(100)).toBe(260);
  expect(clampDockWidth(2000)).toBe(620);
  expect(clampDockWidth(Number.NaN)).toBe(DOCK_DEFAULT);
});

it('remembers a chosen width', () => {
  expect(readDockWidth()).toBe(DOCK_DEFAULT);
  rememberDockWidth(420);
  expect(readDockWidth()).toBe(420);
});