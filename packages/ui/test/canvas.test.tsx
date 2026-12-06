// @vitest-environment jsdom
import './setup.js';
import { expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createBoard, type Board } from '@xuemint/schema';
import { createEditorStore } from '../src/store/editor.js';
import { CanvasWorkspace } from '../src/canvas/CanvasWorkspace.js';
import { StudioError, type StudioApi } from '../src/api/client.js';
import { makeProject } from './project-fixtures.js';

it('marks an asset node whose media left the project', async () => {
  const board = createBoard();
  board.nodes.push({ id: 'nod_lost', kind: 'asset', x: 10, y: 10, w: 240, h: 160, assetId: 'ast_gone', caption: 'Lost take' });
  const client = { get: async () => board, put: async () => board, del: async () => undefined, sse: () => () => {} } as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project: makeProject() });
  render(<CanvasWorkspace store={store} dir="trip" onInsertAsset={() => {}} />);
  expect(await screen.findByText('Missing media')).toBeInTheDocument();
  expect(screen.getByText('The media file is no longer in this project.')).toBeInTheDocument();
});

it('loads an empty board, adds a note and autosaves it', async () => {
  let saved: unknown = null;
  const client = {
    get: async () => createBoard(),
    put: async (_path: string, body: unknown) => {
      saved = body;
      const document = (body as { board: ReturnType<typeof createBoard> }).board;
      return { ...document, revision: document.revision + 1, updatedAt: new Date().toISOString() };
    },
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project: makeProject() });
  render(<CanvasWorkspace store={store} dir="trip" onInsertAsset={() => {}} />);
  expect(await screen.findByText('Start with a thought')).toBeInTheDocument();
  await userEvent.setup().click(screen.getAllByRole('button', { name: 'Add note' })[0]!);
  expect(await screen.findByText('New note')).toBeInTheDocument();
  await waitFor(() => expect(saved).not.toBeNull(), { timeout: 2500 });
  const body = saved as { board: { nodes: Array<{ kind: string }> }; baseRevision: number };
  expect(body.baseRevision).toBe(0);
  expect(body.board.nodes[0]?.kind).toBe('note');
});
it('adds a chosen project asset to the canvas', async () => {
  const board = createBoard();
  const client = { get: async () => board, put: async (_path: string, body: unknown) => ({ ...(body as { board: typeof board }).board, revision: 1 }), del: async () => undefined, sse: () => () => {} } as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project: makeProject() });
  render(<CanvasWorkspace store={store} dir="trip" onInsertAsset={() => {}} />);
  const user = userEvent.setup();
  await screen.findByText('Start with a thought');
  await user.click(screen.getByRole('button', { name: 'Add media' }));
  await user.click(await screen.findByRole('button', { name: /add ast_v\.mp4 to canvas/i }));
  expect(await screen.findByText('ast_v.mp4')).toBeInTheDocument();
  expect(screen.queryByRole('dialog', { name: /add media to the canvas/i })).not.toBeInTheDocument();
});

it('adds media handed over from the media workspace once', async () => {
  const board = createBoard();
  const client = { get: async () => board, put: async (_path: string, body: unknown) => ({ ...(body as { board: typeof board }).board, revision: 1 }), del: async () => undefined, sse: () => () => {} } as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project: makeProject() });
  const used = vi.fn();
  render(<CanvasWorkspace store={store} dir="trip" seed={{ assetId: 'ast_v', token: 7 }} onSeedUsed={used} onInsertAsset={() => {}} />);
  expect(await screen.findByText('ast_v.mp4')).toBeInTheDocument();
  expect(screen.getAllByRole('group', { name: /asset node/i })).toHaveLength(1);
  expect(used).toHaveBeenCalled();
});

