import { TestBed } from '@angular/core/testing';
import { StreamEvent } from './ndjson';
import { isAbortError, OllamaClient, OllamaError } from './ollama-client';

const encode = (text: string) => new TextEncoder().encode(text);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function streamResponse(...packets: string[]): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const packet of packets) controller.enqueue(encode(packet));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } });
}

describe('OllamaClient', () => {
  let client: OllamaClient;
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    client = TestBed.inject(OllamaClient);
  });

  afterEach(() => vi.unstubAllGlobals());

  function sentRequest(): { url: string; init: RequestInit; body: unknown } {
    const [url, init = {}] = fetchMock.mock.calls[0];
    return { url: String(url), init, body: init.body ? JSON.parse(String(init.body)) : undefined };
  }

  it('lists installed models from /api/tags', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ models: [{ name: 'qwen3:8b' }] }));
    const models = await client.listModels();
    expect(models.map((m) => m.name)).toEqual(['qwen3:8b']);
    expect(sentRequest().url).toBe('/api/tags');
  });

  it('posts the model name to /api/show', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ details: {}, capabilities: ['completion'] }));
    await client.showModel('qwen3:8b');
    expect(sentRequest()).toMatchObject({
      url: '/api/show',
      init: { method: 'POST' },
      body: { model: 'qwen3:8b' },
    });
  });

  it('turns an HTTP error body into OllamaError', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: "model 'x' not found" }, 404));
    const error = await client.listRunning().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OllamaError);
    expect(error).toMatchObject({ status: 404, message: "HTTP 404: model 'x' not found" });
  });

  it('unloads with empty messages and keep_alive 0', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ done: true, done_reason: 'unload', message: {} }));
    await client.unload('qwen3:8b');
    expect(sentRequest().body).toEqual({ model: 'qwen3:8b', messages: [], keep_alive: 0 });
  });

  it('streams parsed events and always sends stream: true', async () => {
    fetchMock.mockResolvedValue(
      streamResponse(
        '{"model":"m","created_at":"t","message":{"role":"assistant","content":"Wa"},"done":false}\n{"mod',
        'el":"m","created_at":"t","message":{"role":"assistant","content":"rszawa"},"done":false}\n',
        '{"error":"boom"}\n',
      ),
    );
    const events: StreamEvent[] = [];
    for await (const event of client.streamChat({ model: 'm', messages: [], stream: false })) {
      events.push(event);
    }
    expect(sentRequest().body).toMatchObject({ stream: true });
    expect(events.map((e) => (e.type === 'chunk' ? e.chunk.message.content : e.message))).toEqual([
      'Wa',
      'rszawa',
      'boom',
    ]);
  });

  it('throws before streaming when the server rejects the request', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: 'unexpected EOF' }, 400));
    const stream = client.streamChat({ model: 'm', messages: [] });
    await expect(stream.next()).rejects.toThrow('HTTP 400: unexpected EOF');
  });
});

describe('isAbortError', () => {
  it('recognises an abort by name, regardless of where DOMException came from', () => {
    expect(isAbortError(new DOMException('stop', 'AbortError'))).toBe(true);
    expect(isAbortError({ name: 'AbortError' })).toBe(true);
    expect(isAbortError(new Error('boom'))).toBe(false);
  });
});
