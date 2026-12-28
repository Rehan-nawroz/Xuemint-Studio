import { readdir, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';

/**
 * Share and publish (BM18): a self-contained `<xuemint-player>` web component, a share page
 * that embeds a rendered film with poster and captions, and a publish folder ready for any
 * static host. The player script is plain JavaScript so the page works without a build step.
 */

export const PLAYER_SCRIPT = `(function () {
  if (typeof customElements === 'undefined' || customElements.get('xuemint-player')) return;
  var STYLE = [
    ':host{display:block;position:relative;background:#000;color:#fff;font:14px/1.4 system-ui,sans-serif;border-radius:10px;overflow:hidden}',
    '.wrap{position:relative;display:block}',
    'video{display:block;width:100%;height:100%;background:#000}',
    '.bar{display:flex;align-items:center;gap:8px;padding:8px 10px;background:rgba(12,14,18,.82);position:absolute;left:0;right:0;bottom:0}',
    '.bar[hidden]{display:none}',
    'button{background:none;border:0;color:#fff;font:inherit;cursor:pointer;padding:4px 6px;border-radius:6px}',
    'button:hover{background:rgba(255,255,255,.14)}',
    '.seek{flex:1;accent-color:#ffb347}',
    '.time{font-variant-numeric:tabular-nums;min-width:92px;text-align:right}'
  ].join('');
  function clock(seconds) {
    var s = Math.max(0, Math.floor(seconds || 0));
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    var mm = String(m).padStart(2, '0'), ss = String(sec).padStart(2, '0');
    return h > 0 ? h + ':' + mm + ':' + ss : m + ':' + ss;
  }
  class XuemintPlayer extends HTMLElement {
    static get observedAttributes() { return ['src', 'poster', 'captions', 'autoplay', 'loop', 'muted', 'controls']; }
    constructor() {
      super();
      var root = this.attachShadow({ mode: 'open' });
      root.innerHTML = '<style>' + STYLE + '</style><div class="wrap" part="wrap"><video part="video" playsinline preload="metadata"></video><div class="bar" part="controls"><button type="button" class="play" aria-label="Play">\\u25B6</button><input class="seek" type="range" min="0" max="1000" value="0" aria-label="Seek"><span class="time">0:00 / 0:00</span><button type="button" class="mute" aria-label="Mute">\\uD83D\\uDD0A</button><button type="button" class="full" aria-label="Fullscreen">\\u26F6</button></div></div>';
      this._root = root;
      this._video = root.querySelector('video');
      this._bar = root.querySelector('.bar');
      this._play = root.querySelector('.play');
      this._seek = root.querySelector('.seek');
      this._time = root.querySelector('.time');
      this._mute = root.querySelector('.mute');
      this._full = root.querySelector('.full');
      this._track = null;
      var self = this;
      this._play.addEventListener('click', function () { if (self._video.paused) { var p = self._video.play(); if (p && p.catch) p.catch(function () {}); } else { self._video.pause(); } });
      this._seek.addEventListener('input', function () { var d = self._video.duration; if (isFinite(d) && d > 0) self._video.currentTime = (Number(self._seek.value) / 1000) * d; });
      this._mute.addEventListener('click', function () { self._video.muted = !self._video.muted; });
      this._full.addEventListener('click', function () { var wrap = root.querySelector('.wrap'); if (wrap.requestFullscreen) wrap.requestFullscreen(); });
      this._video.addEventListener('play', function () { self._play.textContent = '\\u23F8'; self._emit('play'); });
      this._video.addEventListener('pause', function () { self._play.textContent = '\\u25B6'; self._emit('pause'); });
      this._video.addEventListener('ended', function () { self._emit('ended'); });
      this._video.addEventListener('timeupdate', function () { self._sync(); self._emit('timeupdate'); });
      this._video.addEventListener('loadedmetadata', function () { self._sync(); self._emit('loadedmetadata'); });
      this._video.addEventListener('volumechange', function () { self._mute.textContent = self._video.muted ? '\\uD83D\\uDD07' : '\\uD83D\\uDD0A'; self._emit('volumechange'); });
    }
    _emit(name) { this.dispatchEvent(new Event(name)); }
    _sync() {
      var d = this._video.duration;
      var t = this._video.currentTime;
      if (isFinite(d) && d > 0) this._seek.value = String(Math.round((t / d) * 1000));
      this._time.textContent = clock(t) + ' / ' + clock(isFinite(d) ? d : 0);
    }
    _apply() {
      var src = this.getAttribute('src');
      if (src) { if (this._video.getAttribute('src') !== src) this._video.src = src; } else { this._video.removeAttribute('src'); }
      var poster = this.getAttribute('poster');
      if (poster) this._video.poster = poster; else this._video.removeAttribute('poster');
      this._video.autoplay = this.hasAttribute('autoplay');
      this._video.loop = this.hasAttribute('loop');
      this._video.muted = this.hasAttribute('muted');
      this._bar.hidden = this.getAttribute('controls') === 'false';
      var captions = this.getAttribute('captions');
      if (captions) {
        if (!this._track) { this._track = document.createElement('track'); this._track.kind = 'captions'; this._track.default = true; this._track.label = 'Captions'; this._video.appendChild(this._track); }
        if (this._track.getAttribute('src') !== captions) this._track.src = captions;
      } else if (this._track) { this._track.remove(); this._track = null; }
    }
    connectedCallback() { this._apply(); }
    attributeChangedCallback() { if (this.isConnected) this._apply(); }
    play() { return this._video.play(); }
    pause() { this._video.pause(); }
    seek(seconds) { if (isFinite(seconds)) this._video.currentTime = Math.max(0, seconds); }
    get currentTime() { return this._video.currentTime; }
    get duration() { return isFinite(this._video.duration) ? this._video.duration : 0; }
    get paused() { return this._video.paused; }
    get videoElement() { return this._video; }
  }
  customElements.define('xuemint-player', XuemintPlayer);
})();
`;

export type SharePageOptions = {
  title: string;
  /** URL or relative path of the rendered film. */
  video: string;
  poster?: string;
  captions?: string;
  /** External player script URL; when omitted the player script is inlined. */
  playerSrc?: string;
  /** Show a download link for the film (default true on publish pages). */
  download?: boolean;
  /** Extra note under the player, e.g. a date or author. */
  note?: string;
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** A complete share page with the `<xuemint-player>` element, poster, captions and download link. */
export function renderSharePage(options: SharePageOptions): string {
  const title = escapeHtml(options.title);
  const video = escapeHtml(options.video);
  const poster = options.poster === undefined ? '' : ` poster="${escapeHtml(options.poster)}"`;
  const captions = options.captions === undefined ? '' : ` captions="${escapeHtml(options.captions)}"`;
  const script = options.playerSrc === undefined ? `<script>\n${PLAYER_SCRIPT}</script>` : `<script src="${escapeHtml(options.playerSrc)}"></script>`;
  const download =
    options.download === false ? '' : `<p class="download"><a href="${video}" download>Download the film</a></p>`;
  const note = options.note === undefined ? '' : `<p class="note">${escapeHtml(options.note)}</p>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0b0d12; color: #e8ecf4; font: 16px/1.5 system-ui, sans-serif; }
  main { width: min(960px, 92vw); padding: 28px 0; }
  h1 { font-size: 1.4rem; margin: 0 0 14px; }
  xuemint-player { width: 100%; aspect-ratio: 16 / 9; }
  .download { margin: 14px 0 0; }
  .download a { color: #ffb347; }
  .note { color: #9aa4b5; margin: 8px 0 0; }
</style>
</head>
<body>
<main>
<h1>${title}</h1>
<xuemint-player src="${video}"${poster}${captions} controls></xuemint-player>
${download}
${note}
</main>
${script}
</body>
</html>
`;
}

/** The publish folder's index page: external `player.js`, `film` file, poster and captions. */
export function renderPublishIndex(options: SharePageOptions): string {
  return renderSharePage({ ...options, playerSrc: options.playerSrc ?? 'player.js', download: options.download ?? true });
}

const RENDER_EXTENSIONS = new Set(['.mp4', '.webm', '.mov', '.m4v']);

/** The newest rendered film in `<projectDir>/out`, or null when nothing was rendered yet. */
export async function findLatestRender(projectDir: string): Promise<string | null> {
  const outDir = join(projectDir, 'out');
  let names: string[];
  try {
    names = await readdir(outDir);
  } catch {
    return null;
  }
  let best: { path: string; mtimeMs: number } | null = null;
  for (const name of names) {
    if (!RENDER_EXTENSIONS.has(extname(name).toLowerCase())) continue;
    const path = join(outDir, name);
    try {
      const info = await stat(path);
      if (info.isFile() && (best === null || info.mtimeMs > best.mtimeMs)) best = { path, mtimeMs: info.mtimeMs };
    } catch {
      // A file removed while scanning is simply skipped.
    }
  }
  return best?.path ?? null;
}

/** A URL-safe share token (32 hex characters). */
export function shareToken(randomHex: string): string {
  return randomHex.replace(/[^a-f0-9]/gi, '').toLowerCase().slice(0, 32);
}