it('keeps undo history after dragging a node', async () => {
 const board = createBoard();
 board.nodes.push({ id: 'nod_note', kind: 'note', x: 30, y: 30, w: 240, h: 160, text: 'Move me', color: 'neutral' });
 const client = { get: async () => board, put: async () => board, del: async () => undefined, sse: () => () => {} } as StudioApi;
 const store = createEditorStore(client);
 store.setState({ status: 'ready', project: makeProject() });
 render(<CanvasWorkspace store={store} dir="trip" onInsertAsset={() => {}} />);
 const node = await screen.findByRole('group', { name: /note node/i });
 const stage = document.querySelector('.canvas-stage');
 expect(stage).not.toBeNull();
 fireEvent.pointerDown(node, { button: 0, clientX: 40, clientY: 40, pointerId: 1 });
 fireEvent.pointerMove(stage!, { clientX: 90, clientY: 80, pointerId: 1 });
 fireEvent.pointerMove(stage!, { clientX: 140, clientY: 120, pointerId: 1 });
 fireEvent.pointerUp(stage!, { clientX: 140, clientY: 120, pointerId: 1 });
 await waitFor(() => expect(node.style.left).toBe('130px'));
 await userEvent.setup().click(screen.getByRole('button', { name: 'Undo board' }));
 await waitFor(() => expect(node.style.left).toBe('30px'));
 });

 it('keeps undo history after resizing a node', async () => {
 const board = createBoard();
 board.nodes.push({ id: 'nod_note', kind: 'note', x: 30, y: 30, w: 240, h: 160, text: 'Resize me', color: 'neutral' });
 const client = { get: async () => board, put: async () => board, del: async () => undefined, sse: () => () => {} } as StudioApi;
 const store = createEditorStore(client);
 store.setState({ status: 'ready', project: makeProject() });
 render(<CanvasWorkspace store={store} dir="trip" onInsertAsset={() => {}} />);
 const node = await screen.findByRole('group', { name: /note node/i });
 const handle = node.querySelector('.canvas-node__resize');
 const stage = document.querySelector('.canvas-stage');
 expect(handle).not.toBeNull();
 expect(stage).not.toBeNull();
 fireEvent.pointerDown(handle!, { button: 0, clientX: 250, clientY: 180, pointerId: 1 });
 fireEvent.pointerMove(stage!, { clientX: 290, clientY: 200, pointerId: 1 });
 fireEvent.pointerUp(stage!, { clientX: 290, clientY: 200, pointerId: 1 });
 await waitFor(() => expect(node.style.width).toBe('280px'));
 await userEvent.setup().click(screen.getByRole('button', { name: 'Undo board' }));
 await waitFor(() => expect(node.style.width).toBe('240px'));
 });

it('reopens the saved board', async () => {
  let current = createBoard();
  const client = {
    get: async () => current,
    put: async (_path: string, body: unknown) => {
      const document = (body as { board: typeof current }).board;
      current = { ...document, revision: document.revision + 1, updatedAt: new Date().toISOString() };
      return current;
    },
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project: makeProject() });
  const view = render(<CanvasWorkspace store={store} dir="trip" onInsertAsset={() => {}} />);
  const user = userEvent.setup();
  await screen.findByText('Start with a thought');
  await user.click(screen.getAllByRole('button', { name: 'Add note' })[0]!);
  await waitFor(() => expect(current.nodes).toHaveLength(1), { timeout: 2500 });
  view.unmount();
  render(<CanvasWorkspace store={store} dir="trip" onInsertAsset={() => {}} />);
  expect(await screen.findByText('New note')).toBeInTheDocument();
});

it('shows a conflict and reloads the newer board', async () => {
  const older = createBoard();
  const newer = createBoard();
  newer.nodes.push({ id: 'nod_other', kind: 'note', x: 20, y: 20, w: 240, h: 160, text: 'From the other window', color: 'blue' });
  let reads = 0;
  const client = {
    get: async () => { reads += 1; return reads === 1 ? older : newer; },
    put: async () => { throw new StudioError('STALE_REVISION', 'The board changed.', 409); },
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project: makeProject() });
  render(<CanvasWorkspace store={store} dir="trip" onInsertAsset={() => {}} />);
  const user = userEvent.setup();
  await screen.findByText('Start with a thought');
  await user.click(screen.getAllByRole('button', { name: 'Add note' })[0]!);
  expect(await screen.findByText(/changed in another window/i, {}, { timeout: 2500 })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Reload' }));
  expect(await screen.findByText('From the other window')).toBeInTheDocument();
});

