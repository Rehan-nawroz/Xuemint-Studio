export function catalogAssetUrl(repository: string, commit: string, path: string): string {
  const query = new URLSearchParams({ repo: repository, commit, path });
  return `api/plugin-catalog/asset?${query.toString()}`;
}

export function isOfficialRepository(repository: string): boolean {
  return repository.trim().toLowerCase() === 'rehan-nawroz/mintdit-plugins';
}
