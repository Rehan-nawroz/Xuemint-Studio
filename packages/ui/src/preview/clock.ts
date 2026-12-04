export type ClockOptions = {
  duration: number;
  fps: number;
  onFrame: (at: number, frame: number) => void;
  /** The film ran out on its own: a clock that stops itself must hand the playing state back. */
  onEnd?: () => void;
  now?: () => number;
  /** Injected in tests, so a clock never depends on a real animation frame. */
  schedule?: (callback: () => void) => () => void;
};

export type Clock = { start(): void; stop(): void; seek(at: number): void; readonly at: number };

function raf(callback: () => void): () => void {
  if (typeof requestAnimationFrame === 'function') {
    const id = requestAnimationFrame(callback);
    return () => cancelAnimationFrame(id);
  }
  const id = setTimeout(callback, 16);
  return () => clearTimeout(id);
}

/** A wall-clock playback cursor; frames are reported only when the index changes. */
export function createClock(options: ClockOptions): Clock {
  const now = options.now ?? (() => performance.now());
  const schedule = options.schedule ?? raf;
  let at = 0;
  let running = false;
  let base = 0;
  let startedAt = 0;
  let lastFrame = -1;
  let cancel: (() => void) | null = null;

  function frameOf(seconds: number): number {
    return Math.floor(seconds * options.fps);
  }

  function tick(): void {
    if (!running) return;
    const seconds = Math.min(options.duration, base + (now() - startedAt) / 1000);
    at = seconds;
    const frame = frameOf(seconds);
    if (frame !== lastFrame) {
      lastFrame = frame;
      options.onFrame(seconds, frame);
    }
    if (seconds >= options.duration) {
      stop();
      options.onEnd?.();
      return;
    }
    cancel = schedule(tick);
  }

  function start(): void {
    if (running) return;
    running = true;
    base = at;
    startedAt = now();
    lastFrame = -1;
    cancel = schedule(tick);
  }

  function stop(): void {
    running = false;
    cancel?.();
    cancel = null;
  }

  function seek(seconds: number): void {
    at = Math.min(options.duration, Math.max(0, Number.isFinite(seconds) ? seconds : 0));
    lastFrame = frameOf(at);
    if (running) {
      base = at;
      startedAt = now();
    }
    options.onFrame(at, lastFrame);
  }

  return {
    start,
    stop,
    seek,
    get at() {
      return at;
    },
  };
}