it('renders two hundred nodes', async () => {
  const board = createBoard();
  for (let index = 0; index < 200; index += 1) {
    board.nodes.push({ id: `nod_${index}`, kind: 'note', x: (index % 20) * 200, y: Math.floor(index / 20) * 160, w: 180, h: 120, text: `Note ${index}`, color: 'neutral' });
  }
  const client = { get: async () => board, put: async () => board, del: async () => undefined, sse: () => () => {} } as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project: makeProject() });
  render(<CanvasWorkspace store={store} dir="trip" onInsertAsset={() => {}} />);
  await waitFor(() => expect(screen.getAllByRole('group', { name: /note node/i })).toHaveLength(200));
  cleanup();
});
it('confirms and completes an image generation node', async () => {
  let board = createBoard();
  let onTask: ((event: unknown) => void) | null = null;
  let posted: { path: string; body: unknown } | null = null;
  const generated = { id: 'ast_img', kind: 'image', path: 'assets/generated.png', duration: 0, width: 1024, height: 1024, hasAudio: false };
  const project = makeProject();
  const client = {
    get: async (path: string) => path.endsWith('/board') ? board : { project: { ...project, assets: [...project.assets, generated] }, history: [] },
    put: async (_path: string, body: unknown) => {
      const document = (body as { board: typeof board }).board;
      board = { ...document, revision: document.revision + 1, updatedAt: new Date().toISOString() };
      return board;
    },
    post: async (path: string, body: unknown) => { posted = { path, body }; return { taskId: 'tsk_img' }; },
    del: async () => undefined,
    sse: (_path: string, callback: (event: unknown) => void) => { onTask = callback; return () => {}; },
  } as unknown as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project });
  render(<CanvasWorkspace store={store} dir="trip" onInsertAsset={() => {}} />);
  const user = userEvent.setup();
  await screen.findByText('Start with a thought');
  await user.click(screen.getByRole('button', { name: 'Generate image' }));
  const imageDialog = await screen.findByRole('dialog', { name: 'Generate an image' });
  await user.type(within(imageDialog).getByLabelText('Image prompt'), 'A lighthouse at dusk');
  const submit = within(imageDialog).getByRole('button', { name: 'Generate image' });
  expect(submit).toBeDisabled();
  await user.click(screen.getByLabelText('Confirm image cost'));
  await user.click(submit);
  expect(posted).toMatchObject({ path: 'api/projects/trip/generate/image', body: { prompt: 'A lighthouse at dusk', count: 1, confirm: true } });
  expect(await screen.findByText('Not generated')).toBeInTheDocument();
  await act(async () => { onTask!({ type: 'done', taskId: 'tsk_img', result: { assets: [generated] } }); });
  const node = screen.getByRole('group', { name: /image node/i });
  await waitFor(() => expect(node.querySelector('img')?.getAttribute('src')).toContain('ast_img'));
  expect(screen.queryByText('Not generated')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Add to timeline' })).toBeEnabled();
});

it('cancels an image generation job from the canvas', async () => {
  const board = createBoard();
  let onTask: ((event: unknown) => void) | null = null;
  let cancelled: string | null = null;
  const client = {
    get: async () => board,
    put: async (_path: string, body: unknown) => ({ ...(body as { board: typeof board }).board, revision: 1 }),
    post: async () => ({ taskId: 'tsk_stop' }),
    del: async (path: string) => { cancelled = path; },
    sse: (_path: string, callback: (event: unknown) => void) => { onTask = callback; return () => {}; },
  } as unknown as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project: makeProject() });
  render(<CanvasWorkspace store={store} dir="trip" onInsertAsset={() => {}} />);
  const user = userEvent.setup();
  await screen.findByText('Start with a thought');
  await user.click(screen.getByRole('button', { name: 'Generate image' }));
  const dialog = await screen.findByRole('dialog', { name: 'Generate an image' });
  await user.type(within(dialog).getByLabelText('Image prompt'), 'A quiet street');
  await user.click(within(dialog).getByLabelText('Confirm image cost'));
  await user.click(within(dialog).getByRole('button', { name: 'Generate image' }));
  await user.click(await screen.findByRole('button', { name: 'Cancel generation' }));
  expect(cancelled).toBe('api/tasks/tsk_stop');
  await act(async () => { onTask!({ type: 'cancelled', taskId: 'tsk_stop' }); });
  expect(await screen.findByText('Generation cancelled.')).toBeInTheDocument();
  expect(screen.getByText('Not generated')).toBeInTheDocument();
});

