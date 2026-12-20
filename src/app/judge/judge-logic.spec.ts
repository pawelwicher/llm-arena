import { isRecord } from '../core/guards';
import { CRITERIA, verdictJson } from './judge-fixtures.testing';
import { buildJudgeRequest, judgeSchema, judgeUserPrompt, retryMessages } from './judge-prompt';
import { parseVerdict, toVerdictResult } from './judge-validation';
import {
  criterionKey,
  DEFAULT_CRITERIA,
  rubricProblems,
  weightedScore,
  winnerByScores,
} from './rubric';

describe('rubric', () => {
  it('turns criterion names into ASCII keys', () => {
    expect(criterionKey('Jakość polszczyzny')).toBe('jakosc_polszczyzny');
    expect(criterionKey('  Łatwość użycia!  ')).toBe('latwosc_uzycia');
  });

  it('derives the default criterion keys from their names', () => {
    expect(DEFAULT_CRITERIA.map((c) => c.id)).toEqual(
      DEFAULT_CRITERIA.map((c) => criterionKey(c.name)),
    );
  });

  it('reports duplicate names, empty names and non-positive weights', () => {
    const base = CRITERIA[0];
    expect(rubricProblems(CRITERIA)).toEqual([]);
    expect(rubricProblems([])).toHaveLength(1);
    expect(rubricProblems([base, { ...base }])).toHaveLength(1);
    expect(rubricProblems([{ ...base, id: '' }])).toHaveLength(1);
    expect(rubricProblems([{ ...base, weight: 0 }])).toHaveLength(1);
  });

  it('finds the winner by weighted score, or a tie', () => {
    const scores = (a: number, b: number) => ({
      '1': { poprawnosc: a, zwiezlosc: 5 },
      '2': { poprawnosc: b, zwiezlosc: 5 },
    });
    expect(winnerByScores(scores(8, 6), CRITERIA)).toBe('1');
    expect(winnerByScores(scores(6, 8), CRITERIA)).toBe('2');
    expect(winnerByScores(scores(7, 7), CRITERIA)).toBe('tie');
  });

  it('computes the weighted score', () => {
    // (3·8 + 1·4) / 4 = 7
    expect(weightedScore({ poprawnosc: 8, zwiezlosc: 4 }, CRITERIA)).toBe(7);
    expect(weightedScore({}, CRITERIA)).toBeUndefined();
  });
});

describe('judge prompt', () => {
  const question = { question: 'Ile to 2+2?', reference: '4' };

  it('puts the justification before the scores and the comparison before the winner', () => {
    const schema = judgeSchema(['A', 'B'], CRITERIA);
    const properties = schema['properties'];
    if (!isRecord(properties)) throw new Error('brak properties');
    expect(Object.keys(properties)).toEqual(['odpowiedzi', 'porownanie', 'zwyciezca']);
    expect(properties['zwyciezca']).toEqual({ type: 'string', enum: ['A', 'B', 'remis'] });
    const answers = properties['odpowiedzi'];
    const answerA =
      isRecord(answers) && isRecord(answers['properties']) && answers['properties']['A'];
    if (!isRecord(answerA) || !isRecord(answerA['properties'])) throw new Error('brak A');
    expect(Object.keys(answerA['properties'])).toEqual(['komentarz', 'oceny']);
    expect(JSON.stringify(answerA)).toContain(
      '"poprawnosc":{"type":"integer","minimum":1,"maximum":10}',
    );
  });

  it('shows the reference answer and marks where each answer starts and ends', () => {
    const text = judgeUserPrompt(question, ['A', 'B'], ['4', '']);
    expect(text).toContain('[Pytanie]\nIle to 2+2?');
    expect(text).toContain('[Odpowiedź wzorcowa]\n4');
    expect(text).toContain('[Początek odpowiedzi A]\n4\n[Koniec odpowiedzi A]');
    expect(text).toContain('[Początek odpowiedzi B]\n(pusta odpowiedź)');
    expect(judgeUserPrompt({ ...question, reference: ' ' }, ['A'], ['4'])).not.toContain(
      'wzorcowa',
    );
  });

  it('builds a request with the schema and the judge options', () => {
    const request = buildJudgeRequest(
      { model: 'judge', think: false, options: { temperature: 0, seed: 42, num_predict: 1024 } },
      question,
      ['A', 'B'],
      ['4', '5'],
      CRITERIA,
    );
    expect(request.messages.map((m) => m.role)).toEqual(['system', 'user']);
    expect(request.messages[0].content).toContain('poprawnosc (Poprawność, waga 3)');
    expect(request.think).toBe(false);
    expect(request.options).toEqual({ temperature: 0, seed: 42, num_predict: 1024 });
    expect(request.format).toEqual(judgeSchema(['A', 'B'], CRITERIA));
  });

  it('echoes the wrong answer and lists the errors in a retry', () => {
    const [assistant, user] = retryMessages('{"zle"', ['Błąd 1', 'Błąd 2']);
    expect(assistant).toEqual({ role: 'assistant', content: '{"zle"' });
    expect(user.content).toContain('- Błąd 1\n- Błąd 2');
  });
});

