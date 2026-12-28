import { open } from 'node:fs/promises';

const PREFIX = '@xm-helper ';
let framesPath = null;
const send = (message) => process.stdout.write(PREFIX + JSON.stringify(message) + '\n');

async function processFrame(message) {
  const ref = message.frame;
  const count = ref.width * ref.height * 4;
  const handle = await open(framesPath, 'r+');
  try {
    const buffer = Buffer.alloc(count * 4);
    await handle.read(buffer, 0, buffer.length, ref.offset);
    const amount = typeof message.flat?.[0] === 'number' ? message.flat[0] : 1;
    for (let i = 0; i < count; i += 4) {
      for (let c = 0; c < 3; c += 1) {
        const value = buffer.readFloatLE((i + c) * 4);
        buffer.writeFloatLE(1 - value * amount, (i + c) * 4);
      }
    }
    await handle.write(buffer, 0, buffer.length, ref.offset);
  } finally {
    await handle.close();
  }
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', async (chunk) => {
  buffer += chunk;
  let index = buffer.indexOf('\n');
  while (index >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    index = buffer.indexOf('\n');
    if (line === '') continue;
    const message = JSON.parse(line);
    if (message.op === 'hello') {
      framesPath = message.frames;
      process.stdout.write('helper log line without prefix\n');
      send({ op: 'hello', version: 1, name: 'Echo Helper', helper_version: '1.0', loads: ['ofx'] });
    } else if (message.op === 'describe') {
      send({
        op: 'effects',
        effects: [
          {
            manifest: {
              id: 'test.invert',
              name: 'Invert',
              category: 'Stylize',
              params: [{ id: 'amount', name: 'Amount', type: 'slider', default: 1 }],
            },
          },
        ],
        errors: [],
      });
    } else if (message.op === 'render') {
      if (message.effect === 'test.fail') {
        send({ op: 'error', message: 'test failure' });
      } else if (process.env.XUEMINT_TEST_HANG !== '1') {
        await processFrame(message);
        send({ op: 'done' });
      }
    } else if (message.op === 'ping') {
      if (process.env.XUEMINT_TEST_HANG !== '1') send({ op: 'pong' });
    } else if (message.op === 'shutdown') {
      process.exit(0);
    }
  }
});
