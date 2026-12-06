import { mkdtemp, appendFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { chatLog, trimMessages, type Message } from '../src/index.js';

const dirs: string[] = [];
async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'xuemint-chat-'));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const AT = '2026-11-29T10:00:00.000Z';

describe('chatLog', () => {
  it('round-trips a conversation and survives a corrupt line', async () => {
    const dir = await tempDir();
    const path = join(dir, 'chat.jsonl');
    const log = chatLog(path);
    await log.append({ at: AT, role: 'user', content: 'hi' });
    await log.append({ at: AT, role: 'assistant', content: 'hello' });
    await appendFile(path, '{broken\n');
    expect((await log.load(50)).map((message) => message.content)).toEqual(['hi', 'hello']);
  });

  it('keeps only the newest records and clears the log', async () => {
    const dir = await tempDir();
    const log = chatLog(join(dir, 'chat.jsonl'));
    await log.append({ at: AT, role: 'user', content: 'one' });
    await log.append({ at: AT, role: 'assistant', content: 'two' });
    await log.append({ at: AT, role: 'user', content: 'three' });
    expect((await log.load(2)).map((message) => message.content)).toEqual(['two', 'three']);
    await log.clear();
    expect(await log.load(10)).toEqual([]);
    expect(await readFile(join(dir, 'chat.jsonl'), 'utf8')).toBe('');
  });

  it('keeps the provider metadata a signed tool call must be replayed with', async () => {
    const dir = await tempDir();
    const log = chatLog(join(dir, 'chat.jsonl'));
    await log.append({
      at: AT,
      role: 'tool',
      callId: 'call_1',
      name: 'project_read',
      arguments: '{}',
      content: '{"ok":true}',
      extra: { google: { thought_signature: 'SIG' } },
    });
    await log.append({
      at: AT,
      role: 'tool',
      callId: 'call_2',
      name: 'project_read',
      arguments: '{}',
      content: '{"ok":true}',
      extra: ['not', 'an', 'object'] as unknown as Record<string, unknown>,
    });
    const records = await log.load(10);
    expect(records[0]).toMatchObject({ extra: { google: { thought_signature: 'SIG' } } });
    expect(records[1]).not.toHaveProperty('extra');
  });
});

function longConversation(turns: number): Message[] {
  const messages: Message[] = [{ role: 'system', content: 'You are the editor.' }];
  for (let turn = 0; turn < turns; turn += 1) {
    messages.push({ role: 'user', content: `question ${turn} `.padEnd(180, 'q') });
    messages.push({ role: 'assistant', content: `answer ${turn} `.padEnd(180, 'a') });
    messages.push({ role: 'tool', toolCallId: `call_${turn}`, name: 'project_read', content: 'r'.repeat(400) });
  }
  messages.push({ role: 'user', content: 'the latest question' });
  return messages;
}

describe('trimMessages', () => {
  it('drops old turns before the last user turn', () => {
    const { messages, dropped } = trimMessages(longConversation(20), { maxChars: 4000 });
    expect(messages[0]!.role).toBe('system');
    expect(messages.at(-1)).toMatchObject({ role: 'user', content: 'the latest question' });
    expect(dropped).toBeGreaterThan(0);
  });

  it('truncates old tool results before dropping anything', () => {
    const messages: Message[] = [
      { role: 'system', content: 'You are the editor.' },
      { role: 'user', content: 'read it' },
      { role: 'tool', toolCallId: 'call_1', name: 'project_read', content: 'x'.repeat(2000) },
      { role: 'assistant', content: 'It has one clip.' },
      { role: 'user', content: 'now edit it' },
    ];
    const trimmed = trimMessages(messages, { maxChars: 1000 });
    expect(trimmed.dropped).toBe(0);
    expect(trimmed.messages).toHaveLength(5);
    expect(trimmed.messages[2]).toMatchObject({ role: 'tool', content: '{"truncated":true}' });
  });
});