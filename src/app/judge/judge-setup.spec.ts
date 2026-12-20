import {
  contextWarning,
  defaultJudgeSetup,
  judgeModelSettings,
  judgeWarnings,
  parseJudgeSetup,
} from './judge-setup';

describe('judgeWarnings', () => {
  const noThinking = { supported: false, numPredict: 1024 };

  it('warns about a small judge, the same family and judging its own answers', () => {
    const judge = { model: 'gemma3:4b', family: 'gemma3', parameterSize: '4.3B' };
    const warnings = judgeWarnings(
      judge,
      [judge, { model: 'gemma3:12b', family: 'gemma3', parameterSize: '12.2B' }],
      noThinking,
    );
    expect(warnings).toHaveLength(3);
    expect(warnings[0]).toContain('4,3 mld');
    expect(warnings[1]).toContain('własną odpowiedź');
    expect(warnings[2]).toContain('gemma3:12b');
  });

  it('stays quiet for a large judge from another family', () => {
    const judge = { model: 'qwen3:14b', family: 'qwen3', parameterSize: '14.8B' };
    const evaluated = [{ model: 'llama3.2:3b', family: 'llama', parameterSize: '3.2B' }];
    expect(judgeWarnings(judge, evaluated, noThinking)).toEqual([]);
  });

  it('warns when thinking may use up the token limit', () => {
    const judge = { model: 'qwen3:14b', family: 'qwen3', parameterSize: '14.8B' };
    expect(judgeWarnings(judge, [], { supported: true, numPredict: 1024 })).toHaveLength(1);
    expect(judgeWarnings(judge, [], { supported: true, think: false, numPredict: 1024 })).toEqual(
      [],
    );
    expect(judgeWarnings(judge, [], { supported: true, numPredict: 4096 })).toEqual([]);
  });
});

describe('contextWarning', () => {
  it('warns when the estimated prompt and the answer limit exceed num_ctx', () => {
    // 12 000 znaków ≈ 4000 tokenów; + 1024 na odpowiedź > 4096
    expect(contextWarning(12000, 1024, 4096)).toContain('ok. 4800 tokenów');
    expect(contextWarning(12000, 1024, 8192)).toBeUndefined();
  });
});

describe('parseJudgeSetup', () => {
  it('falls back to defaults field by field', () => {
    const setup = parseJudgeSetup({
      model: 'gemma3:4b',
      answerModels: ['llama3.2:3b', 7],
      temperature: 'gorąco',
      criteria: [{ name: 'Jakość polszczyzny', description: '', weight: 2 }, { name: 1 }],
    });
    expect(setup.model).toBe('gemma3:4b');
    expect(setup.temperature).toBe(defaultJudgeSetup().temperature);
    expect(setup.answerModels).toEqual(['llama3.2:3b', '']);
    expect(setup.criteria).toEqual([
      { id: 'jakosc_polszczyzny', name: 'Jakość polszczyzny', description: '', weight: 2 },
    ]);
    expect(parseJudgeSetup(null)).toEqual(defaultJudgeSetup());
  });

  it('turns the setup into the options of the judge request', () => {
    const setup = { ...defaultJudgeSetup(), model: 'qwen3:8b', think: false };
    expect(judgeModelSettings(setup)).toEqual({
      model: 'qwen3:8b',
      think: false,
      options: { temperature: 0, seed: 42, num_predict: 1024, num_ctx: 8192 },
    });
    expect(judgeModelSettings(defaultJudgeSetup())).not.toHaveProperty('think');
  });
});
