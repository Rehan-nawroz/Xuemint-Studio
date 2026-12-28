import { deflateSync } from 'node:zlib';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const root = new URL('.', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const assets = join(root, 'assets');
mkdirSync(assets, { recursive: true });

const images = [
  ['morning-dune', ['#F4E3C3', '#C97B4A'], '#FFD79A', 640, 360, 'Warm sand tones for openings and titles.'],
  ['sea-glass', ['#CFEAE4', '#3D7C78'], '#F4FFF9', 640, 360, 'Cool coastal color for calm passages.'],
  ['night-grid', ['#111827', '#1E3A8A'], '#7DD3FC', 640, 360, 'A dark field with a cool glow.'],
  ['clay-study', ['#E7C6B1', '#8C4A3C'], '#F6E3D3', 640, 800, 'Portrait texture in clay and cream.'],
  ['paper-sky', ['#F2F6FA', '#A9C7DF'], '#FFFFFF', 640, 360, 'Pale air for interviews and inserts.'],
  ['signal-bloom', ['#1A1025', '#5B2A67'], '#FF7AA2', 640, 360, 'Night color with a rose highlight.'],
  ['quiet-field', ['#DDE7C7', '#6A8E4E'], '#F7F4D5', 640, 360, 'Green ground for outdoor scenes.'],
  ['amber-fold', ['#3B1F0B', '#B5651D'], '#FFC46B', 640, 360, 'Deep amber for warm interiors.'],
  ['moss-light', ['#10231B', '#3E6B4F'], '#B8E0C0', 640, 800, 'Shaded green in a portrait frame.'],
  ['chalk-lines', ['#E8E6E1', '#B8B2A7'], '#FFFFFF', 640, 800, 'Soft neutral for typography beds.'],
  ['copper-tide', ['#2A1A16', '#8C4E36'], '#F0A46B', 640, 360, 'Copper light over a dark tide.'],
  ['blue-hour', ['#0B1B33', '#345B8C'], '#A9C9FF', 640, 800, 'Late blue for closing passages.'],
];

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = (c & 1) === 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const name = Buffer.from(type, 'ascii');
  const body = Buffer.concat([name, data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function hex(value) {
  return [1, 3, 5].map((at) => Number.parseInt(value.slice(at, at + 2), 16));
}

function png(file, width, height, top, bottom, accent, seed) {
  const [tr, tg, tb] = hex(top);
  const [br, bg, bb] = hex(bottom);
  const [ar, ag, ab] = hex(accent);
  const rows = [];
  const cx = width * (0.3 + ((seed * 17) % 40) / 100);
  const cy = height * (0.25 + ((seed * 29) % 50) / 100);
  for (let y = 0; y < height; y += 1) {
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width; x += 1) {
      const t = y / Math.max(1, height - 1);
      const wave = 0.04 * Math.sin((x + seed * 13) / 38) + 0.03 * Math.cos((y + seed * 7) / 51);
      const dx = (x - cx) / width;
      const dy = (y - cy) / height;
      const glow = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy) * 2.4) ** 2;
      const mix = Math.max(0, Math.min(1, t + wave));
      const at = 1 + x * 3;
      row[at] = Math.round(tr + (br - tr) * mix + (ar - tr) * glow * 0.35);
      row[at + 1] = Math.round(tg + (bg - tg) * mix + (ag - tg) * glow * 0.35);
      row[at + 2] = Math.round(tb + (bb - tb) * mix + (ab - tb) * glow * 0.35);
    }
    rows.push(row);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const data = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.concat(rows), { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
  writeFileSync(join(assets, `${file}.png`), data);
}

const imageFiles = new Map();
images.forEach(([id, colors, accent, width, height], index) => {
  png(id, width, height, colors[0], colors[1], accent, index + 1);
  imageFiles.set(id, join(assets, `${id}.png`));
});

const clips = [
  ['slow-drift', 'morning-dune', 4],
  ['soft-pulse', 'signal-bloom', 4],
  ['window-light', 'paper-sky', 5],
  ['field-lines', 'quiet-field', 4],
  ['night-rain', 'night-grid', 5],
  ['paper-orbit', 'blue-hour', 4],
];
for (const [id, source, seconds] of clips) {
  const result = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-loop', '1', '-i', imageFiles.get(source), '-vf', `scale=1280:720,zoompan=z='min(zoom+0.0009,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${seconds * 24}:s=640x360:fps=24,format=yuv420p`, '-frames:v', String(seconds * 24), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-movflags', '+faststart', '-an', join(assets, `${id}.mp4`)], { stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

/* ---- audio: the six quiet tone beds, then the tagged SFX and music catalogue ---- */
const TAU = Math.PI * 2;
const SR = 44100;
const clamp01 = (value) => Math.max(0, Math.min(1, value));
const titleOf = (id) => id.split('-').map((part) => part[0].toUpperCase() + part.slice(1)).join(' ');

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Write one stereo 16-bit PCM WAV from a sample function and encode it to mp3. */
function writeAudio(name, seconds, peak, fn) {
  const n = Math.max(1, Math.round(seconds * SR));
  const data = Buffer.alloc(44 + n * 4);
  data.write('RIFF', 0, 'ascii');
  data.writeUInt32LE(36 + n * 4, 4);
  data.write('WAVE', 8, 'ascii');
  data.write('fmt ', 12, 'ascii');
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(2, 22);
  data.writeUInt32LE(SR, 24);
  data.writeUInt32LE(SR * 4, 28);
  data.writeUInt16LE(4, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36, 'ascii');
  data.writeUInt32LE(n * 4, 40);
  const buf = new Float32Array(n * 2);
  let max = 0;
  for (let i = 0; i < n; i += 1) {
    const [l, r] = fn(i / SR, i);
    buf[i * 2] = l;
    buf[i * 2 + 1] = r;
    max = Math.max(max, Math.abs(l), Math.abs(r));
  }
  const gain = max > 1e-6 ? peak / max : 1;
  for (let i = 0; i < n; i += 1) {
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, buf[i * 2] * gain)) * 32767), 44 + i * 4);
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, buf[i * 2 + 1] * gain)) * 32767), 46 + i * 4);
  }
  const wav = join(assets, `${name}.wav`);
  writeFileSync(wav, data);
  const result = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', wav, '-c:a', 'libmp3lame', '-b:a', '128k', join(assets, `${name}.mp3`)], { stdio: 'inherit' });
  rmSync(wav, { force: true });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

/* A noise whoosh: low-passed noise with a moving cutoff and a bell envelope. */
function whoosh({ dur, seed, f0, f1, power = 1.6, tilt = 0.5 }) {
  const rand = mulberry32(seed);
  let lpL = 0;
  let lpR = 0;
  let bpL = 0;
  let bpR = 0;
  return (t) => {
    const p = clamp01(t / dur);
    const env = Math.pow(Math.sin(Math.PI * Math.pow(p, 0.85)), power);
    const alpha = clamp01((TAU * (f0 + (f1 - f0) * p)) / SR);
    const nL = rand() * 2 - 1;
    const nR = rand() * 2 - 1;
    lpL += alpha * (nL - lpL);
    lpR += alpha * (nR - lpR);
    bpL += alpha * (lpL - bpL);
    bpR += alpha * (lpR - bpR);
    return [(lpL - bpL * tilt) * env, (lpR - bpR * tilt) * env];
  };
}

/* An impact: a sine sweeping from f0 down to f1 with an exponential decay, a noise snap and optional inharmonic partials. */
function impact({ seed, f0, f1, sweep = 22, decay = 9, noise = 0.25, noiseDecay = 110, partials = [], body = 1 }) {
  const rand = mulberry32(seed);
  return (t) => {
    const env = Math.exp(-t * decay) * Math.min(1, t / 0.0015);
    const phase = TAU * (f1 * t + ((f0 - f1) * (1 - Math.exp(-t * sweep))) / sweep);
    let s = Math.sin(phase) * env * body;
    for (const [ratio, level, dec] of partials) s += Math.sin(TAU * f0 * ratio * t) * Math.exp(-t * dec) * level * Math.min(1, t / 0.001);
    const snap = (rand() * 2 - 1) * Math.exp(-t * noiseDecay) * noise;
    return [s + snap, s + snap];
  };
}

/* A riser: a rising tone plus noise that opens up, with a power envelope. */
function riser({ dur, seed, f0, f1, tone = 0.45, noise = 0.55, power = 2.2 }) {
  const rand = mulberry32(seed);
  let lp = 0;
  return (t) => {
    const p = clamp01(t / dur);
    const env = Math.pow(p, power) * Math.min(1, (dur - t) / 0.015);
    const f = f0 + (f1 - f0) * p * p;
    const alpha = clamp01((TAU * (300 + 4200 * p)) / SR);
    lp += alpha * (rand() * 2 - 1 - lp);
    const s = (Math.sin(TAU * f * t) * tone + lp * noise) * env;
    return [s, s];
  };
}

/* A short foley click: two decaying sines plus a little noise. */
function click({ f1, f2, decay = 210, noise = 0.2, len = 0.08 }) {
  const rand = mulberry32(Math.round(f1));
  return (t) => {
    const env = Math.exp(-t * decay) * Math.min(1, t / 0.0004) * Math.min(1, (len - t) / 0.004);
    const s = (Math.sin(TAU * f1 * t) * 0.65 + Math.sin(TAU * f2 * t) * 0.35 + (rand() * 2 - 1) * noise) * env;
    return [s, s];
  };
}

/* A drum loop: kick on 1 and 3, snare on 2 and 4, hats on the eighths. */
function drums({ bpm, bars = 2, seed = 1 }) {
  const beat = 60 / bpm;
  const rand = mulberry32(seed);
  return (t) => {
    const local = t % beat;
    const inBar = Math.floor(t / beat) % 4;
    let s = 0;
    if (inBar === 0 || inBar === 2) {
      const f = 48 + 95 * Math.exp(-local * 28);
      s += Math.sin(TAU * f * local) * Math.exp(-local * 12) * Math.min(1, local / 0.0015) * 0.95;
    }
    if (inBar === 1 || inBar === 3) {
      s += ((rand() * 2 - 1) * Math.exp(-local * 26) * 0.55 + Math.sin(TAU * 185 * local) * Math.exp(-local * 20) * 0.4) * Math.min(1, local / 0.001);
    }
    const half = local % (beat / 2);
    s += (rand() * 2 - 1) * Math.exp(-half * 95) * 0.16;
    return [s, s];
  };
}

/* A music bed: a four-chord pad, a pulsing bass and a soft kick on a loopable bar grid. */
function bed({ bpm, bars = 4, root = 48, mood = 'warm', seed = 1 }) {
  const beat = 60 / bpm;
  const bar = beat * 4;
  const rand = mulberry32(seed);
  const progressions = {
    warm: [[0, 4, 7, 11], [9, 12, 16, 19], [5, 9, 12, 16], [7, 11, 14, 19]],
    kinetic: [[0, 3, 7, 10], [5, 8, 12, 15], [7, 10, 14, 17], [3, 7, 10, 14]],
    cinematic: [[0, 3, 7, 14], [-4, 0, 3, 10], [-2, 2, 5, 12], [0, 7, 12, 19]],
    lofi: [[0, 4, 7, 10], [5, 9, 12, 16], [2, 5, 9, 12], [7, 11, 14, 17]],
  };
  const chords = progressions[mood];
  const midi = (m) => 440 * 2 ** ((m - 69) / 12);
  return (t) => {
    const chord = chords[Math.floor(t / bar) % chords.length];
    const barPos = (t % bar) / bar;
    const env = 0.55 + 0.45 * Math.sin(Math.PI * barPos);
    let sL = 0;
    let sR = 0;
    for (let n = 0; n < chord.length; n += 1) {
      const hz = midi(root + chord[n]);
      const detune = (n % 2 === 0 ? 1 : -1) * 0.002;
      sL += Math.sin(TAU * hz * (1 + detune) * t) * 0.12 * env;
      sR += Math.sin(TAU * hz * (1 - detune) * t) * 0.12 * env;
    }
    const local = t % beat;
    const bassHz = midi(root - 12 + chord[0]);
    const bass = Math.sin(TAU * bassHz * t) * Math.exp(-local * 4) * 0.24;
    sL += bass;
    sR += bass;
    const beatIndex = Math.floor(t / beat) % 4;
    if (beatIndex === 0 || beatIndex === 2) {
      const f = 50 + 80 * Math.exp(-local * 26);
      const kick = Math.sin(TAU * f * local) * Math.exp(-local * 13) * 0.5;
      sL += kick;
      sR += kick;
    }
    if (local >= beat / 2) {
      const hat = (rand() * 2 - 1) * Math.exp(-(local - beat / 2) * 80) * 0.07;
      sL += hat;
      sR += hat;
    }
    return [sL, sR];
  };
}

/* Ambience beds: filtered noise with slow movement and sparse events. */
function ambience(kind, seed) {
  const rand = mulberry32(seed);
  let lpL = 0;
  let lpR = 0;
  let hpL = 0;
  let hpR = 0;
  let crackle = 0;
  let crackleEnv = 0;
  return (t) => {
    const nL = rand() * 2 - 1;
    const nR = rand() * 2 - 1;
    if (kind === 'rain') {
      lpL += 0.35 * (nL - lpL);
      lpR += 0.35 * (nR - lpR);
      hpL += 0.02 * (lpL - hpL);
      hpR += 0.02 * (lpR - hpR);
      const drop = rand() < 0.0025 ? (rand() * 2 - 1) * 0.8 : 0;
      return [(lpL - hpL) * 0.8 + drop, (lpR - hpR) * 0.8 + drop * 0.7];
    }
    if (kind === 'wind') {
      const gust = 0.55 + 0.45 * Math.sin(TAU * 0.13 * t + 0.7) * Math.sin(TAU * 0.07 * t);
      lpL += 0.03 * (nL - lpL);
      lpR += 0.03 * (nR - lpR);
      return [lpL * gust * 2.2, lpR * gust * 2.2];
    }
    if (kind === 'fire') {
      lpL += 0.05 * (nL - lpL);
      lpR += 0.05 * (nR - lpR);
      if (rand() < 0.004) {
        crackle = (rand() * 2 - 1) * (0.4 + rand() * 0.6);
        crackleEnv = 1;
      }
      crackleEnv *= 0.9985;
      const c = crackle * crackleEnv * 0.9;
      return [lpL * 1.6 + c, lpR * 1.6 + c * 0.8];
    }
    if (kind === 'thunder') {
      const swell = Math.min(1, t / 0.25) * Math.exp(-Math.max(0, t - 0.4) * 0.9);
      lpL += 0.012 * (nL - lpL);
      lpR += 0.012 * (nR - lpR);
      const crack = t < 0.12 ? (rand() * 2 - 1) * Math.exp(-t * 30) * 0.8 : 0;
      return [lpL * swell * 4 + crack, lpR * swell * 4 + crack * 0.85];
    }
    if (kind === 'room') {
      lpL += 0.02 * (nL - lpL);
      lpR += 0.02 * (nR - lpR);
      return [lpL * 0.8, lpR * 0.8];
    }
    /* city: a low hum plus distant traffic noise */
    lpL += 0.02 * (nL - lpL);
    lpR += 0.02 * (nR - lpR);
    const hum = Math.sin(TAU * 50 * t) * 0.12 + Math.sin(TAU * 100 * t) * 0.06;
    return [lpL * 1.4 + hum, lpR * 1.4 + hum];
  };
}

const tones = [
  ['warm-pad', [220, 277.18, 329.63], 0],
  ['night-air', [174.61, 220, 261.63], 1],
  ['signal-tone', [440, 660], 2],
  ['tone-soft-pulse', [130.81, 196, 261.63], 3],
  ['low-tide', [98, 146.83, 196], 4],
  ['glass-bell', [523.25, 659.25, 783.99], 5],
];
for (const [id, notes, index] of tones) {
  const expression = notes.map((note, at) => `${0.10 / (at + 1)}*sin(2*PI*${note}*t+${index + at})`).join('+');
  const tremolo = index === 3 ? ',tremolo=f=0.5:d=0.35' : '';
  const result = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `aevalsrc=${expression}:s=44100:d=6`, '-af', `afade=t=in:st=0:d=0.5,afade=t=out:st=5.2:d=0.8${tremolo}`, '-c:a', 'libmp3lame', '-b:a', '128k', join(assets, `${id}.mp3`)], { stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const audio = tones.map(([id]) => ({
  id,
  name: titleOf(id),
  category: 'tone',
  tags: ['tone', 'bed', 'synth'],
  bpm: null,
  loop: true,
  duration: 6,
  description: 'A quiet synthesized tone bed.',
}));

/* SFX and music items: each one is synthesized into assets/<id>.mp3 and carries tags, a category and an optional BPM. */
const sfx = [
  /* whooshes */
  { id: 'whoosh-soft', category: 'whoosh', tags: ['whoosh', 'sweep', 'transition'], duration: 0.9, peak: 0.8, description: 'A soft airy whoosh for transitions.', synth: () => whoosh({ dur: 0.9, seed: 11, f0: 300, f1: 2600, power: 1.5 }) },
  { id: 'whoosh-fast', category: 'whoosh', tags: ['whoosh', 'fast', 'transition'], duration: 0.5, peak: 0.85, description: 'A quick bright whoosh for fast cuts.', synth: () => whoosh({ dur: 0.5, seed: 12, f0: 600, f1: 5200, power: 1.2, tilt: 0.3 }) },
  { id: 'whoosh-deep', category: 'whoosh', tags: ['whoosh', 'deep', 'cinematic'], duration: 1.2, peak: 0.8, description: 'A low, heavy whoosh for dramatic moves.', synth: () => whoosh({ dur: 1.2, seed: 13, f0: 120, f1: 900, power: 1.8 }) },
  { id: 'whoosh-rise', category: 'whoosh', tags: ['whoosh', 'riser', 'build'], duration: 1.4, peak: 0.8, description: 'A rising whoosh that builds into a cut.', synth: () => riser({ dur: 1.4, seed: 14, f0: 180, f1: 900, tone: 0.25, noise: 0.75, power: 1.8 }) },
  /* impacts */
  { id: 'impact-sub', category: 'impact', tags: ['impact', 'hit', 'sub', 'boom'], duration: 0.9, peak: 0.9, description: 'A deep sub impact for hard cuts.', synth: () => impact({ seed: 21, f0: 120, f1: 38, sweep: 24, decay: 7, noise: 0.18, noiseDecay: 120 }) },
  { id: 'impact-punch', category: 'impact', tags: ['impact', 'hit', 'punch'], duration: 0.45, peak: 0.9, description: 'A tight mid punch for beat hits.', synth: () => impact({ seed: 22, f0: 190, f1: 70, sweep: 30, decay: 14, noise: 0.35, noiseDecay: 90 }) },
  { id: 'impact-metal', category: 'impact', tags: ['impact', 'metal', 'clang'], duration: 1.1, peak: 0.85, description: 'A ringing metal clang for trailer hits.', synth: () => impact({ seed: 23, f0: 320, f1: 180, sweep: 18, decay: 4.5, noise: 0.2, noiseDecay: 60, partials: [[1.71, 0.35, 5], [2.53, 0.25, 6.5], [3.86, 0.18, 8]], body: 0.6 }) },
  { id: 'hit-snap', category: 'impact', tags: ['hit', 'snap', 'foley'], duration: 0.25, peak: 0.85, description: 'A short snap for accents and cuts.', synth: () => impact({ seed: 24, f0: 900, f1: 400, sweep: 60, decay: 30, noise: 0.7, noiseDecay: 160, body: 0.4 }) },
  { id: 'boom-cinematic', category: 'impact', tags: ['impact', 'boom', 'cinematic', 'trailer'], duration: 1.8, peak: 0.92, description: 'A long cinematic boom for big moments.', synth: () => impact({ seed: 25, f0: 70, f1: 28, sweep: 14, decay: 3.2, noise: 0.22, noiseDecay: 40, body: 1.1 }) },
  /* risers and drops */
  { id: 'riser-noise', category: 'riser', tags: ['riser', 'build', 'tension'], duration: 1.6, peak: 0.85, description: 'A noise riser that builds tension.', synth: () => riser({ dur: 1.6, seed: 31, f0: 200, f1: 1200, tone: 0.1, noise: 0.9, power: 2.4 }) },
  { id: 'riser-tone', category: 'riser', tags: ['riser', 'tone', 'build'], duration: 1.6, peak: 0.8, description: 'A pitched riser for builds.', synth: () => riser({ dur: 1.6, seed: 32, f0: 180, f1: 1100, tone: 0.8, noise: 0.2, power: 2.2 }) },
  { id: 'riser-tension', category: 'riser', tags: ['riser', 'tension', 'cinematic'], duration: 2.0, peak: 0.85, description: 'A long tense riser for cinematic builds.', synth: () => riser({ dur: 2.0, seed: 33, f0: 140, f1: 700, tone: 0.5, noise: 0.5, power: 2.6 }) },
  { id: 'drop-bass', category: 'impact', tags: ['drop', 'bass', 'impact'], duration: 1.0, peak: 0.9, description: 'A bass drop for the moment after a riser.', synth: () => impact({ seed: 34, f0: 95, f1: 32, sweep: 16, decay: 5, noise: 0.15, noiseDecay: 80 }) },
  /* foley */
  { id: 'click-ui', category: 'foley', tags: ['foley', 'click', 'ui'], duration: 0.08, peak: 0.8, description: 'A crisp UI click.', synth: () => click({ f1: 2400, f2: 4900, decay: 210, noise: 0.2, len: 0.08 }) },
  { id: 'type-key', category: 'foley', tags: ['foley', 'type', 'keyboard'], duration: 0.06, peak: 0.75, description: 'A keyboard key press.', synth: () => click({ f1: 1750, f2: 4100, decay: 240, noise: 0.25, len: 0.06 }) },
  { id: 'footstep-gravel', category: 'foley', tags: ['foley', 'footstep', 'gravel'], duration: 0.3, peak: 0.8, description: 'A footstep on gravel.', synth: () => { const rand = mulberry32(41); let lp = 0; return (t) => { const env = Math.exp(-t * 16) * Math.min(1, t / 0.004); lp += 0.25 * (rand() * 2 - 1 - lp); const s = (lp * 1.4 + Math.sin(TAU * 70 * t) * 0.4) * env; return [s, s]; }; } },
  { id: 'door-knock', category: 'foley', tags: ['foley', 'knock', 'door'], duration: 0.5, peak: 0.85, description: 'Three knocks on a door.', synth: () => { const rand = mulberry32(42); return (t) => { let s = 0; for (const at of [0, 0.16, 0.32]) { const u = t - at; if (u >= 0 && u < 0.12) s += (Math.sin(TAU * 95 * u) * 0.8 + (rand() * 2 - 1) * 0.3) * Math.exp(-u * 34) * Math.min(1, u / 0.002); } return [s, s]; }; } },
  { id: 'paper-rustle', category: 'foley', tags: ['foley', 'paper', 'rustle'], duration: 0.6, peak: 0.7, description: 'A paper rustle for page turns.', synth: () => { const rand = mulberry32(43); let hp = 0; let prev = 0; return (t) => { const env = Math.sin(Math.PI * clamp01(t / 0.6)) ** 1.4; const n = rand() * 2 - 1; hp = n - prev; prev = n * 0.7; const s = hp * env * (0.6 + 0.4 * Math.sin(TAU * 9 * t)); return [s, s]; }; } },
  { id: 'camera-shutter', category: 'foley', tags: ['foley', 'camera', 'shutter'], duration: 0.25, peak: 0.85, description: 'A camera shutter click.', synth: () => { const rand = mulberry32(44); return (t) => { let s = 0; for (const at of [0, 0.09]) { const u = t - at; if (u >= 0 && u < 0.05) s += ((rand() * 2 - 1) * 0.7 + Math.sin(TAU * 3100 * u) * 0.4) * Math.exp(-u * 160) * Math.min(1, u / 0.0005); } return [s, s]; }; } },
  /* ambience */
  { id: 'ambience-rain', category: 'ambience', tags: ['ambience', 'rain', 'weather'], duration: 6, peak: 0.6, loop: true, description: 'Steady rain ambience for a loop.', synth: () => ambience('rain', 51) },
  { id: 'ambience-wind', category: 'ambience', tags: ['ambience', 'wind', 'weather'], duration: 6, peak: 0.6, loop: true, description: 'Gusting wind ambience.', synth: () => ambience('wind', 52) },
  { id: 'ambience-fire', category: 'ambience', tags: ['ambience', 'fire', 'crackle'], duration: 6, peak: 0.6, loop: true, description: 'A crackling fire ambience.', synth: () => ambience('fire', 53) },
  { id: 'ambience-thunder', category: 'ambience', tags: ['ambience', 'thunder', 'storm'], duration: 4, peak: 0.8, description: 'A rolling thunder rumble.', synth: () => ambience('thunder', 54) },
  { id: 'ambience-room', category: 'ambience', tags: ['ambience', 'room', 'tone'], duration: 6, peak: 0.35, loop: true, description: 'A quiet room tone bed.', synth: () => ambience('room', 55) },
  { id: 'ambience-city', category: 'ambience', tags: ['ambience', 'city', 'urban'], duration: 6, peak: 0.55, loop: true, description: 'A distant city hum.', synth: () => ambience('city', 56) },
  /* drums */
  { id: 'drums-90', category: 'drums', tags: ['drums', 'beat', 'loop', 'bpm'], bpm: 90, loop: true, duration: (8 * 60) / 90, peak: 0.9, description: 'A two-bar drum loop at 90 BPM.', synth: () => drums({ bpm: 90, bars: 2, seed: 61 }) },
  { id: 'drums-100', category: 'drums', tags: ['drums', 'beat', 'loop', 'bpm'], bpm: 100, loop: true, duration: (8 * 60) / 100, peak: 0.9, description: 'A two-bar drum loop at 100 BPM.', synth: () => drums({ bpm: 100, bars: 2, seed: 62 }) },
  { id: 'drums-120', category: 'drums', tags: ['drums', 'beat', 'loop', 'bpm'], bpm: 120, loop: true, duration: (8 * 60) / 120, peak: 0.9, description: 'A two-bar drum loop at 120 BPM.', synth: () => drums({ bpm: 120, bars: 2, seed: 63 }) },
  { id: 'drums-128', category: 'drums', tags: ['drums', 'beat', 'loop', 'bpm'], bpm: 128, loop: true, duration: (8 * 60) / 128, peak: 0.9, description: 'A two-bar drum loop at 128 BPM.', synth: () => drums({ bpm: 128, bars: 2, seed: 64 }) },
  { id: 'drums-140', category: 'drums', tags: ['drums', 'beat', 'loop', 'bpm'], bpm: 140, loop: true, duration: (8 * 60) / 140, peak: 0.9, description: 'A two-bar drum loop at 140 BPM.', synth: () => drums({ bpm: 140, bars: 2, seed: 65 }) },
  /* music beds */
  { id: 'bed-warm-90', category: 'music', tags: ['music', 'bed', 'loop', 'bpm', 'warm'], bpm: 90, loop: true, duration: (16 * 60) / 90, peak: 0.8, description: 'A warm four-bar music bed at 90 BPM.', synth: () => bed({ bpm: 90, bars: 4, root: 48, mood: 'warm', seed: 71 }) },
  { id: 'bed-kinetic-120', category: 'music', tags: ['music', 'bed', 'loop', 'bpm', 'kinetic'], bpm: 120, loop: true, duration: (16 * 60) / 120, peak: 0.8, description: 'A kinetic four-bar music bed at 120 BPM.', synth: () => bed({ bpm: 120, bars: 4, root: 50, mood: 'kinetic', seed: 72 }) },
  { id: 'bed-cinematic-80', category: 'music', tags: ['music', 'bed', 'loop', 'bpm', 'cinematic'], bpm: 80, loop: true, duration: (16 * 60) / 80, peak: 0.8, description: 'A cinematic four-bar music bed at 80 BPM.', synth: () => bed({ bpm: 80, bars: 4, root: 45, mood: 'cinematic', seed: 73 }) },
  { id: 'bed-lofi-100', category: 'music', tags: ['music', 'bed', 'loop', 'bpm', 'lofi'], bpm: 100, loop: true, duration: (16 * 60) / 100, peak: 0.8, description: 'A lo-fi four-bar music bed at 100 BPM.', synth: () => bed({ bpm: 100, bars: 4, root: 47, mood: 'lofi', seed: 74 }) },
];

for (const item of sfx) {
  writeAudio(item.id, item.duration, item.peak, item.synth());
  audio.push({
    id: item.id,
    name: titleOf(item.id),
    category: item.category,
    tags: item.tags,
    bpm: item.bpm ?? null,
    loop: item.loop === true,
    duration: Number(item.duration.toFixed(3)),
    description: item.description,
  });
}

const imageTags = {
  'morning-dune': ['background', 'warm', 'sand'],
  'sea-glass': ['background', 'cool', 'coast'],
  'night-grid': ['background', 'dark', 'glow'],
  'clay-study': ['portrait', 'texture', 'warm'],
  'paper-sky': ['background', 'pale', 'sky'],
  'signal-bloom': ['background', 'night', 'neon'],
  'quiet-field': ['background', 'green', 'outdoor'],
  'amber-fold': ['background', 'amber', 'warm'],
  'moss-light': ['portrait', 'green', 'shade'],
  'chalk-lines': ['portrait', 'neutral', 'typography'],
  'copper-tide': ['background', 'copper', 'dark'],
  'blue-hour': ['portrait', 'blue', 'night'],
};

const orientation = (width, height) => width === height ? 'square' : width > height ? 'landscape' : 'portrait';
const catalog = [
  ...images.map(([id, , , width, height, description]) => ({ id, name: titleOf(id), kind: 'image', file: `assets/${id}.png`, width, height, duration: null, orientation: orientation(width, height), license: 'CC0-1.0', credit: 'Xuemint Studio seed pack', description, tags: imageTags[id] ?? ['still'], bpm: null, category: 'still', loop: false })),
  ...clips.map(([id, , seconds]) => ({ id, name: titleOf(id), kind: 'video', file: `assets/${id}.mp4`, width: 640, height: 360, duration: seconds, orientation: 'landscape', license: 'CC0-1.0', credit: 'Xuemint Studio seed pack', description: 'A slow moving color study for transitions and backgrounds.', tags: ['clip', 'motion', 'background'], bpm: null, category: 'clip', loop: false })),
  ...audio.map((item) => ({ id: item.id, name: item.name, kind: 'audio', file: `assets/${item.id}.mp3`, width: null, height: null, duration: item.duration, orientation: 'none', license: 'CC0-1.0', credit: 'Xuemint Studio seed pack', description: item.description, tags: item.tags, bpm: item.bpm, category: item.category, loop: item.loop })),
];
writeFileSync(join(root, 'catalog.json'), `${JSON.stringify({ version: 1, items: catalog }, null, 2)}\n`);
console.log(`wrote ${catalog.length} items`);
