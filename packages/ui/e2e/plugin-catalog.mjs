import { Buffer } from 'node:buffer';

export const COMMIT = '1f0c5eaa6b7d48f19a2c3d4e5f60718293a4b5c6';
export const REPOSITORY = 'Rehan-nawroz/mintdit-plugins';
export const PLUGIN_ID = 'mintdit.title-case';
export const PLUGIN_NAME = 'Title Case';

const ROOT = `mintdit-plugins-${COMMIT}`;

const CATALOG = {
  schemaVersion: 1,
  plugins: [
    {
      id: PLUGIN_ID,
      name: PLUGIN_NAME,
      version: '1.0.0',
      description: 'Suggests a consistent title for the open film.',
      publisher: { name: 'Mintdit', github: 'Rehan-nawroz' },
      license: 'MIT',
      licensePath: `plugins/${PLUGIN_ID}/LICENSE`,
      category: 'text',
      path: `plugins/${PLUGIN_ID}`,
      readme: `plugins/${PLUGIN_ID}/README.md`,
      screenshots: [],
      permissions: ['project.read'],
    },
  ],
};

const MANIFEST = {
  schemaVersion: 1,
  id: PLUGIN_ID,
  name: PLUGIN_NAME,
  version: '1.0.0',
  description: 'Suggests a consistent title for the open film.',
  author: { name: 'Mintdit' },
  license: 'MIT',
  category: 'text',
  main: 'index.mjs',
  permissions: ['project.read'],
  actions: [
    {
      id: 'suggest-title',
      title: 'Suggest a title',
      description: 'Reads the open film name and returns title or sentence casing.',
      handler: 'suggestTitle',
      effects: ['read'],
      permissions: [],
      scope: 'project',
      input: {
        type: 'object',
        properties: {
          mode: { type: 'string', enum: ['title', 'sentence'], default: 'title' },
        },
        required: ['mode'],
        additionalProperties: false,
      },
    },
  ],
};

const SOURCE = [
  'export function activate(api) {',
  '  return {',
  '    handlers: {',
  '      suggestTitle(input) {',
  '        const mode = input && input.mode === "sentence" ? "sentence" : "title";',
  '        const words = api.project.read().name.replace(/[-_]+/g, " ").split(/\\s+/).filter(Boolean);',
  '        const title = words.map((word, index) => {',
  '          const lower = word.toLowerCase();',
  '          if (mode === "sentence" && index > 0) return lower;',
  '          return lower.charAt(0).toUpperCase() + lower.slice(1);',
  '        }).join(" ");',
  '        return { title };',
  '      },',
  '    },',
  '  };',
  '}',
  '',
].join('\n');

const README = [
  '# Title Case',
  '',
  'Suggests a consistent title for the open film.',
  '',
  '## Actions',
  '',
  '- **Suggest a title** reads the film name and returns title or sentence casing.',
  '',
  'The plugin only reads the project. It cannot change the film.',
  '',
].join('\n');

const LICENSE = [
  'MIT License',
  '',
  'Copyright (c) 2026 Mintdit',
  '',
  'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software.',
  '',
].join('\n');

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) value = CRC_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

function u16(value) {
  const out = Buffer.alloc(2);
  out.writeUInt16LE(value, 0);
  return out;
}

function u32(value) {
  const out = Buffer.alloc(4);
  out.writeUInt32LE(value >>> 0, 0);
  return out;
}

function zipStore(files) {
  const local = [];
  const central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const fileName = Buffer.from(name, 'utf8');
    const data = Buffer.from(text, 'utf8');
    const checksum = crc32(data);
    const header = Buffer.concat([
      u32(0x04034b50), u16(20), u16(0x0800), u16(0), u16(0), u16(0),
      u32(checksum), u32(data.length), u32(data.length), u16(fileName.length), u16(0), fileName,
    ]);
    local.push(header, data);
    central.push(Buffer.concat([
      u32(0x02014b50), u16(20), u16(20), u16(0x0800), u16(0), u16(0), u16(0),
      u32(checksum), u32(data.length), u32(data.length), u16(fileName.length), u16(0), u16(0),
      u16(0), u16(0), u32(0), u32(offset), fileName,
    ]));
    offset += header.length + data.length;
  }
  const directory = Buffer.concat(central);
  return Buffer.concat([
    ...local,
    directory,
    Buffer.concat([
      u32(0x06054b50), u16(0), u16(0), u16(central.length), u16(central.length),
      u32(directory.length), u32(offset), u16(0),
    ]),
  ]);
}

const archive = zipStore({
  [`${ROOT}/plugins.json`]: `${JSON.stringify(CATALOG, null, 2)}\n`,
  [`${ROOT}/plugins/${PLUGIN_ID}/plugin.json`]: `${JSON.stringify(MANIFEST, null, 2)}\n`,
  [`${ROOT}/plugins/${PLUGIN_ID}/index.mjs`]: SOURCE,
  [`${ROOT}/plugins/${PLUGIN_ID}/README.md`]: README,
  [`${ROOT}/plugins/${PLUGIN_ID}/LICENSE`]: LICENSE,
});

const RAW_PREFIX = `/${REPOSITORY}/${COMMIT}/`;
const FILES = new Map([
  ['plugins.json', JSON.stringify(CATALOG, null, 2)],
  [`plugins/${PLUGIN_ID}/plugin.json`, JSON.stringify(MANIFEST, null, 2)],
  [`plugins/${PLUGIN_ID}/index.mjs`, SOURCE],
  [`plugins/${PLUGIN_ID}/README.md`, README],
  [`plugins/${PLUGIN_ID}/LICENSE`, LICENSE],
]);

function json(body) {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

function text(body) {
  return new Response(body, { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } });
}

export function pluginCatalogFetch(input) {
  const url = input instanceof URL ? input : new URL(typeof input === 'string' ? input : input.url);
  if (url.hostname === 'api.github.com') {
    if (url.pathname === `/repos/${REPOSITORY}`) {
      return Promise.resolve(json({
        default_branch: 'main',
        html_url: `https://github.com/${REPOSITORY}`,
        description: 'Official plugins for Mintdit Studio.',
        license: { spdx_id: 'MIT' },
      }));
    }
    if (url.pathname === `/repos/${REPOSITORY}/commits/main`) {
      return Promise.resolve(json({ sha: COMMIT, commit: { committer: { date: '2026-03-01T09:00:00Z' } } }));
    }
  }
  if (url.hostname === 'raw.githubusercontent.com' && url.pathname.startsWith(RAW_PREFIX)) {
    const path = decodeURIComponent(url.pathname.slice(RAW_PREFIX.length));
    const body = FILES.get(path);
    if (body !== undefined) return Promise.resolve(text(body));
  }
  if (url.hostname === 'codeload.github.com' && url.pathname === `/${REPOSITORY}/zip/${COMMIT}`) {
    return Promise.resolve(new Response(archive, { status: 200, headers: { 'content-type': 'application/zip' } }));
  }
  return Promise.resolve(new Response('not found', { status: 404 }));
}
