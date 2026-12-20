import {
  buildChatRequest,
  ColumnConfig,
  createColumn,
  describeConfig,
  parseStoredColumns,
  sameSettings,
} from './column-config';

const base: ColumnConfig = { id: 'c1', model: 'qwen3:8b', system: '', options: {} };

describe('buildChatRequest', () => {
  it('sends only the user message and no options when nothing is set', () => {
    expect(buildChatRequest(base, 'Ile to 2+2?')).toEqual({
      model: 'qwen3:8b',
      messages: [{ role: 'user', content: 'Ile to 2+2?' }],
    });
  });

  it('adds the system message, think and only the options that are set', () => {
    const config: ColumnConfig = {
      ...base,
      system: 'Odpowiadaj krótko.',
      think: false,
      options: { temperature: 0, seed: 42, num_ctx: undefined },
    };
    expect(buildChatRequest(config, 'Hej')).toEqual({
      model: 'qwen3:8b',
      messages: [
        { role: 'system', content: 'Odpowiadaj krótko.' },
        { role: 'user', content: 'Hej' },
      ],
      think: false,
      options: { temperature: 0, seed: 42 },
    });
  });

  it('keeps temperature 0 — zero is a value, not "unset"', () => {
    expect(buildChatRequest({ ...base, options: { temperature: 0 } }, 'x').options).toEqual({
      temperature: 0,
    });
  });

  it('ignores a whitespace-only system prompt and NaN options', () => {
    const request = buildChatRequest({ ...base, system: '  ', options: { top_p: NaN } }, 'x');
    expect(request.messages).toHaveLength(1);
    expect(request.options).toBeUndefined();
  });

  it('appends the prompt system message after the column system message', () => {
    const request = buildChatRequest({ ...base, system: 'Krótko. ' }, 'Dane?', ' Tylko JSON.');
    expect(request.messages).toEqual([
      { role: 'system', content: 'Krótko.\n\nTylko JSON.' },
      { role: 'user', content: 'Dane?' },
    ]);
    expect(buildChatRequest(base, 'Dane?', 'Tylko JSON.').messages[0]).toEqual({
      role: 'system',
      content: 'Tylko JSON.',
    });
  });
});

describe('sameSettings', () => {
  it('compares everything except the id', () => {
    const a: ColumnConfig = { ...base, think: false, options: { temperature: 0 } };
    expect(sameSettings(a, { ...a, id: 'other' })).toBe(true);
    expect(sameSettings(a, { ...a, options: { temperature: 0.7 } })).toBe(false);
    expect(sameSettings(a, { ...a, options: { temperature: 0, seed: 1 } })).toBe(false);
    expect(sameSettings(a, { ...a, think: true })).toBe(false);
    expect(sameSettings(a, { ...a, model: 'gemma3:4b' })).toBe(false);
  });
});

describe('describeConfig', () => {
  it('lists the settings that differ from defaults', () => {
    const config: ColumnConfig = {
      ...base,
      think: false,
      system: 'x',
      options: { temperature: 0.2, num_ctx: 8192 },
    };
    expect(describeConfig(config)).toBe('temp 0.2 · ctx 8192 · think false · system');
  });

  it('says so when everything is default', () => {
    expect(describeConfig(base)).toBe('ustawienia domyślne');
  });
});

describe('parseStoredColumns', () => {
  it('round-trips columns through JSON', () => {
    const columns = [
      { ...base, think: 'high', options: { temperature: 0.7 } },
      createColumn('gemma3:4b', 'c2'),
    ];
    expect(parseStoredColumns(JSON.parse(JSON.stringify(columns)))).toEqual(columns);
  });

  it('rejects anything that does not look like 2–4 columns', () => {
    expect(parseStoredColumns(null)).toBeUndefined();
    expect(parseStoredColumns([base])).toBeUndefined();
    expect(parseStoredColumns([base, { id: 1 }])).toBeUndefined();
  });

  it('drops option values that are not finite numbers', () => {
    const stored = [{ ...base, options: { temperature: '0.5', seed: 7 } }, base];
    expect(parseStoredColumns(stored)?.[0].options).toEqual({ seed: 7 });
  });
});
