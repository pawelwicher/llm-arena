import {
  applyEvent,
  computeStats,
  endGeneration,
  GenerationState,
  startGeneration,
  tokensPerSecond,
} from './generation';
import { StreamEvent } from './ndjson';
import { ChatChunk } from './ollama-api';

function chunkEvent(
  content: string,
  thinking?: string,
  extra: Partial<ChatChunk> = {},
): StreamEvent {
  const chunk: ChatChunk = {
    model: 'qwen3:8b',
    created_at: '2026-12-20T13:34:52Z',
    message: { role: 'assistant', content, ...(thinking === undefined ? {} : { thinking }) },
    done: false,
    ...extra,
  };
  return { type: 'chunk', raw: JSON.stringify(chunk), chunk };
}

// Wartości jak z prawdziwej odpowiedzi: czasy w nanosekundach.
const FINAL: Partial<ChatChunk> = {
  done: true,
  done_reason: 'stop',
  total_duration: 2_000_000_000,
  load_duration: 500_000_000,
  prompt_eval_count: 20,
  prompt_eval_cached_count: 3,
  prompt_eval_duration: 100_000_000,
  eval_count: 50,
  eval_duration: 1_000_000_000,
};

function run(events: [StreamEvent, number][], startedAt = 1000): GenerationState {
  return events.reduce(
    (state, [event, now]) => applyEvent(state, event, now),
    startGeneration(startedAt),
  );
}

describe('applyEvent', () => {
  it('accumulates thinking and content separately and keeps raw lines', () => {
    const state = run([
      [chunkEvent('', 'Hmm'), 1100],
      [chunkEvent('', ', 2+2'), 1150],
      [chunkEvent('Cztery'), 1300],
      [chunkEvent('.'), 1310],
    ]);
    expect(state.thinking).toBe('Hmm, 2+2');
    expect(state.content).toBe('Cztery.');
    expect(state.rawLines).toHaveLength(4);
    expect(state.status).toBe('streaming');
  });

  it('counts the first thinking token for TTFT but waits for the answer for firstContent', () => {
    const state = run([
      [chunkEvent(''), 1050],
      [chunkEvent('', 'Okay'), 1100],
      [chunkEvent('Tak'), 1400],
    ]);
    expect(state.firstTokenAt).toBe(1100);
    expect(state.firstContentAt).toBe(1400);
  });

  it('finishes on the done chunk and keeps it as the source of server metrics', () => {
    const state = run([
      [chunkEvent('Tak'), 1100],
      [chunkEvent('', undefined, FINAL), 1200],
    ]);
    expect(state.status).toBe('done');
    expect(state.final?.eval_count).toBe(50);
    expect(state.endedAt).toBe(1200);
  });

  it('stops on an error line and ignores anything after it', () => {
    const error: StreamEvent = { type: 'error', raw: '{"error":"boom"}', message: 'boom' };
    const state = run([
      [chunkEvent('A'), 1100],
      [error, 1200],
      [chunkEvent('B'), 1300],
    ]);
    expect(state.status).toBe('error');
    expect(state.error).toBe('boom');
    expect(state.content).toBe('A');
  });
});

describe('endGeneration', () => {
  it('marks a stream that ended without done: true as incomplete', () => {
    const state = endGeneration(run([[chunkEvent('A'), 1100]]), { kind: 'eof' }, 1500);
    expect(state.status).toBe('incomplete');
    expect(state.endedAt).toBe(1500);
  });

  it('marks a user abort as stopped', () => {
    expect(endGeneration(startGeneration(0), { kind: 'aborted' }, 10).status).toBe('stopped');
  });

  it('marks a fetch failure as error with its message', () => {
    const state = endGeneration(startGeneration(0), { kind: 'failed', message: 'HTTP 404' }, 10);
    expect(state).toMatchObject({ status: 'error', error: 'HTTP 404' });
  });

  it('does not change a generation that already finished', () => {
    const done = run([[chunkEvent('', undefined, FINAL), 1200]]);
    expect(endGeneration(done, { kind: 'eof' }, 9999)).toBe(done);
  });
});

describe('computeStats', () => {
  it('converts nanoseconds to milliseconds and computes tokens per second', () => {
    const state = run([
      [chunkEvent('', 'Hmm'), 1100],
      [chunkEvent('Tak'), 1400],
      [chunkEvent('', undefined, FINAL), 2500],
    ]);
    expect(computeStats(state)).toEqual({
      ttftMs: 100,
      firstContentMs: 400,
      wallMs: 1500,
      server: {
        loadMs: 500,
        promptTokens: 20,
        promptCachedTokens: 3,
        promptMs: 100,
        promptTps: 200,
        evalTokens: 50,
        evalMs: 1000,
        evalTps: 50,
        totalMs: 2000,
        doneReason: 'stop',
      },
    });
  });

  it('has only client timings when the stream was stopped', () => {
    const stopped = endGeneration(run([[chunkEvent('A'), 1100]]), { kind: 'aborted' }, 1300);
    const stats = computeStats(stopped);
    expect(stats.server).toBeUndefined();
    expect(stats.wallMs).toBe(300);
  });
});

describe('tokensPerSecond', () => {
  it('returns null instead of Infinity for zero duration', () => {
    expect(tokensPerSecond(10, 0)).toBeNull();
  });
});
