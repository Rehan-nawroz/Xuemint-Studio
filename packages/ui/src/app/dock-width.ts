const STORAGE_KEY = 'xuemint.studio.dock-width';
const CHAT_KEY = 'xuemint.studio.chat-width';
export const DOCK_MIN = 260;
export const DOCK_MAX = 620;
export const DOCK_DEFAULT = 320;

/* The chat is a reading surface, so it gets a wider column than the form panels. */
export const CHAT_MIN = 400;
export const CHAT_MAX = 720;
/** About a third of the window, which is where the reference sits. */
const CHAT_SHARE = 0.33;

export function clampDockWidth(value: number): number {
  if (!Number.isFinite(value)) return DOCK_DEFAULT;
  return Math.round(Math.min(DOCK_MAX, Math.max(DOCK_MIN, value)));
}

/** The chat opens wide on its own, but never wider than the window can hold comfortably. */
export function chatDefaultWidth(viewport: number): number {
  const bound = Number.isFinite(viewport) && viewport > 0 ? viewport : 1280;
  return Math.round(Math.min(CHAT_MAX, Math.max(CHAT_MIN, bound * CHAT_SHARE)));
}

export function clampChatWidth(value: number, viewport: number): number {
  if (!Number.isFinite(value)) return chatDefaultWidth(viewport);
  const upper = Math.max(CHAT_MIN, Math.min(CHAT_MAX, Math.round(viewport * 0.55)));
  return Math.round(Math.min(upper, Math.max(CHAT_MIN, value)));
}

export function readDockWidth(): number {
  try {
    const stored = Number(window.localStorage.getItem(STORAGE_KEY));
    return stored > 0 ? clampDockWidth(stored) : DOCK_DEFAULT;
  } catch {
    return DOCK_DEFAULT;
  }
}

export function rememberDockWidth(value: number): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(clampDockWidth(value)));
  } catch {
    // A blocked storage area should not keep the split from changing.
  }
}

export function readChatWidth(): number {
  const fallback = chatDefaultWidth(window.innerWidth);
  try {
    const stored = Number(window.localStorage.getItem(CHAT_KEY));
    return stored > 0 ? clampChatWidth(stored, window.innerWidth) : fallback;
  } catch {
    return fallback;
  }
}

export function rememberChatWidth(value: number): void {
  try {
    window.localStorage.setItem(CHAT_KEY, String(clampChatWidth(value, window.innerWidth)));
  } catch {
    // Same as above: the width lasts for this session.
  }
}
