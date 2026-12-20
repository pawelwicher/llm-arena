import { classifyLoads, LoadSample } from './load-analysis';

const none = new Set<string>();

describe('classifyLoads', () => {
  it('treats a short load as warm', () => {
    expect(classifyLoads([{ model: 'qwen3:8b', startedAt: 0, loadMs: 6 }], none)).toEqual(['warm']);
  });

  it('treats the first load of a model as a cold start', () => {
    expect(classifyLoads([{ model: 'qwen3:8b', startedAt: 0, loadMs: 31_571 }], none)).toEqual([
      'cold',
    ]);
  });

  it('does not flag two parallel requests that waited for the same load (measured: 2257 vs 2261 ms)', () => {
    const samples: LoadSample[] = [
      { model: 'qwen3:8b', startedAt: 0, loadMs: 2257 },
      { model: 'qwen3:8b', startedAt: 1, loadMs: 2261 },
    ];
    expect(classifyLoads(samples, none)).toEqual(['cold', 'cold']);
  });

  it('flags a model that was in memory before the round but loaded again (num_ctx change)', () => {
    const samples: LoadSample[] = [
      { model: 'qwen3:8b', startedAt: 0, loadMs: 24 },
      { model: 'qwen3:8b', startedAt: 320, loadMs: 3110 },
    ];
    expect(classifyLoads(samples, new Set(['qwen3:8b']))).toEqual(['warm', 'reload']);
  });

  it('flags a second, later load of the same model within one round', () => {
    // Po kolei: num_ctx 4096 (zimny start), potem 8192 — model wczytany drugi raz.
    const samples: LoadSample[] = [
      { model: 'qwen3:8b', startedAt: 0, loadMs: 2300 },
      { model: 'qwen3:8b', startedAt: 2800, loadMs: 3100 },
    ];
    expect(classifyLoads(samples, none)).toEqual(['cold', 'reload']);
  });

  it('flags a parallel request that loaded only after the other one finished', () => {
    // Równolegle, różne num_ctx: drugie czeka na koniec pierwszego, potem przeładowuje model.
    const samples: LoadSample[] = [
      { model: 'qwen3:8b', startedAt: 0, loadMs: 2300 },
      { model: 'qwen3:8b', startedAt: 0, loadMs: 6100 },
    ];
    expect(classifyLoads(samples, none)).toEqual(['cold', 'reload']);
  });

  it('keeps different models independent', () => {
    const samples: LoadSample[] = [
      { model: 'qwen3:8b', startedAt: 0, loadMs: 2300 },
      { model: 'gemma3:4b', startedAt: 0, loadMs: 5000 },
    ];
    expect(classifyLoads(samples, none)).toEqual(['cold', 'cold']);
  });

  it('returns undefined for a generation without server metrics', () => {
    expect(classifyLoads([{ model: 'qwen3:8b', startedAt: 0 }], none)).toEqual([undefined]);
  });
});
