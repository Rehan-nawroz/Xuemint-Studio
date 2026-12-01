import type { Board, BoardEdge, BoardNode } from '@mintdit/schema';

export function addNode(board: Board, node: BoardNode): Board {
  return { ...board, nodes: [...board.nodes, node] };
}

export function moveNode(board: Board, id: string, x: number, y: number): Board {
  return {
    ...board,
    nodes: board.nodes.map((node) => (node.id === id ? { ...node, x: Math.round(x), y: Math.round(y) } : node)),
  };
}

export function resizeNode(board: Board, id: string, w: number, h: number): Board {
  return {
    ...board,
    nodes: board.nodes.map((node) =>
      node.id === id ? { ...node, w: Math.round(Math.max(160, Math.min(800, w))), h: Math.round(Math.max(100, Math.min(800, h))) } : node,
    ),
  };
}

export function editNode(board: Board, id: string, patch: Record<string, unknown>): Board {
  return {
    ...board,
    nodes: board.nodes.map((node) => (node.id === id ? ({ ...node, ...patch } as BoardNode) : node)),
  };
}

export function removeNode(board: Board, id: string): Board {
  return {
    ...board,
    nodes: board.nodes.filter((node) => node.id !== id),
    edges: board.edges.filter((edge) => edge.from !== id && edge.to !== id),
  };
}

export function addEdge(board: Board, edge: BoardEdge): Board {
  if (edge.from === edge.to) return board;
  if (!board.nodes.some((node) => node.id === edge.from) || !board.nodes.some((node) => node.id === edge.to)) return board;
  if (board.edges.some((existing) => existing.from === edge.from && existing.to === edge.to)) return board;
  return { ...board, edges: [...board.edges, edge] };
}

export function removeEdge(board: Board, id: string): Board {
  return { ...board, edges: board.edges.filter((edge) => edge.id !== id) };
}

export function nodeCenter(node: BoardNode): { x: number; y: number } {
  return { x: node.x + node.w / 2, y: node.y + node.h / 2 };
}