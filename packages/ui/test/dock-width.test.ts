// @vitest-environment jsdom
import './setup.js';
import { beforeEach, expect, it } from 'vitest';
import {
  CHAT_MAX,
  CHAT_MIN,
  chatDefaultWidth,
  clampChatWidth,
  clampDockWidth,
  DOCK_DEFAULT,
  readChatWidth,
  readDockWidth,
  rememberChatWidth,
  rememberDockWidth,
} from '../src/app/dock-width.js';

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

it('opens the chat about a third of the window, never narrower than a readable card', () => {
  expect(chatDefaultWidth(1680)).toBe(554);
  expect(chatDefaultWidth(900)).toBe(CHAT_MIN);
  expect(chatDefaultWidth(3000)).toBe(CHAT_MAX);
  expect(chatDefaultWidth(Number.NaN)).toBe(chatDefaultWidth(1280));
});

it('keeps a chosen chat width inside the window it has to live in', () => {
  expect(clampChatWidth(120, 1680)).toBe(CHAT_MIN);
  expect(clampChatWidth(2000, 1680)).toBe(CHAT_MAX);
  expect(clampChatWidth(Number.NaN, 1280)).toBe(chatDefaultWidth(1280));
  /* A narrow window may not hand over more than half its width. */
  expect(clampChatWidth(900, 1100)).toBe(605);
});

it('remembers the chat width apart from the panel width', () => {
  expect(readChatWidth()).toBe(chatDefaultWidth(window.innerWidth));
  rememberChatWidth(520);
  expect(readChatWidth()).toBe(520);
  /* Widening the chat must not move the Inspector. */
  expect(readDockWidth()).toBe(DOCK_DEFAULT);
});
