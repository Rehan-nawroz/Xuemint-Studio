import { describe, expect, it } from 'vitest';
import { FigmaError, fetchFigmaFile, fetchFigmaImageUrls, importFigma, parseFigmaRef } from '../src/figma.js';

const doc = {
  name: 'Landing',
  document: {
    id: '0:0',
    name: 'Document',
    type: 'DOCUMENT',
    children: [
      {
        id: '0:1',
        name: 'Page 1',
        type: 'CANVAS',
        children: [
          {
            id: '1:1',
            name: 'Hero',
            type: 'FRAME',
            absoluteBoundingBox: { x: 0, y: 0, width: 1920, height: 1080 },
            fills: [{ type: 'SOLID', color: { r: 0.1, g: 0.1, b: 0.2 }, opacity: 1 }],
            children: [
              {
                id: '1:2',
                name: 'Card',
                type: 'RECTANGLE',
                absoluteBoundingBox: { x: 100, y: 200, width: 400, height: 200 },
                cornerRadius: 20,
                fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0 } }],
                strokes: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }],
                strokeWeight: 4,
              },
              {
                id: '1:3',
                name: 'Dot',
                type: 'ELLIPSE',
                absoluteBoundingBox: { x: 600, y: 100, width: 80, height: 80 },
                fills: [{ type: 'SOLID', color: { r: 0, g: 1, b: 0 } }],
              },
              {
                id: '1:4',
                name: 'Title',
                type: 'TEXT',
                absoluteBoundingBox: { x: 100, y: 500, width: 600, height: 80 },
                characters: 'Hello Figma',
                style: { fontSize: 64, fontWeight: 700, textAlignHorizontal: 'LEFT' },
                fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }],
              },
              {
                id: '1:5',
                name: 'Arrow',
                type: 'VECTOR',
                absoluteBoundingBox: { x: 100, y: 700, width: 100, height: 100 },
                vectorPaths: [{ windingRule: 'NONZERO', data: 'M 0 0 L 100 0 L 100 100 Z' }],
                fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 1 } }],
              },
              {
                id: '1:6',
                name: 'Star',
                type: 'STAR',
                absoluteBoundingBox: { x: 800, y: 400, width: 100, height: 100 },
                pointCount: 5,
                fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 0 } }],
              },
              {
                id: '1:7',
                name: 'Photo',
                type: 'RECTANGLE',
                absoluteBoundingBox: { x: 900, y: 600, width: 300, height: 200 },
                fills: [{ type: 'IMAGE', imageRef: 'img-ref-1', scaleMode: 'FILL' }],
              },
              {
                id: '1:8',
                name: 'Hidden',
                type: 'RECTANGLE',
                visible: false,
                absoluteBoundingBox: { x: 0, y: 0, width: 10, height: 10 },
                fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }],
              },
              {
                id: '1:9',
                name: 'Rotated',
                type: 'RECTANGLE',
                rotation: 45,
                absoluteBoundingBox: { x: 1400, y: 100, width: 100, height: 100 },
                fills: [{ type: 'SOLID', color: { r: 0.5, g: 0.5, b: 0.5 } }],
              },
              {
                id: '1:10',
                name: 'Gradient',
                type: 'RECTANGLE',
                absoluteBoundingBox: { x: 1400, y: 400, width: 200, height: 100 },
                fills: [
                  {
                    type: 'GRADIENT_LINEAR',
                    gradientStops: [
                      { position: 0, color: { r: 1, g: 0, b: 0 } },
                      { position: 1, color: { r: 0, g: 0, b: 1 } },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
};

describe('BM4 interop: Figma import', () => {
  it('parses Figma URLs, fileKey:nodeId pairs and bare keys', () => {
    expect(parseFigmaRef('https://www.figma.com/design/AbC123/My-File?node-id=12-34')).toEqual({ fileKey: 'AbC123', nodeId: '12:34' });
    expect(parseFigmaRef('https://www.figma.com/file/AbC123/My-File')).toEqual({ fileKey: 'AbC123' });
    expect(parseFigmaRef('AbC123:12-34')).toEqual({ fileKey: 'AbC123', nodeId: '12:34' });
    expect(parseFigmaRef('AbC123')).toEqual({ fileKey: 'AbC123' });
    expect(() => parseFigmaRef('')).toThrow(FigmaError);
    expect(() => parseFigmaRef('https://example.com/nope')).toThrow(FigmaError);
  });

  it('fetches a file with the token header and maps HTTP errors', async () => {
    const calls: Array<{ url: string; headers: Record<string, string> | undefined }> = [];
    const okFetch = async (url: string, init?: { headers?: Record<string, string> }) => {
      calls.push({ url, headers: init?.headers });
      return new Response(JSON.stringify(doc), { status: 200 });
    };
    const body = await fetchFigmaFile({ fileKey: 'AbC123', nodeId: '1:1' }, 'tok', { fetch: okFetch });
    expect((body as { name: string }).name).toBe('Landing');
    expect(calls[0]!.url).toBe('https://api.figma.com/v1/files/AbC123?ids=1%3A1');
    expect(calls[0]!.headers?.['X-Figma-Token']).toBe('tok');

    await expect(fetchFigmaFile({ fileKey: 'AbC123' }, '  ', { fetch: okFetch })).rejects.toMatchObject({ code: 'NO_TOKEN' });
    const statuses: Array<[number, string]> = [
      [401, 'BAD_TOKEN'],
      [403, 'FORBIDDEN'],
      [404, 'NODE_NOT_FOUND'],
      [429, 'RATE_LIMITED'],
      [500, 'HTTP_ERROR'],
    ];
    for (const [status, code] of statuses) {
      const failing = async () => new Response(JSON.stringify({ err: 'nope' }), { status });
      await expect(fetchFigmaFile({ fileKey: 'AbC123' }, 'tok', { fetch: failing })).rejects.toMatchObject({ code });
    }
  });

  it('resolves image fill URLs from the images endpoint', async () => {
    const fetchImages = async () => new Response(JSON.stringify({ meta: { images: { 'img-ref-1': 'https://cdn.example/img.png' } } }), { status: 200 });
    const urls = await fetchFigmaImageUrls('AbC123', 'tok', { fetch: fetchImages });
    expect(urls).toEqual({ 'img-ref-1': 'https://cdn.example/img.png' });
  });

  it('converts frames, shapes, text, vectors, stars, images and gradients', () => {
    const imported = importFigma(doc);
    expect(imported.width).toBe(1920);
    expect(imported.height).toBe(1080);
    const kinds = imported.shapes.map((shape) => shape.kind);
    expect(kinds).toEqual(['rect', 'rect', 'ellipse', 'path', 'polygon', 'path', 'rect']);
    const frame = imported.shapes[0]!;
    expect(frame.fill.color).toBe('#1A1A33');
    expect(frame.size).toEqual({ w: 1, h: 1 });
    const card = imported.shapes[1]!;
    expect(card.fill.color).toBe('#FF0000');
    expect(card.stroke.enabled).toBe(true);
    expect(card.stroke.color).toBe('#000000');
    expect(card.roundness).toBeCloseTo(0.1, 4);
    expect(card.center).toEqual({ x: 0.1563, y: 0.2778 });
    const ellipse = imported.shapes[2]!;
    expect(ellipse.fill.color).toBe('#00FF00');
    const arrow = imported.shapes[3]!;
    expect(arrow.nodes?.length).toBe(3);
    expect(arrow.nodes?.[0]).toEqual({ x: 0.0521, y: 0.6481 });
    expect(arrow.nodes?.[2]).toEqual({ x: 0.1042, y: 0.7407 });
    const star = imported.shapes[4]!;
    expect(star.points?.length).toBe(10);
    const rotated = imported.shapes[5]!;
    expect(rotated.nodes?.length).toBe(4);
    const gradient = imported.shapes[6]!;
    expect(gradient.fill.gradient?.color2).toBe('#0000FF');
    expect(imported.texts).toHaveLength(1);
    expect(imported.texts[0]).toMatchObject({ value: 'Hello Figma', fontSize: 64, color: '#FFFFFF', align: 'left', bold: true });
    expect(imported.texts[0]!.x).toBeCloseTo(100 / 1920, 4);
    expect(imported.texts[0]!.y).toBeCloseTo(540 / 1080, 4);
    expect(imported.images).toEqual([{ nodeId: '1:7', name: 'Photo', imageRef: 'img-ref-1', x: 0.4688, y: 0.5556, width: 0.1563, height: 0.1852 }]);
    expect(imported.skipped).toEqual([]);
  });

  it('reads the nodes response shape and reports unsupported node types', () => {
    const nodesResponse = {
      nodes: {
        '1:1': {
          document: {
            id: '1:1',
            name: 'Frame',
            type: 'FRAME',
            absoluteBoundingBox: { x: 0, y: 0, width: 800, height: 600 },
            fills: [],
            children: [{ id: '1:2', name: 'Widget', type: 'WIDGET', absoluteBoundingBox: { x: 0, y: 0, width: 10, height: 10 } }],
          },
        },
      },
    };
    const imported = importFigma(nodesResponse, { nodeId: '1:1' });
    expect(imported.width).toBe(800);
    expect(imported.height).toBe(600);
    expect(imported.shapes).toHaveLength(0);
    expect(imported.skipped).toEqual(['WIDGET:Widget']);
  });
});
