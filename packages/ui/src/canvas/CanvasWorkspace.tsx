import { useEffect, useRef, useState } from 'react';
import type {
  ChangeEvent as ReactChangeEvent,
  DragEvent as ReactDragEvent,
  FocusEvent as ReactFocusEvent,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from 'react';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import { newId, type Asset, type Board, type BoardEdge, type BoardNode } from '@xuemint/schema';
import { describeError } from '../api/client.js';
import { Button } from '../components/Button.js';
import { Icon } from '../components/Icon.js';
import { useT } from '../i18n/index.js';
import { ASSET_DRAG_TEXT, assetDragType, draggedAssetId, draggedAssetKind } from '../media/asset-drag.js';
import type { EditorState } from '../store/editor.js';
import { useTask } from '../tasks/useTask.js';
import { addEdge, addNode, editNode, moveNode, nodeCenter, removeEdge, removeNode, resizeNode } from './board-ops.js';

type Selection = { kind: 'node' | 'edge'; id: string } | null;
type Viewport = { x: number; y: number; zoom: number };
type Drag = { id: string; board: Board; startX: number; startY: number; x: number; y: number; moved: boolean };
type Resize = { id: string; board: Board; startX: number; startY: number; w: number; h: number; moved: boolean };
type Pan = { startX: number; startY: number; x: number; y: number };

/** The one field each card kind edits in place on double-click. */
const EDIT_FIELDS = { note: 'text', asset: 'caption', image: 'caption', voice: 'caption', link: 'title', shot: 'title' } as const;

const KIND_LABELS = {
  note: 'canvas.kindNote',
  asset: 'canvas.kindAsset',
  link: 'canvas.kindLink',
  shot: 'canvas.kindShot',
  image: 'canvas.kindImage',
  voice: 'canvas.kindVoice',
} as const;

const STATUS_LABELS = {
  idea: 'canvas.statusIdea',
  ready: 'canvas.statusReady',
  shot: 'canvas.statusShot',
  done: 'canvas.statusDone',
} as const;

const COLOR_LABELS = {
  neutral: 'canvas.colorNeutral',
  amber: 'canvas.colorAmber',
  blue: 'canvas.colorBlue',
  green: 'canvas.colorGreen',
  rose: 'canvas.colorRose',
} as const;

function primaryText(node: BoardNode): string {
  switch (node.kind) {
    case 'note': return node.text;
    case 'link':
    case 'shot': return node.title;
    default: return node.caption;
  }
}

export function CanvasWorkspace({
  store,
  dir,
  seed,
  onSeedUsed,
  onInsertAsset,
}: {
  store: StoreApi<EditorState>;
  dir: string;
  /** A media asset handed over from the Media workspace, added once after the board opens. */
  seed?: { assetId: string; token: number } | null;
  onSeedUsed?: () => void;
  onInsertAsset: (asset: Asset) => void;
}) {
  const project = useStore(store, (state) => state.project);
  const t = useT();
  const [board, setBoard] = useState<Board | null>(null);
  const [selected, setSelected] = useState<Selection>(null);
  const [editing, setEditing] = useState<{ id: string; value: string } | null>(null);
  const [wiring, setWiring] = useState(false);
  const [wireFrom, setWireFrom] = useState<string | null>(null);
  const [viewport, setViewport] = useState<Viewport>({ x: 40, y: 40, zoom: 1 });
  const [past, setPast] = useState<Board[]>([]);
  const [future, setFuture] = useState<Board[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  const [picking, setPicking] = useState(false);
  const [pickTarget, setPickTarget] = useState<string | null>(null);
  const [generating, setGenerating] = useState<'image' | 'voice' | null>(null);
  const [generationTarget, setGenerationTarget] = useState<string | null>(null);
  const [dropNode, setDropNode] = useState<string | null>(null);
  const [panel, setPanel] = useState<'inspector' | 'media'>('inspector');
  const [prompt, setPrompt] = useState('');
  const [imageSize, setImageSize] = useState<'1024x1024' | '1024x1536' | '1536x1024'>('1024x1024');
  const [speech, setSpeech] = useState('');
  const [voice, setVoice] = useState('alloy');
  const [costConfirmed, setCostConfirmed] = useState(false);
  const [job, setJob] = useState<{ nodeId: string; kind: 'image' | 'voice'; message: string } | null>(null);
  const task = useTask(store);
  const stage = useRef<HTMLDivElement | null>(null);
  const drag = useRef<Drag | null>(null);
  const resize = useRef<Resize | null>(null);
  const pan = useRef<Pan | null>(null);
  const dirty = useRef(false);
  const savingRef = useRef(false);
  const boardRef = useRef<Board | null>(null);
  const editingRef = useRef<{ id: string; value: string } | null>(null);
  const lastSeed = useRef(0);
  const pendingGeneration = useRef<{ nodeId: string; kind: 'image' | 'voice'; shot: boolean } | null>(null);

  useEffect(() => {
    boardRef.current = board;
  }, [board]);

  useEffect(() => {
    let live = true;
    store.getState().client
      .get<Board>(`api/projects/${encodeURIComponent(dir)}/board`)
      .then((next) => {
        if (!live) return;
        dirty.current = false;
        setBoard(next);
      })
      .catch((failure: unknown) => {
        if (live) setError(describeError(failure));
      });
    return () => {
      live = false;
    };
  }, [store, dir]);

  useEffect(() => {
    if (board === null || !dirty.current) return;
    const timer = window.setTimeout(() => void save(board), 650);
    return () => window.clearTimeout(timer);
  }, [board]);

  /* An agent can change the board from chat or MCP; pick that up while nobody is editing here. */
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.hidden || dirty.current || editingRef.current !== null) return;
      if (drag.current !== null || resize.current !== null || pan.current !== null) return;
      void store.getState().client
        .get<Board>(`api/projects/${encodeURIComponent(dir)}/board`)
        .then((next) => {
          const current = boardRef.current;
          if (current === null || next.revision <= current.revision || dirty.current) return;
          boardRef.current = next;
          setBoard(next);
          setPast([]);
          setFuture([]);
          setSelected(null);
        })
        .catch(() => undefined);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [store, dir]);

  async function save(next: Board): Promise<void> {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    const snapshot = JSON.stringify(next);
    try {
      const saved = await store.getState().client.put<Board>(`api/projects/${encodeURIComponent(dir)}/board`, {
        board: next,
        baseRevision: next.revision,
      });
      setConflict(false);
      setError(null);
      setBoard((current) => {
        if (current === null) return current;
        if (JSON.stringify(current) === snapshot) dirty.current = false;
        return { ...current, revision: saved.revision, updatedAt: saved.updatedAt };
      });
    } catch (failure) {
      const code = (failure as { code?: string }).code;
      if (code === 'STALE_REVISION') setConflict(true);
      else setError(describeError(failure));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  function reload(): void {
    setConflict(false);
    setError(null);
    void store.getState().client.get<Board>(`api/projects/${encodeURIComponent(dir)}/board`).then((next) => {
      dirty.current = false;
      setBoard(next);
      setPast([]);
      setFuture([]);
    });
  }

  function apply(next: Board, remember = true): void {
    const current = boardRef.current;
    if (current === null) return;
    if (remember) setPast((items) => [...items.slice(-49), current]);
    setFuture([]);
    dirty.current = true;
    boardRef.current = next;
    setBoard(next);
  }

  function mutate(change: (current: Board) => Board): void {
    const current = boardRef.current;
    if (current === null) return;
    apply(change(current));
  }

  function undo(): void {
    const previous = past[past.length - 1];
    if (previous === undefined || board === null) return;
    setPast(past.slice(0, -1));
    setFuture([board, ...future].slice(0, 50));
    dirty.current = true;
    setBoard(previous);
    setSelected(null);
  }

  function redo(): void {
    const next = future[0];
    if (next === undefined || board === null) return;
    setFuture(future.slice(1));
    setPast([...past.slice(-49), board]);
    dirty.current = true;
    setBoard(next);
    setSelected(null);
  }

  function place(): { x: number; y: number } {
    const width = stage.current?.clientWidth ?? 900;
    const height = stage.current?.clientHeight ?? 600;
    return {
      x: Math.round((width / 2 - viewport.x) / viewport.zoom - 130),
      y: Math.round((height / 2 - viewport.y) / viewport.zoom - 90),
    };
  }

  function createNote(): void {
    const at = place();
    mutate((current) => addNode(current, { id: newId('nod'), kind: 'note', ...at, w: 260, h: 180, text: 'New note', color: 'amber' }));
  }

  function createLink(): void {
    const at = place();
    mutate((current) => addNode(current, { id: newId('nod'), kind: 'link', ...at, w: 260, h: 160, url: 'https://example.com', title: 'New link', description: '' }));
  }

  function createShot(): void {
    const at = place();
    mutate((current) => addNode(current, { id: newId('nod'), kind: 'shot', ...at, w: 280, h: 240, title: 'New shot', description: '', status: 'idea', assetId: null }));
  }

  function addAssetNode(asset: Asset): void {
    const at = place();
    const id = newId('nod');
    mutate((current) => addNode(current, { id, kind: 'asset', ...at, w: 260, h: 180, assetId: asset.id, caption: asset.path.split('/').pop() ?? asset.path }));
    setSelected({ kind: 'node', id });
    setPicking(false);
    setError(null);
  }

  function openPicker(target: string | null = null): void {
    setPickTarget(target);
    setPicking(true);
    setGenerating(null);
    setGenerationTarget(null);
    setError(null);
  }

  function closePicker(): void {
    setPicking(false);
    setPickTarget(null);
  }

  function openGeneration(kind: 'image' | 'voice', target: string | null = null): void {
    setGenerating(kind);
    setGenerationTarget(target);
    setPicking(false);
    setPickTarget(null);
    setCostConfirmed(false);
    setError(null);
  }

  function closeGeneration(): void {
    setGenerating(null);
    setGenerationTarget(null);
  }

  /** Opens the image prompt for a shot, seeded with the idea already written on the card. */
  function generateForShot(shotId: string): void {
    if (job !== null) return;
    const shot = boardRef.current?.nodes.find((node) => node.id === shotId);
    setPrompt(shot?.kind === 'shot' ? shot.description : '');
    openGeneration('image', shotId);
  }

  function attachAsset(nodeId: string, asset: Asset, caption: string): void {
    const current = boardRef.current;
    if (current === null) return;
    dirty.current = true;
    const next = editNode(current, nodeId, { assetId: asset.id, caption: caption.slice(0, 300) });
    boardRef.current = next;
    setBoard(next);
  }

  /** A card holds one reference picture, so only the asset id changes. */
  function attachPicture(nodeId: string, asset: Asset): void {
    const current = boardRef.current;
    if (current === null) return;
    dirty.current = true;
    const next = editNode(current, nodeId, { assetId: asset.id });
    boardRef.current = next;
    setBoard(next);
    setSelected({ kind: 'node', id: nodeId });
    closePicker();
  }

  const carriesPicture = (event: ReactDragEvent<HTMLElement>): boolean =>
    draggedAssetKind(Array.from(event.dataTransfer.types)) === 'video';

  const dropPictureTarget = (node: BoardNode): boolean => node.kind === 'shot' || node.kind === 'image';

  function pictureDragOver(event: ReactDragEvent<HTMLDivElement>, nodeId: string): void {
    if (!carriesPicture(event)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
    if (dropNode !== nodeId) setDropNode(nodeId);
  }

  function pictureDragLeave(event: ReactDragEvent<HTMLDivElement>, nodeId: string): void {
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) return;
    setDropNode((current) => (current === nodeId ? null : current));
  }

  function pictureDrop(event: ReactDragEvent<HTMLDivElement>, nodeId: string): void {
    if (!carriesPicture(event)) return;
    event.preventDefault();
    event.stopPropagation();
    setDropNode(null);
    const assetId = draggedAssetId(event.dataTransfer);
    const asset = assetId === null ? undefined : project?.assets.find((candidate) => candidate.id === assetId);
    if (asset === undefined) {
      setError('That media is no longer in this project.');
      return;
    }
    const node = boardRef.current?.nodes.find((candidate) => candidate.id === nodeId);
    if (node === undefined || (node.kind !== 'shot' && node.kind !== 'image')) return;
    attachPicture(nodeId, asset);
  }

  function generateImage(): void {
    const text = prompt.trim();
    if (text === '' || !costConfirmed) return;
    if (generationTarget !== null) {
      pendingGeneration.current = { nodeId: generationTarget, kind: 'image', shot: true };
      closeGeneration();
      setJob({ nodeId: generationTarget, kind: 'image', message: 'Starting image generation…' });
      setError(null);
      void task.start(`api/projects/${encodeURIComponent(dir)}/generate/image`, {
        prompt: text,
        size: imageSize,
        count: 1,
        confirm: true,
      });
      return;
    }
    const at = place();
    const nodeId = newId('nod');
    mutate((current) => addNode(current, { id: nodeId, kind: 'image', ...at, w: 280, h: 220, prompt: text, size: imageSize, assetId: null, caption: text.slice(0, 300) }));
    setSelected({ kind: 'node', id: nodeId });
    pendingGeneration.current = { nodeId, kind: 'image', shot: false };
    closeGeneration();
    setJob({ nodeId, kind: 'image', message: 'Starting image generation…' });
    setError(null);
    void task.start(`api/projects/${encodeURIComponent(dir)}/generate/image`, {
      prompt: text,
      size: imageSize,
      count: 1,
      confirm: true,
    });
  }

  function generateVoice(): void {
    const text = speech.trim();
    if (text === '' || !costConfirmed) return;
    const at = place();
    const nodeId = newId('nod');
    mutate((current) => addNode(current, { id: nodeId, kind: 'voice', ...at, w: 280, h: 170, text, voice: voice.trim() === '' ? 'alloy' : voice.trim(), assetId: null, caption: text.slice(0, 300) }));
    setSelected({ kind: 'node', id: nodeId });
    setGenerating(null);
    setGenerationTarget(null);
    setJob({ nodeId, kind: 'voice', message: 'Generating voice-over…' });
    setError(null);
    void (async () => {
      try {
        const result = await store.getState().client.post<{ asset: Asset }>(`api/projects/${encodeURIComponent(dir)}/generate/voice`, {
          text,
          voice: voice.trim() === '' ? 'alloy' : voice.trim(),
          confirm: true,
        });
        attachAsset(nodeId, result.asset, text);
        await store.getState().reload();
      } catch (failure) {
        setError(describeError(failure));
      } finally {
        setJob(null);
      }
    })();
  }

  function chooseNode(id: string): void {
    if (!wiring) {
      setSelected({ kind: 'node', id });
      return;
    }
    if (wireFrom === null) {
      setWireFrom(id);
      return;
    }
    if (wireFrom !== id) mutate((current) => addEdge(current, { id: newId('edg'), from: wireFrom, to: id, label: '' }));
    setWireFrom(null);
    setWiring(false);
  }

  function removeSelected(): void {
    if (selected === null) return;
    editingRef.current = null;
    setEditing(null);
    mutate((current) => selected.kind === 'node' ? removeNode(current, selected.id) : removeEdge(current, selected.id));
    setSelected(null);
  }

  function startEdit(node: BoardNode): void {
    if (wiring) return;
    const session = { id: node.id, value: primaryText(node) };
    editingRef.current = session;
    setEditing(session);
    setSelected({ kind: 'node', id: node.id });
  }

  function commitEdit(): void {
    const session = editingRef.current;
    editingRef.current = null;
    setEditing(null);
    if (session === null) return;
    const node = boardRef.current?.nodes.find((candidate) => candidate.id === session.id);
    if (node === undefined || primaryText(node) === session.value) return;
    mutate((current) => editNode(current, session.id, { [EDIT_FIELDS[node.kind]]: session.value }));
  }

  function onEditKey(event: ReactKeyboardEvent<HTMLInputElement | HTMLTextAreaElement>): void {
    if (event.key === 'Escape') {
      event.stopPropagation();
      editingRef.current = null;
      setEditing(null);
    } else if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      commitEdit();
    }
  }

  function editControl(node: BoardNode) {
    const shared = {
      value: editing?.value ?? '',
      'aria-label': `Edit ${node.kind} text`,
      autoFocus: true,
      onFocus: (event: ReactFocusEvent<HTMLInputElement | HTMLTextAreaElement>) => event.target.select(),
      onChange: (event: ReactChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        const session = editingRef.current;
        if (session === null) return;
        const next = { ...session, value: event.target.value };
        editingRef.current = next;
        setEditing(next);
      },
      onBlur: commitEdit,
      onKeyDown: onEditKey,
      onPointerDown: (event: ReactPointerEvent<HTMLInputElement | HTMLTextAreaElement>) => event.stopPropagation(),
    };
    return node.kind === 'note'
      ? <textarea {...shared} className="canvas-node__edit canvas-node__edit--area" />
      : <input {...shared} type="text" className="canvas-node__edit" />;
  }

  function startDrag(event: ReactPointerEvent<HTMLDivElement>, node: BoardNode): void {
    if (event.button !== 0 || board === null) return;
    if (editingRef.current?.id === node.id) return;
    event.stopPropagation();
    chooseNode(node.id);
    if (wiring) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { id: node.id, board, startX: event.clientX, startY: event.clientY, x: node.x, y: node.y, moved: false };
  }

  function startResize(event: ReactPointerEvent<HTMLSpanElement>, node: BoardNode): void {
    if (event.button !== 0 || board === null) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    resize.current = { id: node.id, board, startX: event.clientX, startY: event.clientY, w: node.w, h: node.h, moved: false };
  }

  function movePointer(event: ReactPointerEvent<HTMLDivElement>): void {
    const dragState = drag.current;
    if (dragState !== null) {
      const dx = (event.clientX - dragState.startX) / viewport.zoom;
      const dy = (event.clientY - dragState.startY) / viewport.zoom;
      if (Math.abs(dx) + Math.abs(dy) > 1) dragState.moved = true;
      setBoard(moveNode(dragState.board, dragState.id, dragState.x + dx, dragState.y + dy));
      dirty.current = true;
      return;
    }
    const resizeState = resize.current;
    if (resizeState !== null) {
      const dw = (event.clientX - resizeState.startX) / viewport.zoom;
      const dh = (event.clientY - resizeState.startY) / viewport.zoom;
      if (Math.abs(dw) + Math.abs(dh) > 1) resizeState.moved = true;
      setBoard(resizeNode(resizeState.board, resizeState.id, resizeState.w + dw, resizeState.h + dh));
      dirty.current = true;
      return;
    }
    const panState = pan.current;
    if (panState !== null) {
      setViewport((current) => ({ ...current, x: panState.x + event.clientX - panState.startX, y: panState.y + event.clientY - panState.startY }));
    }
  }

  function endPointer(): void {
    const finishedDrag = drag.current;
 if (finishedDrag?.moved === true) setPast((items) => [...items.slice(-49), finishedDrag.board]);
    const finishedResize = resize.current;
 if (finishedResize?.moved === true) setPast((items) => [...items.slice(-49), finishedResize.board]);
    if (finishedDrag?.moved === true || finishedResize?.moved === true) setFuture([]);
    drag.current = null;
    resize.current = null;
    pan.current = null;
  }

  function startPan(event: ReactPointerEvent<HTMLDivElement>): void {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    // Controls layered over the board must keep their own clicks; capturing the pointer
    // on the stage would retarget pointerup and swallow the button's click.
    if (target.closest('.canvas-node, .canvas-edge, .canvas-empty, button, a, input, textarea, select, label') !== null) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pan.current = { startX: event.clientX, startY: event.clientY, x: viewport.x, y: viewport.y };
    setSelected(null);
  }

  function zoomBy(factor: number): void {
    setViewport((current) => ({ ...current, zoom: Math.min(2, Math.max(0.35, current.zoom * factor)) }));
  }

  function fit(): void {
    if (board === null || board.nodes.length === 0) {
      setViewport({ x: 40, y: 40, zoom: 1 });
      return;
    }
    const minX = Math.min(...board.nodes.map((node) => node.x));
    const minY = Math.min(...board.nodes.map((node) => node.y));
    const maxX = Math.max(...board.nodes.map((node) => node.x + node.w));
    const maxY = Math.max(...board.nodes.map((node) => node.y + node.h));
    const width = stage.current?.clientWidth ?? 900;
    const height = stage.current?.clientHeight ?? 600;
    const zoom = Math.min(1.2, Math.max(0.35, Math.min((width - 80) / (maxX - minX), (height - 80) / (maxY - minY))));
    setViewport({ x: 40 - minX * zoom, y: 40 - minY * zoom, zoom });
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        removeSelected();
      } else if (event.key === 'Escape') {
        setWireFrom(null);
        setSelected(null);
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    if (seed === null || seed === undefined || board === null || seed.token === lastSeed.current) return;
    lastSeed.current = seed.token;
    const asset = project?.assets.find((candidate) => candidate.id === seed.assetId);
    if (asset === undefined) {
      setError('That media is no longer in this project.');
      onSeedUsed?.();
      return;
    }
    const at = place();
    const id = newId('nod');
    mutate((current) => addNode(current, { id, kind: 'asset', ...at, w: 260, h: 180, assetId: asset.id, caption: asset.path.split('/').pop() ?? asset.path }));
    setSelected({ kind: 'node', id });
    onSeedUsed?.();
  }, [seed, board, project]);

  useEffect(() => {
    const current = pendingGeneration.current;
    const event = task.event;
    if (current === null || event === null) return;
    if (event.type === 'progress') {
      const message = event.message;
      setJob((previous) => previous === null ? previous : { ...previous, message: message ?? previous.message });
      return;
    }
    if (event.type === 'done') {
      const asset = current.kind === 'image'
        ? (event.result as { assets?: Asset[] }).assets?.[0]
        : (event.result as { asset?: Asset }).asset;
      if (asset === undefined) {
        setError('The generation finished without an asset.');
      } else if (current.shot) {
        attachPicture(current.nodeId, asset);
        void store.getState().reload();
      } else {
        const node = boardRef.current?.nodes.find((candidate) => candidate.id === current.nodeId);
        const caption = node?.kind === 'image' ? node.prompt : node?.kind === 'voice' ? node.text : '';
        attachAsset(current.nodeId, asset, caption);
        void store.getState().reload();
      }
      pendingGeneration.current = null;
      setJob(null);
    } else if (event.type === 'error') {
      pendingGeneration.current = null;
      setJob(null);
      setError(event.message);
    } else if (event.type === 'cancelled') {
      pendingGeneration.current = null;
      setJob(null);
      setError('Generation cancelled.');
    }
  }, [task.event, store]);

  useEffect(() => {
    if (task.error === null || pendingGeneration.current === null) return;
    pendingGeneration.current = null;
    setJob(null);
    setError(task.error);
  }, [task.error]);

  if (project === null) return null;
  const assets = new Map(project.assets.map((asset) => [asset.id, asset]));
  const selectedNode = selected?.kind === 'node' ? board?.nodes.find((node) => node.id === selected.id) ?? null : null;
  const selectedEdge = selected?.kind === 'edge' ? board?.edges.find((edge) => edge.id === selected.id) ?? null : null;
  const shotAsset = selectedNode?.kind === 'shot' && selectedNode.assetId !== null ? assets.get(selectedNode.assetId) : undefined;

  function updateSelected(patch: Record<string, unknown>): void {
    if (selectedNode === null) return;
    const next = editNode(board!, selectedNode.id, patch);
    dirty.current = true;
    boardRef.current = next;
    setBoard(next);
  }

  function patchEdge(patch: Partial<BoardEdge>): void {
    if (selectedEdge === null || board === null) return;
    const next = { ...board, edges: board.edges.map((edge) => edge.id === selectedEdge.id ? { ...edge, ...patch } : edge) };
    dirty.current = true;
    boardRef.current = next;
    setBoard(next);
  }

  return (
    <div className="canvas-workspace">
      <div className="canvas-body">
        <div className="canvas-notices">
          {conflict ? (
            <div className="canvas-banner" role="alert">
              <span>{t('canvas.boardChanged')}</span>
              <Button onClick={reload}>{t('common.reload')}</Button>
            </div>
          ) : null}
          {job === null ? null : (
            <div className="canvas-job" role="status">
              <span>{job.message}</span>
              {job.kind === 'image' ? <Button onClick={() => void task.cancel()}>{t('canvas.cancelGeneration')}</Button> : null}
            </div>
          )}
          {error === null ? null : <p className="canvas-error" role="alert">{error}</p>}
          {wiring ? (
            <p className="canvas-hint" role="status">{wireFrom === null ? t('canvas.pickSourceNode') : t('canvas.pickTargetNode')}</p>
          ) : null}
        </div>
{picking ? (
        <div className="canvas-picker" role="dialog" aria-label={pickTarget === null ? t('canvas.addMediaDialog') : t('canvas.attachMediaToShot')}>
          <header className="canvas-picker__head">
            <strong>{pickTarget === null ? t('canvas.addMedia') : t('canvas.attachMediaToShot')}</strong>
            <button type="button" className="icon-button" aria-label={t('canvas.closeMediaPicker')} onClick={closePicker}>
              <Icon name="close" size={12} />
            </button>
          </header>
          {(pickTarget === null ? project.assets : project.assets.filter((asset) => asset.kind !== 'audio')).length === 0 ? (
            <p className="canvas-picker__empty">{pickTarget === null ? t('canvas.importFirst') : t('canvas.noPictures')}</p>
          ) : (
            <div className="canvas-picker__grid">
              {(pickTarget === null ? project.assets : project.assets.filter((asset) => asset.kind !== 'audio')).map((asset) => {
                const name = asset.path.split('/').at(-1) ?? asset.id;
                return (
                  <button
                    key={asset.id}
                    type="button"
                    className="canvas-picker__item"
                    aria-label={pickTarget === null ? t('canvas.addToCanvasAria', { name }) : t('canvas.attachToShotAria', { name })}
                    onClick={() => pickTarget === null ? addAssetNode(asset) : attachPicture(pickTarget, asset)}
                  >
                    {asset.kind === 'audio' ? (
                      <span className="canvas-picker__icon"><Icon name="volume" size={18} /></span>
                    ) : (
                      <img src={'api/projects/' + encodeURIComponent(dir) + '/assets/' + asset.id + '/thumb'} alt="" loading="lazy" draggable={false} />
                    )}
                    <span>{name}</span>
                    <em>{asset.kind}</em>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : null}
      {generating === null ? null : (
        <div className="canvas-picker canvas-generate" role="dialog" aria-label={generating === 'image' ? t('canvas.generateImageTitle') : t('canvas.generateVoiceTitle')}>
          <header className="canvas-picker__head">
            <strong>{generating === 'image' ? (generationTarget === null ? t('canvas.generateImageTitle') : t('canvas.generateShotImage')) : t('canvas.generateVoiceTitle')}</strong>
            <button type="button" className="icon-button" aria-label={t('canvas.closeGeneration')} onClick={closeGeneration}>
              <Icon name="close" size={12} />
            </button>
          </header>
          {generating === 'image' ? (
            <>
              <label>{t('canvas.prompt')}<textarea aria-label={t('canvas.imagePromptAria')} value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder={t('canvas.promptPlaceholder')} /></label>
              <label>{t('canvas.size')}<select aria-label={t('canvas.sizeAria')} value={imageSize} onChange={(event) => setImageSize(event.target.value as typeof imageSize)}><option value="1024x1024">{t('canvas.square')}</option><option value="1024x1536">{t('canvas.portrait')}</option><option value="1536x1024">{t('canvas.landscape')}</option></select></label>
              <p className="canvas-generate__notice">{t('canvas.mayCharge')}</p>
              <label className="canvas-generate__confirm"><input type="checkbox" aria-label={t('canvas.confirmImageCost')} checked={costConfirmed} onChange={(event) => setCostConfirmed(event.target.checked)} /> {t('canvas.understandCost')}</label>
              <div className="canvas-generate__actions">
                <Button onClick={generateImage} disabled={!costConfirmed || prompt.trim() === '' || job !== null}>{t('canvas.generateImage')}</Button>
                <Button onClick={closeGeneration}>{t('common.cancel')}</Button>
              </div>
            </>
          ) : (
            <>
              <label>{t('canvas.text')}<textarea aria-label={t('canvas.voiceTextAria')} value={speech} onChange={(event) => setSpeech(event.target.value)} placeholder={t('canvas.speechPlaceholder')} /></label>
              <label>{t('canvas.voice')}<input aria-label={t('canvas.voiceAria')} value={voice} onChange={(event) => setVoice(event.target.value)} placeholder={t('canvas.voicePlaceholder')} /></label>
              <p className="canvas-generate__notice">{t('canvas.mayCharge')}</p>
              <label className="canvas-generate__confirm"><input type="checkbox" aria-label={t('canvas.confirmVoiceCost')} checked={costConfirmed} onChange={(event) => setCostConfirmed(event.target.checked)} /> {t('canvas.understandCost')}</label>
<div className="canvas-generate__actions">
                <Button onClick={generateVoice} disabled={!costConfirmed || speech.trim() === '' || job !== null}>{t('canvas.generateVoiceOver')}</Button>
                <Button onClick={closeGeneration}>{t('common.cancel')}</Button>
              </div>
            </>
          )}
        </div>
      )}
        <div
          ref={stage}
          className={`canvas-stage${wiring ? ' canvas-stage--wire' : ''}`}
          onPointerDown={startPan}
          onPointerMove={movePointer}
          onPointerUp={endPointer}
          onPointerCancel={endPointer}
          onWheel={(event) => {
            event.preventDefault();
            const factor = event.deltaY < 0 ? 1.1 : 0.9;
            const rect = event.currentTarget.getBoundingClientRect();
            const mx = event.clientX - rect.left;
            const my = event.clientY - rect.top;
            setViewport((current) => {
              const zoom = Math.min(2, Math.max(0.35, current.zoom * factor));
              const scale = zoom / current.zoom;
              return { zoom, x: mx - (mx - current.x) * scale, y: my - (my - current.y) * scale };
            });
          }}
        >
          <div className="canvas-world" style={{ transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})` }}>
            <svg className="canvas-edges" aria-hidden="true">
              {board?.edges.map((edge) => {
                const from = board.nodes.find((node) => node.id === edge.from);
                const to = board.nodes.find((node) => node.id === edge.to);
                if (from === undefined || to === undefined) return null;
                const a = nodeCenter(from);
                const b = nodeCenter(to);
                return (
                  <g key={edge.id} className={selected?.kind === 'edge' && selected.id === edge.id ? 'canvas-edge canvas-edge--active' : 'canvas-edge'} onPointerDown={(event) => { event.stopPropagation(); setSelected({ kind: 'edge', id: edge.id }); }}>
                    <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
                    <line className="canvas-edge__hit" x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
                  </g>
                );
              })}
            </svg>
            {board?.nodes.map((node) => {
              const asset = node.kind === 'asset'
                ? assets.get(node.assetId)
                : node.kind === 'image' || node.kind === 'voice' || node.kind === 'shot'
                  ? node.assetId === null ? undefined : assets.get(node.assetId)
                  : undefined;
              const missing = (node.kind === 'asset' || node.kind === 'image' || node.kind === 'voice' || node.kind === 'shot') && (node.kind === 'asset' || node.assetId !== null) && asset === undefined;
              return (
                <div
                  key={node.id}
                  className={`canvas-node canvas-node--${node.kind}${selected?.kind === 'node' && selected.id === node.id ? ' canvas-node--active' : ''}${wiring && wireFrom !== node.id ? ' canvas-node--target' : ''}${editing?.id === node.id ? ' canvas-node--editing' : ''}${dropNode === node.id ? ' canvas-node--drop' : ''}`}
                  style={{ left: node.x, top: node.y, width: node.w, height: node.h }}
                  onPointerDown={(event) => startDrag(event, node)}
                  onDoubleClick={(event) => { event.stopPropagation(); startEdit(node); }}
                  onDragOver={dropPictureTarget(node) ? (event) => pictureDragOver(event, node.id) : undefined}
                  onDragLeave={dropPictureTarget(node) ? (event) => pictureDragLeave(event, node.id) : undefined}
                  onDrop={dropPictureTarget(node) ? (event) => pictureDrop(event, node.id) : undefined}
                  role="group"
                  aria-label={t('canvas.nodeAria', { kind: node.kind })}
                >
                  <header className="canvas-node__head">
                    <Icon name={node.kind === 'note' ? 'text' : node.kind === 'asset' ? 'film' : node.kind === 'link' ? 'open' : node.kind === 'voice' ? 'volume' : 'snapshot'} size={12} />
                    <span>{t(KIND_LABELS[node.kind])}</span>
                    {(node.kind === 'image' || node.kind === 'voice') && node.assetId === null ? <em className="canvas-node__pending">{t('canvas.notGenerated')}</em> : null}
                    {missing ? <em className="canvas-node__missing">{t('canvas.missingMedia')}</em> : null}
                  </header>
                  {node.kind === 'note' ? (editing?.id === node.id ? editControl(node) : <p>{node.text}</p>) : null}
                  {node.kind === 'asset' ? (
                    <div className="canvas-node__asset">
                      {editing?.id === node.id ? editControl(node) : <strong>{node.caption || node.assetId}</strong>}
                      <span>{missing ? t('canvas.mediaGone') : asset?.path}</span>
                    </div>
                  ) : null}
                  {node.kind === 'image' ? (
                    <div className="canvas-node__image">
                      {asset !== undefined && node.assetId !== null ? <img src={'api/projects/' + encodeURIComponent(dir) + '/assets/' + node.assetId + '/thumb'} alt="" loading="lazy" draggable={false} /> : null}
                      {editing?.id === node.id ? editControl(node) : <strong>{node.caption || node.prompt}</strong>}
                      {node.assetId === null ? <span>{t('canvas.noPictureYet')}</span> : null}
                      <span>{node.size}</span>
                    </div>
                  ) : null}
                  {node.kind === 'voice' ? (
                    <div className="canvas-node__voice">
                      <Icon name="volume" size={20} />
                      {editing?.id === node.id ? editControl(node) : <strong>{node.caption || node.text}</strong>}
                      <span>{asset?.path ?? t('canvas.noAudioYet')}</span>
                    </div>
                  ) : null}
                  {node.kind === 'link' ? (
                    <div className="canvas-node__link">
                      {editing?.id === node.id ? editControl(node) : <strong>{node.title || node.url}</strong>}
                      <span>{node.url}</span>
                      {node.description === '' ? null : <p>{node.description}</p>}
                    </div>
                  ) : null}
                  {node.kind === 'shot' ? (
                    <div className="canvas-node__shot">
                      <div className="canvas-node__shot-frame" data-filled={asset !== undefined} title={t('canvas.dropPicture')}>
                        {asset !== undefined ? (
                          <img src={'api/projects/' + encodeURIComponent(dir) + '/assets/' + asset.id + '/thumb'} alt="" loading="lazy" draggable={false} />
                        ) : (
                          <span className="canvas-node__shot-empty"><Icon name="image" size={14} /> {t('canvas.noImageYet')}</span>
                        )}
                        <span
                          className="canvas-node__shot-actions"
                          onPointerDown={(event) => event.stopPropagation()}
                          onDoubleClick={(event) => event.stopPropagation()}
                        >
                          <button type="button" className="canvas-node__shot-button" aria-label={t('canvas.attachImageToShot')} onClick={() => openPicker(node.id)}>
                            {asset === undefined ? t('canvas.attach') : t('canvas.replace')}
                          </button>
                          <button type="button" className="canvas-node__shot-button" aria-label={t('canvas.generateImageForShot')} disabled={job !== null} onClick={() => generateForShot(node.id)}>
                            {t('canvas.generate')}
                          </button>
                        </span>
                      </div>
                      <div className="canvas-node__shot-copy">
                        {editing?.id === node.id ? editControl(node) : <strong>{node.title}</strong>}
                        <span className={`canvas-status canvas-status--${node.status}`}>{t(STATUS_LABELS[node.status])}</span>
                        {node.description === '' ? null : <p>{node.description}</p>}
                      </div>
                    </div>
                  ) : null}
                  <span className="canvas-node__resize" onPointerDown={(event) => startResize(event, node)} />
                </div>
              );
            })}
          </div>
          {board !== null && board.nodes.length === 0 ? (
            <div className="canvas-empty">
              <h2>{t('canvas.emptyTitle')}</h2>
              <p>{t('canvas.emptyDesc')}</p>
              <div>
                <Button variant="primary" onClick={createNote}>{t('canvas.addNote')}</Button>
                <Button onClick={createShot}>{t('canvas.addShot')}</Button>
              </div>
            </div>
          ) : null}
        </div>
        <div className="canvas-rail" role="toolbar" aria-label={t('canvas.toolsAria')} aria-orientation="vertical">
          <button type="button" className="canvas-rail__button" aria-label={t('canvas.addNote')} title={t('canvas.addNote')} onClick={createNote}>
            <Icon name="text" size={16} />
          </button>
          <button type="button" className="canvas-rail__button" aria-label={t('canvas.addMedia')} title={t('canvas.addMedia')} aria-expanded={picking} onClick={() => openPicker()}>
            <Icon name="film" size={16} />
          </button>
          <button type="button" className="canvas-rail__button" aria-label={t('canvas.addLink')} title={t('canvas.addLink')} onClick={createLink}>
            <Icon name="globe" size={16} />
          </button>
          <button type="button" className="canvas-rail__button" aria-label={t('canvas.addShot')} title={t('canvas.addShot')} onClick={createShot}>
            <Icon name="snapshot" size={16} />
          </button>
          <span className="canvas-rail__divider" aria-hidden="true" />
          <button type="button" className="canvas-rail__button" aria-label={t('canvas.generateImage')} title={t('canvas.generateImage')} disabled={job !== null} onClick={() => openGeneration('image')}>
            <Icon name="image" size={16} />
          </button>
          <button type="button" className="canvas-rail__button" aria-label={t('canvas.generateVoice')} title={t('canvas.generateVoice')} disabled={job !== null} onClick={() => openGeneration('voice')}>
            <Icon name="volume" size={16} />
          </button>
          <button
            type="button"
            className="canvas-rail__button"
            aria-label={wiring ? (wireFrom === null ? t('canvas.pickSource') : t('canvas.pickTarget')) : t('canvas.connect')}
            title={wiring ? (wireFrom === null ? t('canvas.pickSource') : t('canvas.pickTarget')) : t('canvas.connect')}
            aria-pressed={wiring}
            onClick={() => { setWiring(!wiring); setWireFrom(null); }}
          >
            <Icon name="wire" size={16} />
          </button>
          <span className="canvas-rail__divider" aria-hidden="true" />
          <button type="button" className="canvas-rail__button canvas-rail__button--danger" aria-label={t('canvas.deleteSelection')} title={t('canvas.deleteSelection')} disabled={selected === null} onClick={removeSelected}>
            <Icon name="trash" size={16} />
          </button>
        </div>
        <div className="canvas-dock">
          <div className="canvas-dock__group">
            <button type="button" className="canvas-dock__button" onClick={undo} disabled={past.length === 0} aria-label={t('canvas.undoBoard')} title={t('canvas.undoTitle')}>
              <Icon name="undo" size={14} />
            </button>
            <button type="button" className="canvas-dock__button" onClick={redo} disabled={future.length === 0} aria-label={t('canvas.redoBoard')} title={t('canvas.redoTitle')}>
              <Icon name="redo" size={14} />
            </button>
          </div>
          <div className="canvas-dock__group">
            <button type="button" className="canvas-dock__button" onClick={() => zoomBy(0.9)} aria-label={t('canvas.zoomOut')} title={t('canvas.zoomOut')}>
              <Icon name="minus" size={14} />
            </button>
            <span className="canvas-dock__zoom">{Math.round(viewport.zoom * 100)}%</span>
            <button type="button" className="canvas-dock__button" onClick={() => zoomBy(1.1)} aria-label={t('canvas.zoomIn')} title={t('canvas.zoomIn')}>
              <Icon name="plus" size={14} />
            </button>
            <button type="button" className="canvas-dock__fit" onClick={fit} title={t('canvas.fitBoard')}>{t('common.fit')}</button>
          </div>
          <span className="canvas-dock__status">{conflict ? t('canvas.outOfDate') : saving ? t('common.saving') : t('common.saved')}</span>
        </div>
        <aside className="canvas-panel" aria-label={t('canvas.inspectorAria')}>
          <div className="canvas-panel__tabs" role="tablist" aria-label={t('canvas.panelsAria')}>
            <button
              type="button"
              role="tab"
              id="canvas-tab-inspector"
              aria-controls="canvas-panel-inspector"
              aria-selected={panel === 'inspector'}
              className="canvas-panel__tab"
              onClick={() => setPanel('inspector')}
            >
              {t('canvas.tabInspector')}
            </button>
            <button
              type="button"
              role="tab"
              id="canvas-tab-media"
              aria-controls="canvas-panel-media"
              aria-selected={panel === 'media'}
              className="canvas-panel__tab"
              onClick={() => setPanel('media')}
            >
              {t('media.title')}
            </button>
          </div>
          {panel === 'inspector' ? (
          <div className="canvas-inspector" role="tabpanel" id="canvas-panel-inspector" aria-labelledby="canvas-tab-inspector">
          {selectedNode === null && selectedEdge === null ? <p className="canvas-inspector__empty">{t('canvas.inspectorEmpty')}</p> : null}
          {selectedNode?.kind === 'note' ? (
            <>
              <label>{t('canvas.text')}<textarea value={selectedNode.text} onChange={(event) => updateSelected({ text: event.target.value })} /></label>
              <label>{t('canvas.color')}<select value={selectedNode.color} onChange={(event) => updateSelected({ color: event.target.value })}>{(['neutral', 'amber', 'blue', 'green', 'rose'] as const).map((color) => <option key={color} value={color}>{t(COLOR_LABELS[color])}</option>)}</select></label>
            </>
          ) : null}
          {selectedNode?.kind === 'asset' ? (
            <>
              <label>{t('canvas.caption')}<input value={selectedNode.caption} onChange={(event) => updateSelected({ caption: event.target.value })} /></label>
              <p className="canvas-inspector__meta">{assets.get(selectedNode.assetId)?.path ?? t('canvas.missingFromProject')}</p>
              <Button onClick={() => { const asset = assets.get(selectedNode.assetId); if (asset !== undefined) onInsertAsset(asset); }} disabled={!assets.has(selectedNode.assetId)}>{t('canvas.addToTimeline')}</Button>
            </>
          ) : null}
          {selectedNode?.kind === 'link' ? (
            <>
              <label>{t('canvas.title')}<input value={selectedNode.title} onChange={(event) => updateSelected({ title: event.target.value })} /></label>
              <label>{t('canvas.url')}<input value={selectedNode.url} onChange={(event) => updateSelected({ url: event.target.value })} /></label>
              <label>{t('canvas.description')}<textarea value={selectedNode.description} onChange={(event) => updateSelected({ description: event.target.value })} /></label>
            </>
          ) : null}
          {selectedNode?.kind === 'shot' ? (
            <>
              <label>{t('canvas.title')}<input value={selectedNode.title} onChange={(event) => updateSelected({ title: event.target.value })} /></label>
              <label>{t('canvas.status')}<select value={selectedNode.status} onChange={(event) => updateSelected({ status: event.target.value })}>{(['idea', 'ready', 'shot', 'done'] as const).map((status) => <option key={status} value={status}>{t(STATUS_LABELS[status])}</option>)}</select></label>
              <label>{t('canvas.description')}<textarea value={selectedNode.description} onChange={(event) => updateSelected({ description: event.target.value })} /></label>
              <div className="canvas-shot">
                <div className="canvas-shot__frame" data-filled={shotAsset !== undefined}>
                  {shotAsset !== undefined ? (
                    <img src={'api/projects/' + encodeURIComponent(dir) + '/assets/' + shotAsset.id + '/thumb'} alt="" loading="lazy" draggable={false} />
                  ) : (
                    <span><Icon name="image" size={16} /> {t('canvas.noImageYet')}</span>
                  )}
                </div>
                <p className="canvas-inspector__meta">
                  {selectedNode.assetId === null
                    ? t('canvas.attachPictureHint')
                    : shotAsset?.path ?? t('canvas.pictureGone')}
                </p>
                <div className="canvas-inspector__row">
                  <Button onClick={() => openPicker(selectedNode.id)}>{selectedNode.assetId === null ? t('canvas.attachImage') : t('canvas.replaceImage')}</Button>
                  <Button onClick={() => generateForShot(selectedNode.id)} disabled={job !== null}>{t('canvas.generateImage')}</Button>
                </div>
                {selectedNode.assetId === null ? null : (
                  <div className="canvas-inspector__row">
                    <Button onClick={() => { if (shotAsset !== undefined) onInsertAsset(shotAsset); }} disabled={shotAsset === undefined}>{t('canvas.addToTimeline')}</Button>
                    <Button onClick={() => updateSelected({ assetId: null })}>{t('canvas.clearImage')}</Button>
                  </div>
                )}
              </div>
            </>
          ) : null}
          {selectedNode?.kind === 'image' ? (
            <>
              <label>{t('canvas.prompt')}<textarea value={selectedNode.prompt} onChange={(event) => updateSelected({ prompt: event.target.value })} /></label>
              <label>{t('canvas.size')}<select value={selectedNode.size} onChange={(event) => updateSelected({ size: event.target.value })}>{['1024x1024', '1024x1536', '1536x1024'].map((size) => <option key={size}>{size}</option>)}</select></label>
              <label>{t('canvas.caption')}<input value={selectedNode.caption} onChange={(event) => updateSelected({ caption: event.target.value })} /></label>
              <p className="canvas-inspector__meta">{selectedNode.assetId === null ? t('canvas.noImageGenerated') : assets.get(selectedNode.assetId)?.path ?? t('canvas.missingFromProject')}</p>
              <Button onClick={() => { const asset = selectedNode.assetId === null ? undefined : assets.get(selectedNode.assetId); if (asset !== undefined) onInsertAsset(asset); }} disabled={selectedNode.assetId === null || !assets.has(selectedNode.assetId)}>{t('canvas.addToTimeline')}</Button>
            </>
          ) : null}
          {selectedNode?.kind === 'voice' ? (
            <>
              <label>{t('canvas.text')}<textarea value={selectedNode.text} onChange={(event) => updateSelected({ text: event.target.value })} /></label>
              <label>{t('canvas.voice')}<input value={selectedNode.voice} onChange={(event) => updateSelected({ voice: event.target.value })} /></label>
              <label>{t('canvas.caption')}<input value={selectedNode.caption} onChange={(event) => updateSelected({ caption: event.target.value })} /></label>
              <p className="canvas-inspector__meta">{selectedNode.assetId === null ? t('canvas.noVoiceGenerated') : assets.get(selectedNode.assetId)?.path ?? t('canvas.missingFromProject')}</p>
              <Button onClick={() => { const asset = selectedNode.assetId === null ? undefined : assets.get(selectedNode.assetId); if (asset !== undefined) onInsertAsset(asset); }} disabled={selectedNode.assetId === null || !assets.has(selectedNode.assetId)}>{t('canvas.addToTimeline')}</Button>
            </>
          ) : null}
          {selectedEdge === null ? null : (
            <>
              <label>{t('canvas.wireLabel')}<input value={selectedEdge.label} onChange={(event) => patchEdge({ label: event.target.value })} /></label>
              <p className="canvas-inspector__meta">{selectedEdge.from} → {selectedEdge.to}</p>
            </>
          )}
          {selected === null ? null : <Button variant="danger" onClick={removeSelected}>{t('canvas.deleteSelection')}</Button>}
          </div>
          ) : (
          <div className="canvas-inspector canvas-media" role="tabpanel" id="canvas-panel-media" aria-labelledby="canvas-tab-media">
            <p className="canvas-media__hint">{t('canvas.mediaTabHint')}</p>
            {project.assets.length === 0 ? (
              <p className="canvas-media__empty">{t('canvas.noMedia')}</p>
            ) : (
              <div className="canvas-media__grid">
                {project.assets.map((asset) => {
                  const name = asset.path.split('/').at(-1) ?? asset.id;
                  return (
                    <div
                      key={asset.id}
                      className="canvas-media__item"
                      draggable
                      role="button"
                      tabIndex={0}
                      aria-label={t('canvas.dragOntoBoard', { name })}
                      onDragStart={(event) => {
                        event.dataTransfer.setData(assetDragType(asset.kind), asset.id);
                        event.dataTransfer.setData(ASSET_DRAG_TEXT, `xuemint:${asset.id}`);
                        event.dataTransfer.effectAllowed = 'copy';
                      }}
                      onClick={() => addAssetNode(asset)}
                      onKeyDown={(event) => {
                        if (event.key !== 'Enter' && event.key !== ' ') return;
                        event.preventDefault();
                        addAssetNode(asset);
                      }}
                    >
                      {asset.kind === 'audio' ? (
                        <span className="canvas-media__icon"><Icon name="volume" size={18} /></span>
                      ) : (
                        <img src={'api/projects/' + encodeURIComponent(dir) + '/assets/' + asset.id + '/thumb'} alt="" loading="lazy" draggable={false} />
                      )}
                      <span className="canvas-media__name">{name}</span>
                      <em>{asset.kind}</em>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          )}
        </aside>
      </div>
    </div>
  );
}