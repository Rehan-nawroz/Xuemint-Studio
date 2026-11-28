import { MintditError } from '@mintdit/schema';
import { sendJson } from '../body.js';
import type { Router } from '../router.js';
import type { ChatService } from '../chat/service.js';

/** The chat transport: a POST starts one SSE turn; approvals resolve by id. */
export function addChatRoutes(router: Router, chat: ChatService): void {
  router.add('POST', '/api/projects/:dir/chat', async ({ res, params, body }) => {
    const input = (await body()) as { message?: unknown } | undefined;
    if (typeof input?.message !== 'string' || input.message.trim() === '' || input.message.length > 20000) {
      throw new MintditError('INVALID_ARGS', 'A chat turn needs a message string up to 20,000 characters.', {});
    }
    await chat.start(params.dir!, input.message.trim(), res);
  });
  router.add('GET', '/api/projects/:dir/chat', async ({ res, params }) => {
    sendJson(res, 200, chat.state(params.dir!));
  });
  router.add('POST', '/api/projects/:dir/chat/approvals/:id', async ({ res, params, body }) => {
    const input = (await body()) as { approved?: unknown } | undefined;
    if (typeof input?.approved !== 'boolean') {
      throw new MintditError('INVALID_ARGS', 'An approval needs an approved boolean.', {});
    }
    chat.decide(params.dir!, params.id!, input.approved);
    sendJson(res, 200, { ok: true });
  });
  router.add('DELETE', '/api/projects/:dir/chat', async ({ res, params }) => {
    chat.cancel(params.dir!);
    sendJson(res, 200, { ok: true });
  });
}