it('renders a voice node after a confirmed voice-over', async () => {
  const board = createBoard();
  let posted: { path: string; body: unknown } | null = null;
  const generated = { id: 'ast_voice', kind: 'audio', path: 'assets/voice.mp3', duration: 3, width: 0, height: 0, hasAudio: true };
  const project = makeProject();
  const client = {
    get: async (path: string) => path.endsWith('/board') ? board : { project: { ...project, assets: [...project.assets, generated] }, history: [] },
    put: async (_path: string, body: unknown) => ({ ...(body as { board: typeof board }).board, revision: 1 }),
    post: async (path: string, body: unknown) => { posted = { path, body }; return { asset: generated }; },
    del: async () => undefined,
    sse: () => () => {},
  } as unknown as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project });
  render(<CanvasWorkspace store={store} dir="trip" onInsertAsset={() => {}} />);
  const user = userEvent.setup();
  await screen.findByText('Start with a thought');
  await user.click(screen.getByRole('button', { name: 'Generate voice' }));
  const voiceDialog = await screen.findByRole('dialog', { name: 'Generate a voice-over' });
  await user.type(within(voiceDialog).getByLabelText('Voice text'), 'The tide turns at midnight.');
  const submit = within(voiceDialog).getByRole('button', { name: 'Generate voice-over' });
  expect(submit).toBeDisabled();
  await user.click(screen.getByLabelText('Confirm voice cost'));
  await user.click(submit);
  expect(posted).toMatchObject({ path: 'api/projects/trip/generate/voice', body: { text: 'The tide turns at midnight.', voice: 'alloy', confirm: true } });
  const node = await screen.findByRole('group', { name: /voice node/i });
  expect(within(node).getByText('assets/voice.mp3')).toBeInTheDocument();
});

it('sends an asset node to the timeline', async () => {
  const board = createBoard();
  board.nodes.push({ id: 'nod_asset', kind: 'asset', x: 30, y: 30, w: 240, h: 160, assetId: 'ast_v', caption: 'Take one' });
  const client = { get: async () => board, put: async () => board, del: async () => undefined, sse: () => () => {} } as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project: makeProject() });
  const inserted = vi.fn();
  render(<CanvasWorkspace store={store} dir="trip" onInsertAsset={inserted} />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole('group', { name: /asset node/i }));
  await user.click(screen.getByRole('button', { name: 'Add to timeline' }));
  expect(inserted).toHaveBeenCalledWith(expect.objectContaining({ id: 'ast_v' }));
});

it('edits a note in place on double click and saves on Enter', async () => {
  const board = createBoard();
  board.nodes.push({ id: 'nod_note', kind: 'note', x: 30, y: 30, w: 240, h: 160, text: 'Old words', color: 'neutral' });
  let saved: { board: { nodes: Array<{ text: string }> } } | null = null;
  const client = {
    get: async () => board,
    put: async (_path: string, body: unknown) => {
      saved = body as { board: { nodes: Array<{ text: string }> } };
      return { ...saved.board, revision: 1, updatedAt: new Date().toISOString() };
    },
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project: makeProject() });
  render(<CanvasWorkspace store={store} dir="trip" onInsertAsset={() => {}} />);
  const user = userEvent.setup();
  const node = await screen.findByRole('group', { name: /note node/i });
  fireEvent.doubleClick(node);
  const editor = await screen.findByRole('textbox', { name: 'Edit note text' });
  expect(editor).toHaveValue('Old words');
  await user.clear(editor);
  await user.type(editor, 'New words{Enter}');
  expect(screen.queryByRole('textbox', { name: 'Edit note text' })).not.toBeInTheDocument();
  expect(within(node).getByText('New words')).toBeInTheDocument();
  await waitFor(() => expect(saved?.board.nodes[0]?.text).toBe('New words'), { timeout: 2500 });
});

it('lets the empty-state buttons keep their click instead of panning the board', async () => {
  const client = { get: async () => createBoard(), put: async () => createBoard(), del: async () => undefined, sse: () => () => {} } as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project: makeProject() });
  render(<CanvasWorkspace store={store} dir="trip" onInsertAsset={() => {}} />);
  await screen.findByText('Start with a thought');
  const stage = document.querySelector<HTMLElement>('.canvas-stage');
  expect(stage).not.toBeNull();
  const capture = vi.fn();
  stage!.setPointerCapture = capture;

  // A press on the overlay button must not hand the pointer to the stage,
  // because that retargets pointerup and swallows the button's click.
  fireEvent.pointerDown(screen.getAllByRole('button', { name: 'Add shot' })[0]!, { button: 0, pointerId: 1 });
  expect(capture).not.toHaveBeenCalled();

  // The open board still pans when the background itself is pressed.
  fireEvent.pointerDown(stage!, { button: 0, pointerId: 2 });
  expect(capture).toHaveBeenCalledWith(2);
});

