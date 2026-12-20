import { parseChatLine, readLines, splitLines } from './ndjson';

const encode = (text: string) => new TextEncoder().encode(text);

function streamOf(...packets: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const packet of packets) controller.enqueue(packet);
      controller.close();
    },
  });
}

async function collect(lines: AsyncGenerator<string>): Promise<string[]> {
  const result: string[] = [];
  for await (const line of lines) result.push(line);
  return result;
}

describe('splitLines', () => {
  it('returns complete lines and keeps the unfinished rest', () => {
    expect(splitLines('{"a":1}\n{"b":2}\n{"c":')).toEqual({
      lines: ['{"a":1}', '{"b":2}'],
      rest: '{"c":',
    });
  });

  it('skips empty lines and strips CR from CRLF endings', () => {
    expect(splitLines('{"a":1}\r\n\n{"b":2}\n')).toEqual({
      lines: ['{"a":1}', '{"b":2}'],
      rest: '',
    });
  });

  it('treats text without a newline as rest', () => {
    expect(splitLines('{"a":')).toEqual({ lines: [], rest: '{"a":' });
  });
});

describe('readLines', () => {
  it('joins a line split across packets', async () => {
    const lines = await collect(readLines(streamOf(encode('{"a":1}\n{"b"'), encode(':2}\n'))));
    expect(lines).toEqual(['{"a":1}', '{"b":2}']);
  });

  it('decodes a Polish letter whose bytes arrive in two packets', async () => {
    const bytes = encode('{"t":"żółw"}\n');
    const cut = bytes.indexOf(0xc5) + 1; // „ż” = C5 BC — tniemy między tymi bajtami
    const lines = await collect(readLines(streamOf(bytes.slice(0, cut), bytes.slice(cut))));
    expect(lines).toEqual(['{"t":"żółw"}']);
  });

  it('shows why stream: true matters — decoding halves separately corrupts the letter', () => {
    const bytes = encode('ż');
    const decoder = new TextDecoder();
    expect(decoder.decode(bytes.slice(0, 1)) + decoder.decode(bytes.slice(1))).toBe('\uFFFD\uFFFD');
  });

  it('yields the last line even without a trailing newline', async () => {
    const lines = await collect(readLines(streamOf(encode('{"a":1}\n{"done":true}'))));
    expect(lines).toEqual(['{"a":1}', '{"done":true}']);
  });

  it('cancels the underlying stream when the consumer stops early', async () => {
    let cancelled = false;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(encode('{"n":1}\n'));
      },
      cancel() {
        cancelled = true;
      },
    });
    for await (const line of readLines(endless)) {
      expect(line).toBe('{"n":1}');
      break;
    }
    expect(cancelled).toBe(true);
  });
});

describe('parseChatLine', () => {
  it('parses a regular chunk', () => {
    const raw =
      '{"model":"m","created_at":"t","message":{"role":"assistant","content":"Hej"},"done":false}';
    const event = parseChatLine(raw);
    expect(event.type).toBe('chunk');
    if (event.type === 'chunk') expect(event.chunk.message.content).toBe('Hej');
  });

  it('recognises an error line sent mid-stream', () => {
    expect(parseChatLine('{"error":"an error was encountered while running the model"}')).toEqual({
      type: 'error',
      raw: '{"error":"an error was encountered while running the model"}',
      message: 'an error was encountered while running the model',
    });
  });

  it('reports invalid JSON instead of throwing', () => {
    expect(parseChatLine('{"model":').type).toBe('error');
  });

  it('reports JSON that is not a chat chunk', () => {
    expect(parseChatLine('{"foo":1}').type).toBe('error');
  });
});
