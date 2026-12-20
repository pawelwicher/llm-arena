import { computed, inject, resource } from '@angular/core';
import { Router } from '@angular/router';
import { Database } from '../core/db';
import { formatDateTime } from './format';

/**
 * Wybór przebiegu do oceny przez parametr adresu `?run=` (odświeżenie strony zachowuje wybór).
 * Funkcja z `inject()` — wywołuje się ją w polu komponentu, tak jak `inject()`.
 * Na liście są tylko przebiegi z co najmniej dwiema konfiguracjami — inaczej nie ma czego porównywać.
 */
export function runSelection(requestedId: () => string | undefined) {
  const db = inject(Database);
  const router = inject(Router);
  const runs = resource({ loader: () => db.listRuns() });

  const options = computed(() =>
    (runs.hasValue() ? runs.value() : [])
      .filter((run) => run.configs.length >= 2)
      .map((run) => ({
        id: run.id,
        label: `${run.name} · ${formatDateTime(run.createdAt)} · ${run.configs.map((c) => c.model).join(' / ')}`,
        run,
      })),
  );

  return {
    options,
    selected: computed(() => {
      const list = options();
      return (list.find((o) => o.id === requestedId()) ?? list[0])?.run;
    }),
    error: computed(() => runs.error()?.message),
    loading: computed(() => runs.isLoading()),
    select(id: string): void {
      void router.navigate([], { queryParams: { run: id }, replaceUrl: true });
    },
  };
}
