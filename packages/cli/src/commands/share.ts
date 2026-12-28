import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { ProjectStore, PLAYER_SCRIPT, findLatestRender, renderPublishIndex, renderSharePage } from '@xuemint/core';
import { formatVtt, parseSrt } from '@xuemint/schema';
import { probeMedia } from '@xuemint/render';
import { UsageError, value } from '../flags.js';
import type { CliIo } from '../run.js';
import type { ParsedArgs } from '../flags.js';

function posixRelative(fromDir: string, to: string): string {
  return relative(fromDir, to).replace(/\\/g, '/');
}

async function captionsVtt(source: string): Promise<string> {
  const text = await readFile(source, 'utf8');
  return extname(source).toLowerCase() === '.srt' ? formatVtt(parseSrt(text)) : text;
}

/**
 * `share <dir>` writes a self-contained share page (inline `<xuemint-player>` script) next to
 * the rendered film; `publish <dir> --out <folder>` writes a static publish folder with
 * `index.html`, `player.js`, the film, poster, captions and a `share.json` manifest.
 */
export async function shareCommand(parsed: ParsedArgs, io: CliIo, json: boolean): Promise<number> {
  const action = parsed.verb;
  const dir = parsed.positionals[0];
  if ((action !== 'share' && action !== 'publish') || dir === undefined) {
    throw new UsageError(
      'share takes share or publish: xuemint share <dir> [-o share.html] [--video out/film.mp4] [--poster out/poster.jpg] [--captions captions.srt] [--title "..."] [--json] | xuemint publish <dir> --out <folder> [--video ...] [--poster ...] [--captions ...] [--title "..."] [--json]',
    );
  }
  const projectDir = resolve(io.cwd, dir);
  const store = await ProjectStore.open(projectDir, { probe: probeMedia });
  try {
    const project = store.read();
    const title = value(parsed, 'title') ?? project.name;
    const videoGiven = value(parsed, 'video');
    const videoPath = videoGiven === undefined ? await findLatestRender(projectDir) : resolve(projectDir, videoGiven);
    if (videoPath === null) {
      throw new UsageError('No rendered film was found in out/; render the film first or pass --video <path>');
    }
    const posterGiven = value(parsed, 'poster');
    const posterPath = posterGiven === undefined ? null : resolve(projectDir, posterGiven);
    const captionsGiven = value(parsed, 'captions');
    const captionsPath = captionsGiven === undefined ? null : resolve(projectDir, captionsGiven);

    if (action === 'share') {
      const out = resolve(io.cwd, value(parsed, 'out') ?? join(projectDir, 'share.html'));
      const outDir = dirname(out);
      let captionsRef: string | undefined;
      if (captionsPath !== null) {
        if (extname(captionsPath).toLowerCase() === '.srt') {
          const vttPath = join(dirname(captionsPath), `${basename(captionsPath, extname(captionsPath))}.vtt`);
          await writeFile(vttPath, await captionsVtt(captionsPath), 'utf8');
          captionsRef = posixRelative(outDir, vttPath);
        } else {
          captionsRef = posixRelative(outDir, captionsPath);
        }
      }
      const html = renderSharePage({
        title,
        video: posixRelative(outDir, videoPath),
        ...(posterPath === null ? {} : { poster: posixRelative(outDir, posterPath) }),
        ...(captionsRef === undefined ? {} : { captions: captionsRef }),
        download: true,
      });
      await mkdir(outDir, { recursive: true });
      await writeFile(out, html, 'utf8');
      const report = {
        ok: true,
        mode: 'share',
        page: out,
        title,
        video: posixRelative(outDir, videoPath),
        poster: posterPath === null ? null : posixRelative(outDir, posterPath),
        captions: captionsRef ?? null,
      };
      if (json) io.out(JSON.stringify(report));
      else {
        io.out(`Wrote share page ${out}`);
        io.out(`Film: ${report.video}${report.poster === null ? '' : ` · poster: ${report.poster}`}${report.captions === null ? '' : ` · captions: ${report.captions}`}`);
      }
      return 0;
    }

    const outDir = resolve(io.cwd, value(parsed, 'out') ?? join(projectDir, 'publish'));
    await mkdir(outDir, { recursive: true });
    const videoExt = extname(videoPath).toLowerCase();
    const filmName = `film${videoExt}`;
    await copyFile(videoPath, join(outDir, filmName));
    const files = [filmName];
    let posterName: string | null = null;
    if (posterPath !== null) {
      posterName = `poster${extname(posterPath).toLowerCase()}`;
      await copyFile(posterPath, join(outDir, posterName));
      files.push(posterName);
    }
    let captionsName: string | null = null;
    if (captionsPath !== null) {
      captionsName = 'captions.vtt';
      await writeFile(join(outDir, captionsName), await captionsVtt(captionsPath), 'utf8');
      files.push(captionsName);
    }
    await writeFile(join(outDir, 'player.js'), PLAYER_SCRIPT, 'utf8');
    files.push('player.js');
    const html = renderPublishIndex({
      title,
      video: filmName,
      ...(posterName === null ? {} : { poster: posterName }),
      ...(captionsName === null ? {} : { captions: captionsName }),
      download: true,
    });
    await writeFile(join(outDir, 'index.html'), html, 'utf8');
    files.push('index.html');
    const manifest = {
      title,
      video: filmName,
      poster: posterName,
      captions: captionsName,
      createdAt: new Date().toISOString(),
      generator: 'xuemint',
    };
    await writeFile(join(outDir, 'share.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    files.push('share.json');
    const report = { ok: true, mode: 'publish', dir: outDir, title, files, video: filmName, poster: posterName, captions: captionsName };
    if (json) io.out(JSON.stringify(report));
    else {
      io.out(`Published ${title} to ${outDir}`);
      io.out(`Files: ${files.join(', ')}`);
    }
    return 0;
  } finally {
    await store.close();
  }
}
