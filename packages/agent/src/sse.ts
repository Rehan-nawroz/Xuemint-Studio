export type SseEvent = { data: string };

/**
 * A minimal server-sent-events reader. It keeps a decoder across chunk boundaries so a JSON
 * line can split anywhere, and dispatches on each blank line.
 */
export async function* parseSse(stream: AsyncIterable<Uint8Array>): AsyncGenerator<SseEvent> {
  const decoder = new TextDecoder();
  let buffer = '';
  let data: string[] = [];

  const dispatch = (): SseEvent | undefined => {
    if (data.length === 0) return undefined;
    const event = { data: data.join('\n') };
    data = [];
    return event;
  };

  for await (const chunk of stream) {
    buffer += decoder.decode(chunk, { stream: true });
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      let line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (line.endsWith('\r')) line = line.slice(0, -1);
      if (line === '') {
        const event = dispatch();
        if (event !== undefined) yield event;
      } else if (line.startsWith(':')) {
        // A comment, usually a keep-alive.
      } else if (line.startsWith('data:')) {
        const value = line.slice(5);
        data.push(value.startsWith(' ') ? value.slice(1) : value);
      }
      newline = buffer.indexOf('\n');
    }
  }
  buffer += decoder.decode();
  if (buffer !== '') {
    const line = buffer.endsWith('\r') ? buffer.slice(0, -1) : buffer;
    if (line.startsWith('data:')) {
      const value = line.slice(5);
      data.push(value.startsWith(' ') ? value.slice(1) : value);
    }
  }
  const last = dispatch();
  if (last !== undefined) yield last;
}
