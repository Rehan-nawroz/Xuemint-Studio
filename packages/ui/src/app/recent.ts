export type RecentProject = { dir: string; name: string; openedAt: string };

const KEY = 'xuemint.recent-projects.v1';
const LIMIT = 6;

type RecentStorage = { getItem(key: string): string | null; setItem(key: string, value: string): void };

function storage(): RecentStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function isRecent(value: unknown): value is RecentProject {
  if (typeof value !== 'object' || value === null) return false;
  const entry = value as Record<string, unknown>;
  return typeof entry.dir === 'string' && typeof entry.name === 'string' && typeof entry.openedAt === 'string';
}

export function readRecentProjects(source: RecentStorage | null = storage()): RecentProject[] {
  if (source === null) return [];
  try {
    const parsed: unknown = JSON.parse(source.getItem(KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isRecent).slice(0, LIMIT);
  } catch {
    return [];
  }
}

export function rememberRecentProject(
  project: { dir: string; name: string },
  source: RecentStorage | null = storage(),
): RecentProject[] {
  if (source === null) return [];
  const entry: RecentProject = { ...project, openedAt: new Date().toISOString() };
  const next = [entry, ...readRecentProjects(source).filter((recent) => recent.dir !== project.dir)].slice(0, LIMIT);
  try {
    source.setItem(KEY, JSON.stringify(next));
  } catch {
    return next;
  }
  return next;
}
