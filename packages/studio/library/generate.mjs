import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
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

const audio = [
  ['warm-pad', [220, 277.18, 329.63], 0],
  ['night-air', [174.61, 220, 261.63], 1],
  ['signal-tone', [440, 660], 2],
  ['soft-pulse', [130.81, 196, 261.63], 3],
  ['low-tide', [98, 146.83, 196], 4],
  ['glass-bell', [523.25, 659.25, 783.99], 5],
];
for (const [id, notes, index] of audio) {
  const expression = notes.map((note, at) => `${0.10 / (at + 1)}*sin(2*PI*${note}*t+${index + at})`).join('+');
  const tremolo = index === 3 ? ',tremolo=f=0.5:d=0.35' : '';
  const result = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `aevalsrc=${expression}:s=44100:d=6`, '-af', `afade=t=in:st=0:d=0.5,afade=t=out:st=5.2:d=0.8${tremolo}`, '-c:a', 'libmp3lame', '-b:a', '128k', join(assets, `${id}.mp3`)], { stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const orientation = (width, height) => width === height ? 'square' : width > height ? 'landscape' : 'portrait';
const catalog = [
  ...images.map(([id, , , width, height, description]) => ({ id, name: id.split('-').map((part) => part[0].toUpperCase() + part.slice(1)).join(' '), kind: 'image', file: `assets/${id}.png`, width, height, duration: null, orientation: orientation(width, height), license: 'CC0-1.0', credit: 'Xuemint Studio seed pack', description })),
  ...clips.map(([id, , seconds]) => ({ id, name: id.split('-').map((part) => part[0].toUpperCase() + part.slice(1)).join(' '), kind: 'video', file: `assets/${id}.mp4`, width: 640, height: 360, duration: seconds, orientation: 'landscape', license: 'CC0-1.0', credit: 'Xuemint Studio seed pack', description: 'A slow moving color study for transitions and backgrounds.' })),
  ...audio.map(([id]) => ({ id, name: id.split('-').map((part) => part[0].toUpperCase() + part.slice(1)).join(' '), kind: 'audio', file: `assets/${id}.mp3`, width: null, height: null, duration: 6, orientation: 'none', license: 'CC0-1.0', credit: 'Xuemint Studio seed pack', description: 'A quiet synthesized tone bed.' })),
];
writeFileSync(join(root, 'catalog.json'), `${JSON.stringify({ version: 1, items: catalog }, null, 2)}\n`);
console.log(`wrote ${catalog.length} items`);