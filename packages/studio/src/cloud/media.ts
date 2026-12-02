export type CloudKind = 'image' | 'video' | 'audio';

const KIND_BY_EXTENSION: Record<string, CloudKind> = {
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.webp': 'image',
  '.gif': 'image',
  '.avif': 'image',
  '.mp4': 'video',
  '.mov': 'video',
  '.m4v': 'video',
  '.webm': 'video',
  '.mkv': 'video',
  '.mp3': 'audio',
  '.m4a': 'audio',
  '.wav': 'audio',
  '.aac': 'audio',
  '.flac': 'audio',
  '.ogg': 'audio',
  '.opus': 'audio',
};

export function cloudExtension(name: string): string | null {
  const match = /\.([a-z0-9]{2,5})$/i.exec(name.trim());
  if (match === null) return null;
  const extension = `.${match[1]!.toLowerCase()}`;
  return extension in KIND_BY_EXTENSION ? extension : null;
}

export function cloudKindFromName(name: string): CloudKind | null {
  const extension = cloudExtension(name);
  return extension === null ? null : KIND_BY_EXTENSION[extension]!;
}
