/** Kryterium rubryki. `id` to klucz w JSON-ie sędziego (ASCII), `name` widzi użytkownik. */
export interface Criterion {
  id: string;
  name: string;
  description: string;
  weight: number;
}

export const DEFAULT_CRITERIA: readonly Criterion[] = [
  {
    id: 'poprawnosc',
    name: 'Poprawność',
    description: 'Czy odpowiedź jest zgodna z faktami i poprawnie rozwiązuje zadanie?',
    weight: 3,
  },
  {
    id: 'kompletnosc',
    name: 'Kompletność',
    description: 'Czy odpowiada na całe pytanie i spełnia wszystkie wymagania polecenia?',
    weight: 2,
  },
  {
    id: 'zwiezlosc',
    name: 'Zwięzłość',
    description: 'Czy jest konkretna, bez lania wody i powtórzeń?',
    weight: 1,
  },
  {
    id: 'jakosc_polszczyzny',
    name: 'Jakość polszczyzny',
    description: 'Czy jest napisana poprawną, naturalną polszczyzną?',
    weight: 1,
  },
];

/**
 * Klucz kryterium w JSON-ie sędziego: "Jakość polszczyzny" → "jakosc_polszczyzny".
 * ASCII, bo klucz trafia do JSON Schema i do promptu — prostszy dla tokenizera i dla nas.
 */
export function criterionKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/ł/g, 'l')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/** Co uniemożliwia użycie rubryki; pusta lista = rubryka w porządku. */
export function rubricProblems(criteria: readonly Criterion[]): string[] {
  if (criteria.length === 0) return ['Rubryka potrzebuje co najmniej jednego kryterium.'];
  const problems: string[] = [];
  const seen = new Set<string>();
  criteria.forEach((criterion, i) => {
    if (!criterion.id) problems.push(`Kryterium ${i + 1} nie ma nazwy.`);
    else if (seen.has(criterion.id)) problems.push(`Dwa kryteria mają nazwę „${criterion.name}”.`);
    seen.add(criterion.id);
    if (!(criterion.weight > 0)) problems.push(`Waga „${criterion.name}” musi być większa od 0.`);
  });
  return problems;
}

/**
 * Średnia ważona ocen jednej odpowiedzi: Σ waga·ocena / Σ wag, w skali 1–10.
 * Model sędziego nie liczy jej sam — LLM-y słabo liczą, więc arytmetykę robi kod.
 */
export function weightedScore(
  scores: Record<string, number>,
  criteria: readonly Criterion[],
): number | undefined {
  let weighted = 0;
  let weights = 0;
  for (const criterion of criteria) {
    const score = scores[criterion.id];
    if (score === undefined) continue;
    weighted += criterion.weight * score;
    weights += criterion.weight;
  }
  return weights > 0 ? weighted / weights : undefined;
}

/** Średnia ważona każdej odpowiedzi w werdykcie (id odpowiedzi → ocena 1–10). */
export function verdictScores(
  scores: Record<string, Record<string, number>>,
  criteria: readonly Criterion[],
): Record<string, number> {
  const result: Record<string, number> = {};
  for (const [answerId, byCriterion] of Object.entries(scores)) {
    const score = weightedScore(byCriterion, criteria);
    if (score !== undefined) result[answerId] = score;
  }
  return result;
}

/**
 * Zwycięzca wynikający z ocen: odpowiedź z najwyższą średnią ważoną albo 'tie' przy równych.
 * Bywa inny niż zwycięzca wskazany przez sędziego — model nie liczy średnich, tylko pisze tokeny.
 */
export function winnerByScores(
  scores: Record<string, Record<string, number>>,
  criteria: readonly Criterion[],
): string {
  const ranked = Object.entries(verdictScores(scores, criteria)).sort((a, b) => b[1] - a[1]);
  if (ranked.length === 0) return 'tie';
  if (ranked.length > 1 && ranked[0][1] === ranked[1][1]) return 'tie';
  return ranked[0][0];
}
