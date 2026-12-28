import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

/** One line of a render log: a JSON object with an `event` name and an ISO timestamp. */
export type RenderLogEvent = { event: string; at: string } & Record<string, unknown>;

/** Build a render log event with the current time. */
export function renderLogEvent(event: string, data: Record<string, unknown> = {}): RenderLogEvent {
  return { event, at: new Date().toISOString(), ...data };
}

/** Append one JSON line to a render log file, creating its folder when needed. */
export async function appendRenderLog(path: string, event: RenderLogEvent): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, `${JSON.stringify(event)}\n`, 'utf8');
}
