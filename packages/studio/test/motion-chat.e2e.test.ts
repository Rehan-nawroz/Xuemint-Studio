import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { openAiCompatible, runTurn, systemPrompt, type Message } from '@xuemint/agent';
import { ProjectStore } from '@xuemint/core';
import { buildTools } from '@xuemint/mcp';
import { probeMedia, renderProject } from '@xuemint/render';

/**
 * The whole feature, through the real chat: one sentence in, a playable motion-graphics mp4 out.
 *
 * It talks to a live model and renders through a real browser, so it is kept out of `pnpm test`.
 * Run it with a key:
 *
 *   XUEMINT_E2E_KEY=<key> pnpm test:motion:e2e
 *
 * The video and a transcript land in `tmp/motion-e2e/`.
 */

const KEY = process.env.XUEMINT_E2E_KEY ?? process.env.GEMINI_API_KEY ?? '';
const BASE_URL = process.env.XUEMINT_E2E_BASE_URL ?? 'https://generativelanguage.googleapis.com/v1beta/openai';
const MODEL = process.env.XUEMINT_E2E_MODEL ?? 'gemini-3.5-flash';

const OUT = fileURLToPath(new URL('../../../tmp/motion-e2e/', import.meta.url));
const PROJECT = join(OUT, 'project');

const ASKED_FOR =
  'Make a four second motion graphics intro for this film: a title card that says "Xuemint Studio" ' +
  'with the subtitle "Type a sentence. Watch the timeline build itself." Use the motion graphics tools ' +
  'to build the composition and render it, then put the finished clip on the timeline.';

describe('the chat makes motion graphics end to end', () => {
  it('takes one sentence and leaves a playable motion-graphics clip on the timeline', async () => {
    if (KEY === '') {
      throw new Error('This suite needs a key: XUEMINT_E2E_KEY=<key> pnpm test:motion:e2e');
    }

    await rm(OUT, { recursive: true, force: true });
    await mkdir(PROJECT, { recursive: true });

    const store = await ProjectStore.open(PROJECT, { probe: probeMedia });
    try {
      /* The same tool list the in-app chat builds, so the agent sees exactly what the app gives it. */
      const tools = await buildTools({
        storeFor: async () => store,
        render: renderProject,
        author: { kind: 'chat', name: 'studio' },
        cwd: OUT,
        keepOpen: true,
      });

      const provider = openAiCompatible({ id: 'gemini', baseUrl: BASE_URL, apiKey: KEY, model: MODEL });
      const messages: Message[] = [
        { role: 'system', content: systemPrompt({ project: store.read(), dir: PROJECT, revision: 0 }) },
        { role: 'user', content: ASKED_FOR },
      ];

      const called: Array<{ name: string; arguments: string; status: string; error?: string }> = [];
      const speech: string[] = [];
      const started = Date.now();

      for await (const event of runTurn({ provider, tools, messages, revision: 0, approve: async () => true, maxSteps: 12 })) {
        if (event.type === 'text') speech.push(event.delta);
        if (event.type === 'tool') called.push({ name: event.call.name, arguments: event.call.arguments, status: 'running' });
        if (event.type === 'tool-result') {
          const last = [...called].reverse().find((entry) => entry.name === event.call.name && entry.status === 'running');
          if (last !== undefined) {
            last.status = 'done';
            if (event.content.includes('"ok":false')) last.error = event.content.slice(0, 400);
          }
        }
      }

      const transcript = {
        askedFor: ASKED_FOR,
        model: MODEL,
        baseUrl: BASE_URL,
        seconds: Math.round((Date.now() - started) / 1000),
        tools: called,
        said: speech.join('').trim(),
      };
      await writeFile(join(OUT, 'transcript.json'), `${JSON.stringify(transcript, null, 2)}\n`, 'utf8');

      /* The agent has to have used the feature, not talked about it. */
      const names = called.map((entry) => entry.name);
      expect(names.some((name) => name === 'motion_init' || name === 'motion_write')).toBe(true);
      expect(names).toContain('motion_render');
      expect(called.filter((entry) => entry.status === 'done' && entry.error !== undefined)).toEqual([]);

      /* And the film has to exist, at the length the composition promised. */
      const rendered = await findClips(PROJECT);
      expect(rendered.length).toBeGreaterThan(0);

      const clip = await probeMedia(rendered[0]!);
      expect(clip.kind).toBe('video');
      expect(clip.duration ?? 0).toBeGreaterThan(3);
      expect(clip.width ?? 0).toBeGreaterThan(0);

      /* Somewhere the agent can be seen working, next to the video it made. */
      console.log(`\n  motion graphics e2e: ${transcript.seconds}s, ${names.length} tool calls`);
      console.log(`  tools: ${names.join(', ')}`);
      console.log(`  video: ${rendered[0]}`);
      console.log(`  transcript: ${join(OUT, 'transcript.json')}\n`);
    } finally {
      await store.close();
    }
  }, 900_000);
});

/** The mp4s the turn produced: what the render wrote, and what the project then imported. */
async function findClips(projectDir: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > 3) return;
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path, depth + 1);
      else if (entry.name.endsWith('.mp4') && (await stat(path)).size > 1000) found.push(path);
    }
  };
  await walk(projectDir, 0);
  return found.sort();
}

afterAll(() => {
  if (KEY === '') return;
  console.log(`  artefacts left in ${OUT}`);
});