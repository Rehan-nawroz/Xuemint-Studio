import { XuemintError, isSkillId, type SkillId } from '@xuemint/schema';
import { sendJson } from '../body.js';
import type { Router } from '../router.js';
import type { ChatService } from '../chat/service.js';

/** A conversation id; the server also checks this, the route keeps the error readable. */
const CHAT_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** Pictures the composer may send with one turn. */
const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const IMAGE_LIMIT = 4;
const IMAGE_BYTES = 4 * 1024 * 1024;

/** Only base64 picture payloads the providers accept are forwarded; anything else is refused. */
function imagesOf(value: unknown): Array<{ mime: string; data: string }> {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new XuemintError('INVALID_ARGS', 'Images must be a list.', {});
  if (value.length > IMAGE_LIMIT) {
    throw new XuemintError('INVALID_ARGS', `A turn can carry at most ${IMAGE_LIMIT} pictures.`, {});
  }
  return value.map((entry) => {
    const image = (typeof entry === 'object' && entry !== null ? entry : {}) as { mime?: unknown; data?: unknown };
    if (typeof image.mime !== 'string' || !IMAGE_MIMES.has(image.mime)) {
      throw new XuemintError('INVALID_ARGS', 'A picture must be png, jpeg, webp or gif.', {});
    }
    if (typeof image.data !== 'string' || image.data === '' || image.data.length > IMAGE_BYTES) {
      throw new XuemintError('INVALID_ARGS', 'A picture is missing or too large.', {});
    }
    return { mime: image.mime, data: image.data };
  });
}

/** A skill the composer picked, or null when the turn runs on the plain editor persona. */
function skillOf(value: unknown): SkillId | null {
  if (value === undefined || value === null || value === '') return null;
  if (!isSkillId(value)) throw new XuemintError('INVALID_ARGS', 'That is not a skill this studio knows.', {});
  return value;
}

/** The chat transport: a POST starts one SSE turn; approvals resolve by id. */
export function addChatRoutes(router: Router, chat: ChatService): void {
  router.add('POST', '/api/projects/:dir/chat', async ({ res, params, body }) => {
    const input =
      ((await body()) as
        | { message?: unknown; providerId?: unknown; model?: unknown; chat?: unknown; images?: unknown; skill?: unknown }
        | undefined) ?? {};
    const skill = skillOf(input.skill);
    const images = imagesOf(input.images);
    const text = typeof input.message === 'string' ? input.message : '';
    if (text.length > 20000) {
      throw new XuemintError('INVALID_ARGS', 'A chat turn needs a message up to 20,000 characters.', {});
    }
    if (text.trim() === '' && images.length === 0) {
      throw new XuemintError('INVALID_ARGS', 'A chat turn needs words or a picture.', {});
    }
    const providerId = typeof input.providerId === 'string' && input.providerId !== '' ? input.providerId : undefined;
    const model = typeof input.model === 'string' && input.model !== '' ? input.model : undefined;
    /* `null` asks for a fresh conversation; a missing key continues the latest one. */
    const conversation =
      input.chat === null
        ? null
        : typeof input.chat === 'string' && input.chat !== ''
          ? input.chat
          : undefined;
    if (providerId !== undefined && providerId.length > 80) {
      throw new XuemintError('INVALID_ARGS', 'A provider id must be 80 characters or fewer.', {});
    }
    if (model !== undefined && model.length > 200) {
      throw new XuemintError('INVALID_ARGS', 'A model name must be 200 characters or fewer.', {});
    }
    if (conversation !== undefined && conversation !== null && !CHAT_ID.test(conversation)) {
      throw new XuemintError('INVALID_ARGS', 'That is not a conversation id.', {});
    }
    await chat.start(
      params.dir!,
      text.trim(),
      res,
      { ...(providerId === undefined ? {} : { providerId }), ...(model === undefined ? {} : { model }) },
      conversation,
      images,
      skill,
    );
  });
  router.add('GET', '/api/projects/:dir/chat', async ({ res, params, url }) => {
    const chatId = url.searchParams.get('chat');
    sendJson(res, 200, await chat.state(params.dir!, chatId === null ? undefined : chatId));
  });
  router.add('GET', '/api/projects/:dir/chats', async ({ res, params }) => {
    sendJson(res, 200, { chats: await chat.list(params.dir!) });
  });
  router.add('POST', '/api/projects/:dir/chat/approvals/:id', async ({ res, params, body }) => {
    const input = (await body()) as { approved?: unknown } | undefined;
    if (typeof input?.approved !== 'boolean') {
      throw new XuemintError('INVALID_ARGS', 'An approval needs an approved boolean.', {});
    }
    chat.decide(params.dir!, params.id!, input.approved);
    sendJson(res, 200, { ok: true });
  });
  router.add('DELETE', '/api/projects/:dir/chat', async ({ res, params }) => {
    chat.cancel(params.dir!);
    sendJson(res, 200, { ok: true });
  });
}
