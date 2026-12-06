import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { XuemintError, newId, type Board } from '@xuemint/schema';
import type { ProjectStore } from '@xuemint/core';
import { parseHttpUrl } from '../net/guard.js';

const MAX_SCREENSHOT_BYTES = 3 * 1024 * 1024;
const MAX_BOARD_NODES = 500;
const MAX_BOARD_EDGES = 1000;
const PNG_PREFIX = 'data:image/png;base64,';

function titleOf(raw: unknown, url: URL): string {
  if (raw === undefined || raw === null) return url.hostname.slice(0, 300);
  if (typeof raw !== 'string') throw new XuemintError('INVALID_ARGS', 'A reference title must be text.');
  const title = raw.replace(/\s+/g, ' ').trim().slice(0, 300);
  return title === '' ? url.hostname.slice(0, 300) : title;
}

function screenshotBytes(raw: unknown): Buffer | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string' || !raw.startsWith(PNG_PREFIX)) {
    throw new XuemintError('INVALID_ARGS', 'A reference screenshot must be a PNG data URL.');
  }
  const encoded = raw.slice(PNG_PREFIX.length);
  if (encoded.length > Math.ceil((MAX_SCREENSHOT_BYTES * 4) / 3) + 4) {
    throw new XuemintError('INVALID_ARGS', 'The reference screenshot is too large.', { limit: MAX_SCREENSHOT_BYTES });
  }
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length < 8 || bytes.length > MAX_SCREENSHOT_BYTES) {
    throw new XuemintError('INVALID_ARGS', 'The reference screenshot is empty or too large.', { limit: MAX_SCREENSHOT_BYTES });
  }
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (signature.some((byte, index) => bytes[index] !== byte)) {
    throw new XuemintError('INVALID_ARGS', 'The reference screenshot is not a PNG image.');
  }
  return bytes;
}

function isStale(error: unknown): boolean {
  return error instanceof XuemintError && error.code === 'STALE_REVISION';
}

function placeBoard(board: Board): { x: number; y: number } {
  const slot = board.nodes.length;
  return { x: 60 + (slot % 4) * 320, y: 60 + Math.floor(slot / 4) * 220 };
}

/**
 * Save the current reference page as a Canvas link plus an optional screenshot asset. The
 * browser captures the image; the Studio owns the file, metadata and board revision.
 */
export async function saveBrowserReference(store: ProjectStore, projectDir: string, input: unknown) {
  const body = (input ?? {}) as { url?: unknown; title?: unknown; screenshot?: unknown };
  if (typeof body.url !== 'string' || body.url === '') {
    throw new XuemintError('INVALID_ARGS', 'A reference web address is required.');
  }
  const url = parseHttpUrl(body.url);
  const title = titleOf(body.title, url);
  const screenshot = screenshotBytes(body.screenshot);

  let assetId: string | null = null;
  if (screenshot !== null) {
    const initial = await store.readBoard();
    if (initial.nodes.length + 2 > MAX_BOARD_NODES) {
      throw new XuemintError('INVALID_ARGS', `The Canvas already has ${MAX_BOARD_NODES} nodes.`, { limit: MAX_BOARD_NODES });
    }
    const incoming = join(projectDir, '.xuemint', 'incoming');
    await mkdir(incoming, { recursive: true });
    const temporary = join(incoming, `browser-${randomUUID()}.png`);
    try {
      await writeFile(temporary, screenshot, { flag: 'wx' });
      const asset = await store.importAsset(temporary, { kind: 'user', name: 'browser' }, { origin: 'browser', sourceUrl: url.href });
      assetId = asset.id;
    } finally {
      await rm(temporary, { force: true });
    }
  }

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const board = await store.readBoard();
    const needed = screenshot === null ? 1 : 2;
    if (board.nodes.length + needed > MAX_BOARD_NODES) {
      throw new XuemintError('INVALID_ARGS', `The Canvas already has ${MAX_BOARD_NODES} nodes.`, { limit: MAX_BOARD_NODES });
    }
    const at = placeBoard(board);
    const linkId = newId('nod');
    const nodes: Board['nodes'] = [
      ...board.nodes,
      { id: linkId, kind: 'link' as const, x: at.x, y: at.y, w: 280, h: 160, url: url.href, title, description: '' },
    ];
    const edges: Board['edges'] = [...board.edges];
    if (screenshot !== null && assetId !== null) {
      const assetNodeId = newId('nod');
      nodes.push({
        id: assetNodeId,
        kind: 'asset',
        x: at.x + 320,
        y: at.y,
        w: 300,
        h: 190,
        assetId,
        caption: title,
      });
      if (edges.length < MAX_BOARD_EDGES) {
        edges.push({ id: newId('edg'), from: linkId, to: assetNodeId, label: 'screenshot' });
      }
    }
    try {
      const saved = await store.saveBoard({ ...board, nodes, edges }, board.revision);
      return { board: saved, linkNodeId: linkId, assetId };
    } catch (error) {
      if (!isStale(error) || attempt === 2) throw error;
    }
  }
  throw new XuemintError('STALE_REVISION', 'The Canvas kept changing; try saving the reference again.');
}
