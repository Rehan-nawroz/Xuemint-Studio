export type WorkspaceSection =
  | 'media'
  | 'audio'
  | 'text'
  | 'stickers'
  | 'effects'
  | 'transitions'
  | 'filters'
  | 'captions'
  | 'templates'
  | 'adjustments'
  | 'canvas'
  | 'plugins';

const SECTIONS: WorkspaceSection[] = [
  'media',
  'audio',
  'text',
  'stickers',
  'effects',
  'transitions',
  'filters',
  'captions',
  'templates',
  'adjustments',
  'canvas',
  'plugins',
];

const STORAGE_KEY = 'xuemint.studio.workspace';

/** The left workspace remembers the last view so it reopens where the editor left off. */
export function readWorkspaceSection(): WorkspaceSection {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY) as WorkspaceSection | null;
    return stored !== null && SECTIONS.includes(stored) ? stored : 'media';
  } catch {
    return 'media';
  }
}

export function rememberWorkspaceSection(section: WorkspaceSection): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, section);
  } catch {
    // A blocked storage area should not keep the editor from switching views.
  }
}