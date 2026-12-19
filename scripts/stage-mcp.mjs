#!/usr/bin/env node
/**
 * Stage the publishable `xuemint-mcp` npm package from the workspace.
 *
 * Usage: node scripts/stage-mcp.mjs [version]
 *
 * The version comes from `server.json` at the repo root unless one is passed, in which case both
 * `server.json` and the staged package are updated together. Output lands in
 * `tmp/mcp-publish/xuemint-mcp/` ready for `npm publish`. Nothing leaves the machine.
 *
 * The six `@xuemint/*` workspace packages are bundled with esbuild; every third-party runtime
 * dependency is kept external and declared in the staged package.json. Motion fonts are copied to
 * `assets/fonts` because the bundled manifest resolves them relative to its own file URL.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const serverPath = join(root, 'server.json');
const outDir = join(root, 'tmp', 'mcp-publish', 'xuemint-mcp');

const PACKAGE_NAME = 'xuemint-mcp';
const REPO_URL = 'https://github.com/Rehan-nawroz/Xuemint-Studio';
const HOMEPAGE = 'https://xuemint.xyz/';
const WORKSPACES = ['mcp', 'core', 'motion', 'plugins', 'render', 'schema'];
const ENTRIES = [
  { name: 'stdio', banner: undefined },
  { name: 'http', banner: '#!/usr/bin/env node' },
];

function fail(message) {
  console.error(`stage-mcp: ${message}`);
  process.exit(1);
}

function stripV(tag) {
  return tag.replace(/^v/, '');
}

async function resolveVersion() {
  const given = (process.argv[2] ?? process.env.MCP_VERSION ?? '').trim();
  if (given !== '') {
    if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(given)) {
      fail(`"${given}" is not a semver version`);
    }
    return given;
  }
  try {
    const tag = execFileSync('git', ['describe', '--tags', '--abbrev=0'], { cwd: root, encoding: 'utf8' }).trim();
    if (tag !== '') return stripV(tag);
  } catch {
    /* fall through to server.json */
  }
  return null;
}

