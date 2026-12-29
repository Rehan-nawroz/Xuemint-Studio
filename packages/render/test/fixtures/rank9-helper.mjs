import { open, readFile, writeFile } from 'node:fs/promises';

const PREFIX = '@xm-helper ';
let framesPath = null;
const send = (message) => process.stdout.write(PREFIX + JSON.stringify(message) + '\n');

async function readPixels(ref) {
  const count = ref.width * ref.height * 4;
  const handle = await open(framesPath, 'r');
  try {
    const buffer = Buffer.alloc(count * 4);
    await handle.read(buffer, 0, buffer.length, ref.offset);
    return buffer;
  } finally {
    await handle.close();
  }
}

async function writePixels(ref, buffer) {
  const handle = await open(framesPath, 'r+');
  try {
    await handle.write(buffer, 0, buffer.length, ref.offset);
  } finally {
    await handle.close();
  }
}

async function invertFrame(message, amount) {
  const ref = message.frame;
  const buffer = await readPixels(ref);
  const count = ref.width * ref.height * 4;
  for (let i = 0; i < count; i += 4) {
    for (let c = 0; c < 3; c += 1) {
      const value = buffer.readFloatLE((i + c) * 4);
      buffer.writeFloatLE(1 - value * amount, (i + c) * 4);
    }
  }
  await writePixels(ref, buffer);
}

async function copyCallbackImage(message, reply) {
  const ref = message.frame;
  const buffer = await readPixels(ref);
  if (!reply || reply.image === null || reply.image === undefined) {
    for (let i = 0; i + 15 < buffer.length; i += 16) {
      for (let c = 0; c < 3; c += 1) buffer.writeFloatLE(0, i + c * 4);
    }
  } else {
    const image = await readPixels(reply.image);
    image.copy(buffer, 0, 0, Math.min(image.length, buffer.length));
  }
  await writePixels(ref, buffer);
}

async function handleRender(message) {
  if (message.effect === 'test.fail') {
    send({ op: 'error', message: 'refused frame' });
    return;
  }
  if (message.effect === 'test.crash') {
    process.exit(1);
  }
  if (message.effect === 'test.crash_once') {
    const counterPath = process.env.XUEMINT_TEST_COUNTER;
    let count = 0;
    if (counterPath) {
      try {
        count = Number.parseInt(await readFile(counterPath, 'utf8'), 10) || 0;
      } catch {
        count = 0;
      }
      await writeFile(counterPath, String(count + 1), 'utf8');
    }
    if (count < 1) process.exit(1);
    await invertFrame(message, 1);
    send({ op: 'done' });
    return;
  }
  if (message.effect === 'test.callback') {
    send({ op: 'input_at', time: message.time });
    const reply = await readMessage(['image']);
    await copyCallbackImage(message, reply);
    send({ op: 'done' });
    return;
  }
  if (message.effect === 'test.layer') {
    send({ op: 'layer_input', param: 'source', time: message.time });
    const reply = await readMessage(['image']);
    await copyCallbackImage(message, reply);
    send({ op: 'done' });
    return;
  }
  if (message.effect === 'test.params') {
    send({ op: 'params_at', time: message.time });
    const reply = await readMessage(['params']);
    let factor = 1;
    if (reply.values !== null && Array.isArray(reply.values) && Array.isArray(reply.values[0]) && typeof reply.values[0][0] === 'number') {
      factor = reply.values[0][0];
    }
    const ref = message.frame;
    const buffer = await readPixels(ref);
    const count = ref.width * ref.height * 4;
    for (let i = 0; i < count; i += 4) {
      for (let c = 0; c < 3; c += 1) {
        buffer.writeFloatLE(buffer.readFloatLE((i + c) * 4) * factor, (i + c) * 4);
      }
    }
    await writePixels(ref, buffer);
    send({ op: 'done' });
    return;
  }
  const amount = typeof message.flat?.[0] === 'number' ? message.flat[0] : 1;
  await invertFrame(message, amount);
  send({ op: 'done' });
}

const inbox = [];
let resolver = null;

function pushMessage(message) {
  if (resolver !== null && resolver.expect.includes(message.op)) {
    const current = resolver;
    resolver = null;
    current.resolve(message);
    return;
  }
  inbox.push(message);
}

function readMessage(expect) {
  const index = inbox.findIndex((message) => expect.includes(message.op));
  if (index >= 0) return Promise.resolve(inbox.splice(index, 1)[0]);
  return new Promise((resolve) => {
    resolver = { expect, resolve };
  });
}

let running = false;
async function pump() {
  if (running) return;
  running = true;
  try {
    for (;;) {
      const message = await readMessage(['hello', 'describe', 'load', 'render', 'padding', 'ping', 'shutdown']);
      if (message.op === 'shutdown') process.exit(0);
      if (message.op === 'hello') {
        framesPath = message.frames;
        process.stdout.write('helper log line without prefix\n');
        send({ op: 'hello', version: 1, name: 'Rank Nine Helper', helper_version: '1.0', loads: ['ofx', 'bundle'] });
      } else if (message.op === 'describe') {
        const effects = ['test.invert', 'test.callback', 'test.layer', 'test.params', 'test.fail', 'test.crash', 'test.crash_once', 'test.pad'].map(
          (id) => ({
            manifest: {
              id,
              name: id,
              category: 'Stylize',
              params: [{ id: 'amount', name: 'Amount', type: 'slider', default: 1 }],
            },
            padding: id === 'test.pad',
          }),
        );
        send({ op: 'effects', effects, errors: [] });
      } else if (message.op === 'load') {
        const log = process.env.XUEMINT_TEST_LOAD_LOG;
        if (log) {
          let existing = '';
          try {
            existing = await readFile(log, 'utf8');
          } catch {
            existing = '';
          }
          await writeFile(log, `${existing}${message.path}\n`, 'utf8');
        }
        if (String(message.path).includes('missing')) {
          send({ op: 'error', message: 'no such bundle' });
        } else {
          send({
            op: 'effects',
            effects: [
              {
                manifest: {
                  id: 'test.loaded',
                  name: 'Loaded Effect',
                  category: 'Stylize',
                  params: [{ id: 'amount', name: 'Amount', type: 'slider', default: 1 }],
                },
              },
            ],
            errors: [],
          });
        }
      } else if (message.op === 'padding') {
        if (message.effect === 'test.pad') send({ op: 'padding', pixels: 12 });
        else if (message.effect === 'test.pad.big') send({ op: 'padding', pixels: 5000 });
        else send({ op: 'error', message: 'no padding' });
      } else if (message.op === 'render') {
        await handleRender(message);
      } else if (message.op === 'ping') {
        if (process.env.XUEMINT_TEST_PING_HANG !== '1') send({ op: 'pong' });
      }
    }
  } finally {
    running = false;
  }
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let index = buffer.indexOf('\n');
  while (index >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    index = buffer.indexOf('\n');
    if (line === '') continue;
    pushMessage(JSON.parse(line));
    void pump();
  }
});
