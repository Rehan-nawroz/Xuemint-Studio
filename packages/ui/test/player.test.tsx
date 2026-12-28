// @vitest-environment jsdom
import './setup.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { XuemintPlayerElement, defineXuemintPlayer } from '../src/player/xuemint-player.js';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('xuemint-player', () => {
  it('registers the custom element and applies attributes to the shadow video', () => {
    defineXuemintPlayer();
    expect(customElements.get('xuemint-player')).toBe(XuemintPlayerElement);
    const player = document.createElement('xuemint-player') as XuemintPlayerElement;
    player.setAttribute('src', 'film.mp4');
    player.setAttribute('poster', 'poster.jpg');
    player.setAttribute('captions', 'captions.vtt');
    player.setAttribute('loop', '');
    player.setAttribute('muted', '');
    document.body.appendChild(player);
    const video = player.shadowRoot!.querySelector('video')!;
    expect(video.getAttribute('src')).toBe('film.mp4');
    expect(video.poster).toContain('poster.jpg');
    expect(video.loop).toBe(true);
    expect(video.muted).toBe(true);
    const track = video.querySelector('track');
    expect(track?.getAttribute('src')).toBe('captions.vtt');
    expect(track?.kind).toBe('captions');
    const bar = player.shadowRoot!.querySelector('.bar') as HTMLElement;
    expect(bar.hidden).toBe(false);
    player.setAttribute('controls', 'false');
    expect(bar.hidden).toBe(true);
    player.removeAttribute('captions');
    expect(video.querySelector('track')).toBeNull();
  });

  it('plays, pauses, seeks and updates the time display', () => {
    const player = document.createElement('xuemint-player') as XuemintPlayerElement;
    player.setAttribute('src', 'film.mp4');
    document.body.appendChild(player);
    const video = player.videoElement;
    let paused = true;
    Object.defineProperty(video, 'paused', { configurable: true, get: () => paused });
    Object.defineProperty(video, 'duration', { configurable: true, value: 10 });
    Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: 0 });
    vi.spyOn(video, 'play').mockImplementation(() => {
      paused = false;
      video.dispatchEvent(new Event('play'));
      return Promise.resolve();
    });
    vi.spyOn(video, 'pause').mockImplementation(() => {
      paused = true;
      video.dispatchEvent(new Event('pause'));
    });
    const events: string[] = [];
    for (const name of ['play', 'pause', 'timeupdate', 'loadedmetadata']) player.addEventListener(name, () => events.push(name));
    const playButton = player.shadowRoot!.querySelector('.play') as HTMLButtonElement;
    playButton.click();
    expect(events).toContain('play');
    expect(player.paused).toBe(false);
    expect(playButton.textContent).toBe('\u23F8');
    playButton.click();
    expect(events).toContain('pause');
    expect(player.paused).toBe(true);
    expect(playButton.textContent).toBe('\u25B6');

    player.seek(4);
    expect(video.currentTime).toBe(4);
    video.dispatchEvent(new Event('timeupdate'));
    expect(player.shadowRoot!.querySelector('.time')!.textContent).toBe('0:04 / 0:10');
    const seek = player.shadowRoot!.querySelector('.seek') as HTMLInputElement;
    seek.value = '500';
    seek.dispatchEvent(new Event('input'));
    expect(video.currentTime).toBe(5);

    const mute = player.shadowRoot!.querySelector('.mute') as HTMLButtonElement;
    mute.click();
    expect(video.muted).toBe(true);
    video.dispatchEvent(new Event('volumechange'));
    expect(mute.textContent).toBe('\uD83D\uDD07');
  });
});