it('leaves the note untouched when an in-place edit is escaped', async () => {
  const board = createBoard();
  board.nodes.push({ id: 'nod_note', kind: 'note', x: 30, y: 30, w: 240, h: 160, text: 'Keep me', color: 'neutral' });
  const client = { get: async () => board, put: async () => board, del: async () => undefined, sse: () => () => {} } as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project: makeProject() });
  render(<CanvasWorkspace store={store} dir="trip" onInsertAsset={() => {}} />);
  const user = userEvent.setup();
  const node = await screen.findByRole('group', { name: /note node/i });
  fireEvent.doubleClick(node);
  const editor = await screen.findByRole('textbox', { name: 'Edit note text' });
  await user.clear(editor);
  await user.type(editor, 'Discarded{Escape}');
  expect(screen.queryByRole('textbox', { name: 'Edit note text' })).not.toBeInTheDocument();
  expect(within(node).getByText('Keep me')).toBeInTheDocument();
});
it('attaches project media to a shot from the card', async () => {
  const board = createBoard();
  board.nodes.push({ id: 'nod_shot', kind: 'shot', x: 20, y: 20, w: 280, h: 240, title: 'Opening', description: '', status: 'idea', assetId: null });
  const saved: { current: Board | null } = { current: null };
  const client = {
    get: async () => board,
    put: async (_path: string, body: unknown) => {
      saved.current = (body as { board: Board }).board;
      return { ...saved.current, revision: saved.current.revision + 1, updatedAt: new Date().toISOString() };
    },
    del: async () => undefined,
    sse: () => () => {},
  } as unknown as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project: makeProject() });
  render(<CanvasWorkspace store={store} dir="trip" onInsertAsset={() => {}} />);
  const user = userEvent.setup();
  const shot = await screen.findByRole('group', { name: /shot node/i });
  expect(within(shot).getByText('No image yet')).toBeInTheDocument();

  await user.click(within(shot).getByRole('button', { name: 'Attach image to shot' }));
  const picker = await screen.findByRole('dialog', { name: 'Attach media to shot' });
  await user.click(within(picker).getByRole('button', { name: /attach ast_v\.mp4 to shot/i }));

  await waitFor(() => expect(shot.querySelector('img')?.getAttribute('src')).toContain('ast_v'));
  await waitFor(() => expect(saved.current?.nodes[0]).toMatchObject({ assetId: 'ast_v' }), { timeout: 2500 });
  expect(screen.queryByRole('dialog', { name: 'Attach media to shot' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Clear image' })).toBeInTheDocument();
});

it('generates an image straight onto a shot', async () => {
  let board = createBoard();
  board.nodes.push({ id: 'nod_shot', kind: 'shot', x: 20, y: 20, w: 280, h: 240, title: 'Harbour', description: 'Harbour at dawn', status: 'idea', assetId: null });
  let onTask: ((event: unknown) => void) | null = null;
  let posted: { path: string; body: unknown } | null = null;
  const generated = { id: 'ast_shot_img', kind: 'image', path: 'assets/shot.png', duration: 0, width: 1024, height: 1024, hasAudio: false };
  const project = makeProject();
  const client = {
    get: async (path: string) => path.endsWith('/board') ? board : { project: { ...project, assets: [...project.assets, generated] }, history: [] },
    put: async (_path: string, body: unknown) => {
      const document = (body as { board: typeof board }).board;
      board = { ...document, revision: document.revision + 1, updatedAt: new Date().toISOString() };
      return board;
    },
    post: async (path: string, body: unknown) => { posted = { path, body }; return { taskId: 'tsk_shot' }; },
    del: async () => undefined,
    sse: (_path: string, callback: (event: unknown) => void) => { onTask = callback; return () => {}; },
  } as unknown as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project });
  render(<CanvasWorkspace store={store} dir="trip" onInsertAsset={() => {}} />);
  const user = userEvent.setup();
  const shot = await screen.findByRole('group', { name: /shot node/i });

  await user.click(within(shot).getByRole('button', { name: 'Generate image for shot' }));
  const dialog = await screen.findByRole('dialog', { name: 'Generate an image' });
  expect(within(dialog).getByLabelText('Image prompt')).toHaveValue('Harbour at dawn');
  await user.click(within(dialog).getByLabelText('Confirm image cost'));
  await user.click(within(dialog).getByRole('button', { name: 'Generate image' }));
  expect(posted).toMatchObject({ path: 'api/projects/trip/generate/image', body: { prompt: 'Harbour at dawn' } });

  await act(async () => { onTask!({ type: 'done', taskId: 'tsk_shot', result: { assets: [generated] } }); });
  await waitFor(() => expect(shot.querySelector('img')?.getAttribute('src')).toContain('ast_shot_img'));
  expect(screen.queryByRole('group', { name: /image node/i })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Add to timeline' })).toBeEnabled();
});

