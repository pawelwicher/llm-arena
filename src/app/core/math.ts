export function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

export function mean(values: readonly number[]): number | undefined {
  return values.length > 0 ? sum(values) / values.length : undefined;
}

/** Odchylenie standardowe z próby (n − 1); dla mniej niż dwóch wartości nie ma sensu. */
export function standardDeviation(values: readonly number[]): number | undefined {
  const average = mean(values);
  if (average === undefined || values.length < 2) return undefined;
  return Math.sqrt(sum(values.map((v) => (v - average) ** 2)) / (values.length - 1));
}

/** Korelacja liniowa Pearsona; undefined, gdy któraś zmienna jest stała albo par jest mniej niż 3. */
export function pearson(xs: readonly number[], ys: readonly number[]): number | undefined {
  if (xs.length !== ys.length || xs.length < 3) return undefined;
  const mx = sum(xs) / xs.length;
  const my = sum(ys) / ys.length;
  let covariance = 0;
  let vx = 0;
  let vy = 0;
  for (let i = 0; i < xs.length; i++) {
    covariance += (xs[i] - mx) * (ys[i] - my);
    vx += (xs[i] - mx) ** 2;
    vy += (ys[i] - my) ** 2;
  }
  return vx === 0 || vy === 0 ? undefined : covariance / Math.sqrt(vx * vy);
}

/** Rangi od 1; równe wartości dostają średnią swoich miejsc (np. dwie trzecie → 3,5 i 3,5). */
export function ranks(values: readonly number[]): number[] {
  const order = values.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value);
  const result = new Array<number>(values.length);
  let start = 0;
  while (start < order.length) {
    let end = start;
    while (end + 1 < order.length && order[end + 1].value === order[start].value) end++;
    const averageRank = (start + end) / 2 + 1;
    for (let k = start; k <= end; k++) result[order[k].index] = averageRank;
    start = end + 1;
  }
  return result;
}

/**
 * Korelacja rang Spearmana = Pearson policzony na rangach. Mierzy, czy dwie oceny układają odpowiedzi
 * w tej samej kolejności, niezależnie od tego, jak hojnie każda z nich punktuje.
 */
export function spearman(xs: readonly number[], ys: readonly number[]): number | undefined {
  return pearson(ranks(xs), ranks(ys));
}

/**
 * Generator liczb pseudolosowych z ziarnem (mulberry32): to samo ziarno = ta sama sekwencja.
 * Dzięki temu losową kolejność odpowiedzi dla sędziego da się odtworzyć.
 */
export function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tasowanie Fishera–Yatesa — każda permutacja jednakowo prawdopodobna. */
export function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function randomSeed(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0];
}
