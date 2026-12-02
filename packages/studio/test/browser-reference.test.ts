import { afterEach, expect, it } from 'vitest';
import { boot, call, createProject, stop, type Boot } from './helpers.js';

let target: Boot | undefined;

afterEach(async () => {
  if (target !== undefined) await stop(target);
  target = undefined;
});

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

it('saves a reference link and its screenshot onto the Canvas', async () => {
  target = await boot();
  await createProject(target);
  const saved = await call(target, 'POST', 'api/projects/trip/browser/reference', {
    url: 'https://example.com/research?q=light',
    title: '  Light   study  ',
    screenshot: PNG,
  });
  expect(saved.status).toBe(201);
  expect(saved.body.board.revision).toBe(1);
  expect(saved.body.board.nodes).toHaveLength(2);
  const link = saved.body.board.nodes.find((node: { kind: string }) => node.kind === 'link');
  expect(link).toMatchObject({ url: 'https://example.com/research?q=light', title: 'Light study' });
  const assetNode = saved.body.board.nodes.find((node: { kind: string }) => node.kind === 'asset');
  expect(assetNode.assetId).toBe(saved.body.assetId);
  expect(saved.body.board.edges[0]).toMatchObject({ from: link.id, to: assetNode.id, label: 'screenshot' });

  const project = await call(target, 'GET', 'api/projects/trip');
  const asset = project.body.project.assets.find((item: { id: string }) => item.id === saved.body.assetId);
  expect(asset).toMatchObject({ origin: 'browser', sourceUrl: 'https://example.com/research?q=light' });

  const plain = await call(target, 'POST', 'api/projects/trip/browser/reference', { url: 'https://example.org/' });
  expect(plain.status).toBe(201);
  expect(plain.body.board.revision).toBe(2);
  expect(plain.body.board.nodes).toHaveLength(3);
  expect(plain.body.board.nodes.at(-1)).toMatchObject({ kind: 'link', title: 'example.org' });
});

it('refuses unsafe addresses and images', async () => {
  target = await boot();
  await createProject(target);

  const script = await call(target, 'POST', 'api/projects/trip/browser/reference', { url: 'javascript:alert(1)' });
  expect(script.status).toBe(400);
  expect(script.body.error.code).toBe('INVALID_ARGS');

  const credentials = await call(target, 'POST', 'api/projects/trip/browser/reference', { url: 'https://user:secret@example.com/' });
  expect(credentials.status).toBe(400);

  const badImage = await call(target, 'POST', 'api/projects/trip/browser/reference', {
    url: 'https://example.com/',
    screenshot: 'data:image/png;base64,aGVsbG8gd29ybGQh',
  });
  expect(badImage.status).toBe(400);
  expect(badImage.body.error.message).toMatch(/not a PNG/i);

  const svg = await call(target, 'POST', 'api/projects/trip/browser/reference', {
    url: 'https://example.com/',
    screenshot: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
  });
  expect(svg.status).toBe(400);

  const board = await call(target, 'GET', 'api/projects/trip/board');
  expect(board.body.nodes).toHaveLength(0);
});

it('does not add a reference to a full board', async () => {
  target = await boot();
  await createProject(target);
  const empty = await call(target, 'GET', 'api/projects/trip/board');
  const nodes = Array.from({ length: 500 }, (_, index) => ({
    id: `nod_${index}`,
    kind: 'note',
    x: 10,
    y: 10,
    w: 240,
    h: 160,
    text: 'Full',
    color: 'neutral',
  }));
  await call(target, 'PUT', 'api/projects/trip/board', { board: { ...empty.body, nodes }, baseRevision: 0 });
  const saved = await call(target, 'POST', 'api/projects/trip/browser/reference', { url: 'https://example.com/' });
  expect(saved.status).toBe(400);
  expect(saved.body.error.message).toMatch(/500 nodes/);
});
