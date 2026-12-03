/** Plain-language names so a step reads like an editor talking, not a tool log. */
const NAMED: Record<string, readonly [running: string, done: string]> = {
  project_read: ['Reading the film', 'Read the film'],
  project_apply: ['Editing the film', 'Edited the film'],
  project_undo: ['Undoing the last edit', 'Undid the last edit'],
  project_render: ['Rendering the film', 'Rendered the film'],
  canvas_read: ['Reading the canvas', 'Read the canvas'],
  canvas_apply: ['Updating the canvas', 'Updated the canvas'],
  asset_remove: ['Removing media', 'Removed media'],
};

export function toolTitle(name: string, running: boolean): string {
  const named = NAMED[name];
  if (named !== undefined) return running ? named[0] : named[1];
  if (name.startsWith('clip_')) return running ? 'Adjusting the timeline' : 'Adjusted the timeline';
  if (name.startsWith('track_')) return running ? 'Adjusting tracks' : 'Adjusted tracks';
  if (name.startsWith('plugin_')) return running ? 'Running a Studio tool' : 'Ran a Studio tool';
  return running ? 'Working' : 'Worked';
}