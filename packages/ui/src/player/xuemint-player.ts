const STYLE = `
:host { display: block; position: relative; background: #000; color: #fff; font: 14px/1.4 system-ui, sans-serif; border-radius: 10px; overflow: hidden; }
.wrap { position: relative; display: block; }
video { display: block; width: 100%; height: 100%; background: #000; }
.bar { display: flex; align-items: center; gap: 8px; padding: 8px 10px; background: rgba(12, 14, 18, 0.82); position: absolute; left: 0; right: 0; bottom: 0; }
.bar[hidden] { display: none; }
button { background: none; border: 0; color: #fff; font: inherit; cursor: pointer; padding: 4px 6px; border-radius: 6px; }
button:hover { background: rgba(255, 255, 255, 0.14); }
.seek { flex: 1; accent-color: #ffb347; }
.time { font-variant-numeric: tabular-nums; min-width: 92px; text-align: right; }
`;

const PLAY_ICON = '\u25B6';
const PAUSE_ICON = '\u23F8';
const VOLUME_ICON = '\uD83D\uDD0A';
const MUTED_ICON = '\uD83D\uDD07';
const FULLSCREEN_ICON = '\u26F6';

function clock(seconds: number): string {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${minutes}:${ss}`;
}

const MEDIA_EVENTS = ['play', 'pause', 'ended', 'timeupdate', 'loadedmetadata', 'seeked', 'volumechange'] as const;

/**
 * `<xuemint-player>`: a framework-free web component that plays a rendered film with poster,
 * captions track, scrubber, time display, mute and fullscreen. Attributes: `src`, `poster`,
 * `captions`, `autoplay`, `loop`, `muted`, `controls="false"` to hide the bar.
 */
export class XuemintPlayerElement extends HTMLElement {
  static get observedAttributes(): string[] {
    return ['src', 'poster', 'captions', 'autoplay', 'loop', 'muted', 'controls'];
  }

  private readonly root: ShadowRoot;
  private readonly wrap: HTMLElement;
  private readonly video: HTMLVideoElement;
  private readonly bar: HTMLElement;
  private readonly playButton: HTMLButtonElement;
  private readonly seekInput: HTMLInputElement;
  private readonly time: HTMLElement;
  private readonly muteButton: HTMLButtonElement;
  private readonly fullButton: HTMLButtonElement;
  private track: HTMLTrackElement | null = null;

  constructor() {
    super();
    this.root = this.attachShadow({ mode: 'open' });
    this.root.innerHTML = `<style>${STYLE}</style><div class="wrap" part="wrap"><video part="video" playsinline preload="metadata"></video><div class="bar" part="controls"><button type="button" class="play" aria-label="Play">${PLAY_ICON}</button><input class="seek" type="range" min="0" max="1000" value="0" aria-label="Seek"><span class="time">0:00 / 0:00</span><button type="button" class="mute" aria-label="Mute">${VOLUME_ICON}</button><button type="button" class="full" aria-label="Fullscreen">${FULLSCREEN_ICON}</button></div></div>`;
    this.wrap = this.root.querySelector('.wrap')!;
    this.video = this.root.querySelector('video')!;
    this.bar = this.root.querySelector('.bar')!;
    this.playButton = this.root.querySelector('.play')!;
    this.seekInput = this.root.querySelector('.seek')!;
    this.time = this.root.querySelector('.time')!;
    this.muteButton = this.root.querySelector('.mute')!;
    this.fullButton = this.root.querySelector('.full')!;

    this.playButton.addEventListener('click', () => {
      if (this.video.paused) {
        const started = this.video.play();
        if (started !== undefined && typeof started.catch === 'function') started.catch(() => undefined);
      } else {
        this.video.pause();
      }
    });
    this.seekInput.addEventListener('input', () => {
      const duration = this.video.duration;
      if (Number.isFinite(duration) && duration > 0) this.video.currentTime = (Number(this.seekInput.value) / 1000) * duration;
    });
    this.muteButton.addEventListener('click', () => {
      this.video.muted = !this.video.muted;
    });
    this.fullButton.addEventListener('click', () => {
      if (typeof this.wrap.requestFullscreen === 'function') void this.wrap.requestFullscreen();
    });
    this.video.addEventListener('play', () => {
      this.playButton.textContent = PAUSE_ICON;
      this.emit('play');
    });
    this.video.addEventListener('pause', () => {
      this.playButton.textContent = PLAY_ICON;
      this.emit('pause');
    });
    this.video.addEventListener('ended', () => this.emit('ended'));
    this.video.addEventListener('timeupdate', () => {
      this.sync();
      this.emit('timeupdate');
    });
    this.video.addEventListener('loadedmetadata', () => {
      this.sync();
      this.emit('loadedmetadata');
    });
    this.video.addEventListener('seeked', () => this.emit('seeked'));
    this.video.addEventListener('volumechange', () => {
      this.muteButton.textContent = this.video.muted ? MUTED_ICON : VOLUME_ICON;
      this.emit('volumechange');
    });
  }

  private emit(name: string): void {
    this.dispatchEvent(new Event(name));
  }

  private sync(): void {
    const duration = this.video.duration;
    const current = this.video.currentTime;
    if (Number.isFinite(duration) && duration > 0) this.seekInput.value = String(Math.round((current / duration) * 1000));
    this.time.textContent = `${clock(current)} / ${clock(Number.isFinite(duration) ? duration : 0)}`;
  }

  private applyAttributes(): void {
    const src = this.getAttribute('src');
    if (src !== null && src !== '') {
      if (this.video.getAttribute('src') !== src) this.video.src = src;
    } else {
      this.video.removeAttribute('src');
    }
    const poster = this.getAttribute('poster');
    if (poster !== null && poster !== '') this.video.poster = poster;
    else this.video.removeAttribute('poster');
    this.video.autoplay = this.hasAttribute('autoplay');
    this.video.loop = this.hasAttribute('loop');
    this.video.muted = this.hasAttribute('muted');
    this.bar.hidden = this.getAttribute('controls') === 'false';
    const captions = this.getAttribute('captions');
    if (captions !== null && captions !== '') {
      if (this.track === null) {
        this.track = document.createElement('track');
        this.track.kind = 'captions';
        this.track.default = true;
        this.track.label = 'Captions';
        this.video.appendChild(this.track);
      }
      if (this.track.getAttribute('src') !== captions) this.track.src = captions;
    } else if (this.track !== null) {
      this.track.remove();
      this.track = null;
    }
  }

  connectedCallback(): void {
    this.applyAttributes();
  }

  attributeChangedCallback(): void {
    if (this.isConnected) this.applyAttributes();
  }

  play(): Promise<void> {
    return this.video.play();
  }

  pause(): void {
    this.video.pause();
  }

  seek(seconds: number): void {
    if (Number.isFinite(seconds)) this.video.currentTime = Math.max(0, seconds);
  }

  get currentTime(): number {
    return this.video.currentTime;
  }

  get duration(): number {
    return Number.isFinite(this.video.duration) ? this.video.duration : 0;
  }

  get paused(): boolean {
    return this.video.paused;
  }

  get videoElement(): HTMLVideoElement {
    return this.video;
  }
}

/** Register `<xuemint-player>` once; safe to call from any entry point. */
export function defineXuemintPlayer(tag = 'xuemint-player'): void {
  if (typeof customElements === 'undefined' || customElements.get(tag) !== undefined) return;
  customElements.define(tag, XuemintPlayerElement);
}

defineXuemintPlayer();