it('drops a picture from the canvas media panel onto a shot', async () => {
  const board = createBoard();
  board.nodes.push({ id: 'nod_shot', kind: 'shot', x: 20, y: 20, w: 280, h: 240, title: 'Opening', description: '', status: 'idea', assetId: null });
  const saved: { current: Board | null } = { current: null };
  const client = {
    get: async () => board,
    put: async (_path: string, body: unknown) => {
      saved.current = (body as { board: Board }).board;
      return { ...saved.current, revision: saved.current.revision + 1, updatedAt: new Date().toISOString() };
    },
    del: async () => undefined,
    sse: () => () => {},
  } as unknown as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project: makeProject() });
  render(<CanvasWorkspace store={store} dir="trip" onInsertAsset={() => {}} />);
  const user = userEvent.setup();
  const shot = await screen.findByRole('group', { name: /shot node/i });

  await user.click(screen.getByRole('tab', { name: 'Media' }));
  const item = await screen.findByRole('button', { name: /^ast_v\.mp4/ });
  expect(item).toHaveAttribute('draggable', 'true');

  const data = {
    types: ['application/x-xuemint-asset+video'],
    getData: (type: string) => type === 'application/x-xuemint-asset+video' ? 'ast_v' : 'xuemint:ast_v',
    setData: () => undefined,
    dropEffect: 'none',
    effectAllowed: 'copy',
  } as unknown as DataTransfer;

  fireEvent.dragOver(shot, { dataTransfer: data });
  expect(shot.className).toContain('canvas-node--drop');

  fireEvent.drop(shot, { dataTransfer: data });

  await waitFor(() => expect(shot.querySelector('img')?.getAttribute('src')).toContain('ast_v'));
  await waitFor(() => expect(saved.current?.nodes[0]).toMatchObject({ assetId: 'ast_v' }), { timeout: 2500 });
  expect(shot.className).not.toContain('canvas-node--drop');
});

it('drops a picture onto an image node to replace its picture', async () => {
  const oldAsset = { id: 'ast_old', kind: 'image', path: 'assets/old.png', duration: 0, width: 1024, height: 1024, hasAudio: false };
  const board = createBoard();
  board.nodes.push({ id: 'nod_img', kind: 'image', x: 20, y: 20, w: 280, h: 220, prompt: 'Old frame', size: '1024x1024', assetId: 'ast_old', caption: 'Old frame' });
  const saved: { current: Board | null } = { current: null };
  const client = {
    get: async () => board,
    put: async (_path: string, body: unknown) => {
      saved.current = (body as { board: Board }).board;
      return { ...saved.current, revision: saved.current.revision + 1, updatedAt: new Date().toISOString() };
    },
    del: async () => undefined,
    sse: () => () => {},
  } as unknown as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project: makeProject({ assets: [...makeProject().assets, oldAsset] }) });
  render(<CanvasWorkspace store={store} dir="trip" onInsertAsset={() => {}} />);
  const user = userEvent.setup();
  const image = await screen.findByRole('group', { name: /image node/i });
  expect(image.querySelector('img')?.getAttribute('src')).toContain('ast_old');

  await user.click(screen.getByRole('tab', { name: 'Media' }));
  await screen.findByRole('button', { name: /^ast_v\.mp4/ });
  const data = {
    types: ['application/x-xuemint-asset+video'],
    getData: (type: string) => type === 'application/x-xuemint-asset+video' ? 'ast_v' : 'xuemint:ast_v',
    setData: () => undefined,
    dropEffect: 'none',
    effectAllowed: 'copy',
  } as unknown as DataTransfer;

  fireEvent.dragOver(image, { dataTransfer: data });
  expect(image.className).toContain('canvas-node--drop');
  fireEvent.drop(image, { dataTransfer: data });

  await waitFor(() => expect(image.querySelector('img')?.getAttribute('src')).toContain('/ast_v/'));
  await waitFor(() => expect(saved.current?.nodes[0]).toMatchObject({ assetId: 'ast_v', prompt: 'Old frame' }), { timeout: 2500 });
  expect(image.className).not.toContain('canvas-node--drop');
});
