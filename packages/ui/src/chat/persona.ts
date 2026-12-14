import type { Translator } from '../i18n/index.js';

/** The voice of the assistant in the chat surface; the server prompt carries the same name. */
export function editorName(t: Translator): string {
  return t('chat.editorName');
}

export function editorTagline(t: Translator): string {
  return t('chat.editorTagline');
}

export function editorIntro(t: Translator): string {
  return t('chat.editorIntro');
}

export function starters(t: Translator): readonly string[] {
  return [t('chat.starter1'), t('chat.starter2'), t('chat.starter3')];
}