describe('parseVerdict', () => {
  const labels = ['A', 'B'];

  it('accepts a valid verdict and maps labels back to answers', () => {
    const parsed = parseVerdict(verdictJson(labels, 'B', [4, 9]), labels, CRITERIA);
    if (!parsed.ok) throw new Error(parsed.errors.join());
    const result = toVerdictResult(parsed.verdict, { A: 'z', B: 'x' });
    expect(result.winner).toBe('x');
    expect(result.scores).toEqual({
      z: { poprawnosc: 4, zwiezlosc: 4 },
      x: { poprawnosc: 9, zwiezlosc: 9 },
    });
    expect(result.comments['z']).toBe('Komentarz A');
  });

  it('maps "remis" to a tie', () => {
    const parsed = parseVerdict(verdictJson(labels, 'remis'), labels, CRITERIA);
    if (!parsed.ok) throw new Error(parsed.errors.join());
    expect(toVerdictResult(parsed.verdict, { A: 'z', B: 'x' }).winner).toBe('tie');
  });

  it('explains a JSON cut off by the token limit', () => {
    const cut = verdictJson(labels, 'A').slice(0, 40);
    expect(parseVerdict(cut, labels, CRITERIA, 'length')).toEqual({
      ok: false,
      errors: ['JSON jest ucięty, bo skończył się limit tokenów. Pisz krótsze komentarze.'],
    });
    const result = parseVerdict(cut, labels, CRITERIA, 'stop');
    expect(!result.ok && result.errors[0]).toMatch(/^To nie jest poprawny JSON/);
    expect(parseVerdict('  ', labels, CRITERIA, 'length').ok).toBe(false);
  });

  it('lists every problem with scores, labels and the winner', () => {
    const value = JSON.parse(verdictJson(labels, 'C'));
    value.odpowiedzi.A.oceny.poprawnosc = 11;
    value.odpowiedzi.A.oceny.zwiezlosc = 7.5;
    delete value.odpowiedzi.B;
    value.odpowiedzi.C = value.odpowiedzi.A;
    const result = parseVerdict(JSON.stringify(value), labels, CRITERIA);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.errors).toEqual([
      'Nie ma odpowiedzi "C" — oceniasz tylko A, B.',
      'Odpowiedź A: "poprawnosc" musi być liczbą całkowitą od 1 do 10 (jest: 11).',
      'Odpowiedź A: "zwiezlosc" musi być liczbą całkowitą od 1 do 10 (jest: 7.5).',
      'Brakuje oceny odpowiedzi B.',
      'Pole "zwyciezca" musi mieć jedną z wartości "A", "B", "remis" (jest: "C").',
    ]);
  });
});
