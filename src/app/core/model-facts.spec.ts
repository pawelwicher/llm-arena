import {
  gpuShare,
  isChatModel,
  maxContextLength,
  parseModelfileParameters,
  parseParameterSize,
  thinkOptions,
} from './model-facts';
import { InstalledModel, RunningModel, ShowResponse } from './ollama-api';

const details = {
  format: 'gguf',
  family: 'qwen3',
  families: ['qwen3'],
  parameter_size: '8.2B',
  quantization_level: 'Q4_K_M',
};

describe('parseParameterSize', () => {
  it('understands Ollama labels', () => {
    expect(parseParameterSize('8.2B')).toBeCloseTo(8.2e9);
    expect(parseParameterSize('566.70M')).toBeCloseTo(5.667e8);
    expect(parseParameterSize('7b')).toBe(7e9);
  });

  it('returns undefined for an unknown format', () => {
    expect(parseParameterSize('dużo')).toBeUndefined();
  });
});

describe('maxContextLength', () => {
  it('reads <architecture>.context_length from model_info', () => {
    const show: ShowResponse = {
      details,
      model_info: { 'general.architecture': 'qwen3', 'qwen3.context_length': 40960 },
    };
    expect(maxContextLength(show)).toBe(40960);
  });

  it('returns undefined without model_info', () => {
    expect(maxContextLength({ details })).toBeUndefined();
  });
});

describe('parseModelfileParameters', () => {
  it('splits the parameters field from /api/show', () => {
    const text =
      'top_p                          0.95\nstop                           "<|im_end|>"\ntemperature                    0.6';
    expect(parseModelfileParameters(text)).toEqual([
      { name: 'top_p', value: '0.95' },
      { name: 'stop', value: '"<|im_end|>"' },
      { name: 'temperature', value: '0.6' },
    ]);
  });

  it('returns an empty list when the field is missing', () => {
    expect(parseModelfileParameters(undefined)).toEqual([]);
  });
});

describe('gpuShare', () => {
  it('is the fraction of the model kept in VRAM', () => {
    const model = { size: 1000, size_vram: 250 } as RunningModel;
    expect(gpuShare(model)).toBe(0.25);
  });
});

describe('thinkOptions', () => {
  it('prefers the thinking metadata from /api/show', () => {
    expect(
      thinkOptions({ details, thinking: { values: ['low', 'high'], default: 'low' } }),
    ).toEqual(['low', 'high']);
  });

  it('falls back to on/off when only the capability is reported', () => {
    expect(thinkOptions({ details, capabilities: ['completion', 'thinking'] })).toEqual([
      false,
      true,
    ]);
  });

  it('is empty for a model without thinking', () => {
    expect(thinkOptions({ details, capabilities: ['completion'] })).toEqual([]);
  });

  it('treats values: [false] as no thinking (llama3.2 reports it this way)', () => {
    expect(thinkOptions({ details, thinking: { values: [false], default: false } })).toEqual([]);
  });
});

describe('isChatModel', () => {
  const model = (capabilities?: string[]) =>
    ({ name: 'm', details, capabilities }) as InstalledModel;

  it('excludes embedding-only models', () => {
    expect(isChatModel(model(['embedding']))).toBe(false);
    expect(isChatModel(model(['completion', 'vision']))).toBe(true);
  });

  it('assumes chat when the server does not report capabilities', () => {
    expect(isChatModel(model(undefined))).toBe(true);
  });
});