async function main() {
  const server = JSON.parse(await readFile(serverPath, 'utf8'));
  const requested = await resolveVersion();
  const version = requested ?? server.version;
  if (typeof version !== 'string' || version === '') fail('no version found in server.json');

  if (version !== server.version) {
    server.version = version;
    for (const pkg of server.packages ?? []) {
      if (pkg.registryType === 'npm') pkg.version = version;
    }
    await writeFile(serverPath, `${JSON.stringify(server, null, 2)}\n`, 'utf8');
    console.log(`server.json → version ${version}`);
  }

  if (!/^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/i.test(server.name)) {
    fail(`server.json name "${server.name}" does not look like a registry namespace/name`);
  }
  if (server.name.startsWith('com.') && !server.name.startsWith('xyz.xuemint/')) {
    console.warn(`stage-mcp: note: registry name is ${server.name}`);
  }
  if ([...server.description].length > 100) fail('server.json description must be at most 100 characters');
  const npmPackage = (server.packages ?? []).find((pkg) => pkg.registryType === 'npm');
  if (npmPackage === undefined) fail('server.json has no npm package entry');
  if (npmPackage.identifier !== PACKAGE_NAME) {
    fail(`server.json npm identifier "${npmPackage.identifier}" must match staged package name "${PACKAGE_NAME}"`);
  }
  if (npmPackage.version !== version) fail('server.json npm package version does not match server version');

  // Third-party runtime dependencies of every bundled workspace package.
  const dependencies = {};
  for (const name of WORKSPACES) {
    const manifest = JSON.parse(await readFile(join(root, 'packages', name, 'package.json'), 'utf8'));
    for (const [dep, range] of Object.entries(manifest.dependencies ?? {})) {
      if (range.startsWith('workspace:')) continue;
      const existing = dependencies[dep];
      if (existing !== undefined && existing !== range) {
        fail(`conflicting ranges for ${dep}: ${existing} vs ${range}`);
      }
      dependencies[dep] = range;
    }
  }
  const external = Object.keys(dependencies).sort();
  const sortedDeps = Object.fromEntries(external.map((dep) => [dep, dependencies[dep]]));

  const esbuild = await import(pathToFileURL(createRequire(join(root, 'packages', 'desktop', 'package.json')).resolve('esbuild')).href);

  await rm(outDir, { recursive: true, force: true });
  await mkdir(join(outDir, 'dist'), { recursive: true });

  for (const entry of ENTRIES) {
    await esbuild.build({
      absWorkingDir: root,
      entryPoints: [join(root, 'packages', 'mcp', 'src', `${entry.name}.ts`)],
      outfile: join(outDir, 'dist', `${entry.name}.js`),
      bundle: true,
      splitting: false,
      format: 'esm',
      platform: 'node',
      target: 'node22',
      external,
      legalComments: 'none',
      logLevel: 'warning',
      ...(entry.banner === undefined ? {} : { banner: { js: entry.banner } }),
    });
  }

  for (const entry of ENTRIES) {
    await chmod(join(outDir, 'dist', `${entry.name}.js`), 0o755);
  }

  const fontsDir = join(root, 'packages', 'motion', 'assets', 'fonts');
  if (existsSync(fontsDir)) {
    await cp(fontsDir, join(outDir, 'assets', 'fonts'), { recursive: true });
  } else {
    fail('missing packages/motion/assets/fonts — motion renders would fall back to system fonts');
  }

  await cp(join(root, 'LICENSE'), join(outDir, 'LICENSE'));

  const pkg = {
    name: PACKAGE_NAME,
    version,
    mcpName: server.name,
    description: server.description,
    license: 'SEE LICENSE IN LICENSE',
    type: 'module',
    bin: { 'xuemint-mcp': 'dist/stdio.js', 'xuemint-mcp-http': 'dist/http.js' },
    main: './dist/stdio.js',
    files: ['dist', 'assets', 'LICENSE', 'README.md'],
    engines: { node: '>=22' },
    keywords: ['mcp', 'model-context-protocol', 'video-editor', 'ffmpeg', 'remotion', 'ai-agent'],
    repository: { type: 'git', url: `git+${REPO_URL}.git` },
    homepage: HOMEPAGE,
    bugs: { url: `${REPO_URL}/issues` },
    dependencies: sortedDeps,
  };
  await writeFile(join(outDir, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');

  const readme = `# xuemint-mcp

The MCP server for [Xuemint Studio](${HOMEPAGE}) — an AI video editor where the agent does the
editing and you stay the director. **33 tools** for planning, cutting, grading, captioning,
Remotion motion graphics, rendering with FFmpeg, and inspecting the finished film.

## Run it

\`\`\`json
{
  "mcpServers": {
    "xuemint": {
      "command": "npx",
      "args": ["-y", "${PACKAGE_NAME}"],
      "env": { "XUEMINT_AUTHOR": "agent:my-agent" }
    }
  }
}
\`\`\`

Streamable HTTP on loopback is also available: \`XUEMINT_MCP_TOKEN=<16+ chars> xuemint-mcp-http\`.

## What it needs

- **Node.js 22 or newer.**
- **FFmpeg and FFprobe** on \`PATH\`, or set \`XUEMINT_FFMPEG\` and \`XUEMINT_FFPROBE\` to their paths.
  Rendering, probing, loudness checks and contact sheets use them.
- Each tool takes a \`project\` directory (an existing Xuemint project, or one created with
  \`project_create\`). The server is stateless; the project folder is the state.

## Tools

- **Project & timeline** — create/open a project, add tracks, add clips, trim, move, split, remove,
  set text, filters, effects, transitions, stickers, captions, and undo revisions.
- **Media & render** — probe media, import assets, render the timeline, generate sticker art.
- **Motion graphics (Remotion)** — \`motion_init\`, \`motion_write\`, \`motion_remove\`,
  \`motion_stage\`, \`motion_still\`, \`motion_score\`, \`motion_render\`, \`film_inspect\`.
- **Plugins & canvas** — install and inspect plugins, review and apply canvas plans.

Tool results share one shape: \`{ ok, revision?, data }\` or \`{ ok: false, code, message, details? }\`.

## License

Source-available under the Xuemint Studio EULA — see \`LICENSE\` in this package. Not open source.
`;
  await writeFile(join(outDir, 'README.md'), readme, 'utf8');

  console.log(`staged ${PACKAGE_NAME}@${version} with mcpName "${pkg.mcpName}"`);
  console.log(`  ${outDir}`);
  console.log(`  bundled: @xuemint/{${WORKSPACES.join(',')}}`);
  console.log(`  external deps: ${external.join(', ')}`);
  console.log('\nNext:');
  console.log(`  cd "${outDir}" && npm publish --access public`);
  console.log(`  mcp-publisher publish "${serverPath}"`);
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
