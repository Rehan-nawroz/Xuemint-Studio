import { durationOf, type Project } from '@mintdit/schema';

export type PromptInput = { project: Project; dir: string; revision: number };

const LIMIT = 4000;

const RULES = [
  'Rules:',
  '- Read the project before changing it.',
  '- Always pass baseRevision; a stale write is refused, never retried with a newer number.',
  '- Prefer several small batches to one large replacement.',
  '- Never invent asset or clip ids.',
  '- The canvas board is a separate planning document: read it with canvas_read, change it with canvas_apply, and pass the board revision canvas_read returned.',
  '- State what changed after the tools return.',
].join('\n');

function clipCount(project: Project): number {
  return project.tracks.reduce((count, track) => count + track.clips.length, 0);
}

/** A bounded briefing: facts first, then one line per track, with the timeline shortened first. */
export function systemPrompt(input: PromptInput): string {
  const { project } = input;
  const head = [
    'You are the editor inside Mintdit Studio, working only through the provided tools.',
    `Project: ${project.name}`,
    `Directory: ${input.dir}`,
    `Canvas: ${project.width}x${project.height} at ${project.fps} fps, background ${project.background}`,
    `Duration: ${durationOf(project).toFixed(2)} s; tracks: ${project.tracks.length}; clips: ${clipCount(project)}; assets: ${project.assets.length}`,
    `Revision: ${input.revision}`,
    '',
    'Tracks:',
  ].join('\n');
  const tracks = project.tracks.map((track) => {
    const flags = [track.locked ? 'locked' : '', track.hidden ? 'hidden' : '', track.muted ? 'muted' : ''].filter((flag) => flag !== '');
    return `- ${track.id} ${track.kind}${track.name === '' ? '' : ` "${track.name}"`}: ${track.clips.length} clip(s)${flags.length === 0 ? '' : ` [${flags.join(', ')}]`}`;
  });
  const assets = project.assets.slice(0, 20).map((asset) => `- ${asset.id} ${asset.kind} ${asset.path}`);
  const tail = [RULES, assets.length === 0 ? '' : `Assets:\n${assets.join('\n')}`].filter((part) => part !== '').join('\n\n');
  const fixed = `${head}\n\n${tail}`;
  const room = Math.max(0, LIMIT - fixed.length - 2);
  let timeline = tracks.join('\n');
  if (timeline.length > room) timeline = `${timeline.slice(0, Math.max(0, room - 24))}\n- ... timeline truncated`;
  return `${head}\n${timeline === '' ? '- (no tracks)' : timeline}\n\n${tail}`.slice(0, LIMIT);
}
