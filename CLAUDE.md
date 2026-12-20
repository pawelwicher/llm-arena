# Werdykt — konwencje projektu

Edukacyjna arena lokalnych modeli Ollama z sędzią LLM. Pełne wymagania: [SPEC.md](SPEC.md).
Najważniejsze: kod ma **uczyć** — czytelność i zrozumienie są ważniejsze niż liczba funkcji.
Użytkownik pisze po polsku; odpowiadaj po polsku.

## Polecenia

- `npm start` — dev server na http://localhost:4200, proxy `/api` → `http://localhost:11434` (`proxy.conf.json`).
- `npx ng build` — musi przejść bez błędów i ostrzeżeń.
- `npx ng test --watch=false` — Vitest (jsdom).
- `npx prettier --write "src/**/*.{ts,html,css}"` — formatowanie (`.prettierrc`).
- Instalacja paczek: globalny npm 10.7.0 użytkownika wywraca się błędem `edgesOut`. Używaj npm 11 dołączonego do Node:
  `node "/c/Program Files/nodejs/node_modules/npm/bin/npm-cli.js" install …` (Git Bash).

## Angular 22 — zasady

- Standalone (domyślne — nie pisz `standalone: true`), zoneless (domyślne), bez NgModules.
- `changeDetection: ChangeDetectionStrategy.OnPush` wpisuj jawnie (w v22 to domyślne, ale spec tego wymaga).
- Stan w sygnałach: `signal`, `computed`, `linkedSignal`; odczyty asynchroniczne przez `resource({ params, loader: ({ params, abortSignal }) => … })`.
  Przed `resource.value()` sprawdzaj `hasValue()` (w stanie błędu `value()` rzuca).
- `inject()` zamiast konstruktora, `input()`/`output()` zamiast dekoratorów, nowy control flow (`@if`, `@for`, `@switch`).
- Bez RxJS, chyba że sygnały naprawdę nie wystarczą.
- Szablony bez logiki: dane do widoku przygotowuje `computed` (np. `installedRows`). Klamry w tekście szablonu: `&#123;` / `&#125;`.
- Nazewnictwo plików wg przewodnika 2025: `models-page.ts` z klasą `ModelsPage`, bez sufiksu `.component`.
  Strony mają osobne `.html` i `.css`; małe komponenty — szablon i style inline.
- Ścieżki URL po angielsku (`/models`, `/arena`), etykiety UI po polsku. Trasy ładowane leniwie (`loadComponent`).

## Kod

- TypeScript strict, **bez `any`**: `unknown` + type guardy. Jedyny `as T` na granicy API w `OllamaClient.requestJson`.
- Identyfikatory po angielsku, UI po polsku. Komentarze po polsku i tylko tam, gdzie tłumaczą koncepcję LLM
  (np. czemu `num_predict` obejmuje thinking) — nie komentuj oczywistego kodu.
- Logika w czystych funkcjach w osobnych plikach (`ndjson.ts`, `generation.ts`, `model-facts.ts`, …); komponenty są cienkie.
  Czas (`performance.now()`), losowość (ziarno RNG) i I/O przekazuj jako argumenty, żeby funkcje dało się testować.
- Bez abstrakcji „na zapas”. Mało plików, dobre nazwy.
- Bez bibliotek UI i wykresów: czysty CSS (zmienne w `src/styles.css`) i SVG.

## Struktura

```
src/app/
  core/      komunikacja z Ollamą i model domeny
             ollama-api.ts   typy API (pola udokumentowane vs „zaobserwowane” w 0.40.24 — te są opcjonalne)
             ndjson.ts       bajty → linie → zdarzenia strumienia (TextDecoder { stream: true }, niepełna linia)
             ollama-client.ts serwis fetch: listModels, showModel, listRunning, unload, streamChat (AsyncGenerator)
             generation.ts   reduktor stanu generowania + statystyki (ns → ms, tok/s, TTFT) + consumeStream
             model-facts.ts  fakty o modelu z /api/show i /api/ps
             column-config.ts ColumnConfig (model + parametry) i buildChatRequest
  shared/    explain-box.ts („Co tu widać?”), format.ts (liczby po polsku), bar-chart.ts (słupki HTML/CSS)
  models/    widok Modele
  arena/     arena-store.ts (serwis root: kolumny, runda, po kolei/równolegle, Stop),
             load-analysis.ts (warm/cold/reload), column-editor.ts, column-output.ts, arena-page.*
  …          kolejne widoki: suites/, history/, judge/, ratings/, lab/, summary/
```

Wykresy: kolory kolumn to `--series-1..4` w `src/styles.css` (paleta sprawdzona walidatorem CVD dla jasnego
i ciemnego motywu). Kolor idzie za kolumną, nie za miejscem w rankingu. Przy słupku zawsze etykieta i wartość
(w jasnym motywie kolory 2–4 mają kontrast < 3:1, więc sam kolor nie może nieść informacji).

## Ollama — ustalenia (zweryfikowane, nie zgaduj)

Przed użyciem nowego pola sprawdź docs.ollama.com i odpowiedź działającego serwera.
- Czasy w odpowiedziach są w **nanosekundach**. Metryki są tylko w ostatniej linii strumienia (`done: true`).
- Błąd w trakcie strumienia: linia `{"error": "…"}` przy HTTP 200. Strumień bez `done: true` = niekompletny.
- Błędy HTTP: `{"error": "…"}` z kodem 4xx/5xx (404 nieznany model, 400 zły JSON).
- `num_predict` obejmuje tokeny thinkingu — przy małym limicie odpowiedź może być pusta (`done_reason: "length"`).
- Domyślny `num_ctx` to 4096 (widać w `/api/ps`), choć qwen3 obsługuje 40 960.
- `think`: boolean albo poziom z `/api/show` → `thinking.values`. `thinking.values: [false]` = brak thinkingu
  (llama3.2); `think: true` do takiego modelu → HTTP 400. `format` (JSON Schema) działa razem z `think`.
- Wyładowanie: `POST /api/chat` z `messages: []` i `keep_alive: 0` → `done_reason: "unload"`.

Zmierzone (Ollama 0.40.24, RTX 4070 12 GB):
- `load_duration`: model w pamięci 2–25 ms, zimny start 1–30 s. Dwa równoległe żądania przy zimnym starcie
  pokazują OBA ~to samo `load_duration` (drugie czeka na to samo ładowanie) — to nie jest przeładowanie.
- Zmiana `num_ctx` dla załadowanego modelu = ponowne ładowanie (~3 s, przy pełnym VRAM nawet ~12 s).
- `total − load − prompt − eval` = czas w kolejce (przy `OLLAMA_NUM_PARALLEL=1` drugie żądanie do tego samego
  modelu czeka). Bez przerwania długiego generowania kolejne żądanie czekało 6,2 s, po przerwaniu 13 ms —
  abort `fetch` przez proxy faktycznie zatrzymuje generowanie na serwerze.
- `temperature: 0` → `seed` bez znaczenia (identyczny tekst). `temperature: 1` + ten sam `seed` → identyczny tekst.
- Pierwsze generowanie po załadowaniu bywa wielokrotnie wolniejsze (qwen3: 2,6 tok/s zamiast 87).

## Decyzje projektowe (z zaakceptowanego planu)

- Sędzia i moje oceny pracują na **przebiegach** (`Run`). Rundę areny zapisuje się jako przebieg z jednym promptem.
- Eksperymenty laboratorium to zwykłe oceny sędziego z `purpose: 'lab'` + czysta funkcja analizy.
- Tryb pairwise używa tej samej struktury werdyktu co listwise (`configIds` = porównywane konfiguracje).
- Kolejność A/B/C losuje RNG z ziarnem zapisanym przy ocenie (odtwarzalność). Etykiety → modele dopiero po ocenie.
- Schemat JSON sędziego: uzasadnienie **przed** ocenami. Ponowienie po błędnym JSON-ie dokleja do rozmowy opis błędu
  (przy `temperature: 0` identyczne ponowienie dałoby ten sam wynik).
- „Mały sędzia” = poniżej 10B parametrów. Ta sama rodzina = `details.family`.
- Moje oceny: 1–10 na odpowiedź, ranking z ocen. Spearman liczony na wszystkich odpowiedziach razem.
- Stabilność sędziego: domyślnie `temperature: 0.7` + przebieg kontrolny na 0.
- Stan areny i wykonawca zestawów to serwisy `providedIn: 'root'` (generowanie przeżywa zmianę widoku).
  Bieżące kolumny w `localStorage`; przebiegi, zestawy, oceny, eksperymenty w IndexedDB (`idb`).
- Import JSON zastępuje rekordy o tym samym `id` i raportuje „dodano / zastąpiono”.

## Zależności

Runtime: tylko `idb` (od etapu 3). Dev: to, co dał `ng new`, plus `fake-indexeddb` (testy IndexedDB) i
`@playwright/test` (e2e, etap 7). Każda inna paczka wymaga uzasadnienia i zgody użytkownika.

## Testy

- Vitest, plik `*.spec.ts` obok testowanego pliku; nazwy `describe`/`it` po angielsku.
- Testuj czyste funkcje i serwisy; `fetch` mockuj przez `vi.stubGlobal('fetch', …)`, `OllamaClient` w serwisach
  podmieniaj przez `{ provide: OllamaClient, useValue: fake }` (zob. `arena-store.spec.ts`).
- `src/test-setup.ts` przywraca `localStorage` z jsdom — Node 26 przesłania go własnym (undefined bez flagi).
- Efekty (`effect`) w testach uruchamia `TestBed.tick()`.
- E2E (etap 7): Playwright w `e2e/`, Ollama zamockowana przez `page.route`.

## Warstwa edukacyjna

- Każdy widok ma `<app-explain-box>` („Co tu widać?”) z 3–5 zdaniami o pojęciu, którego dotyczy.
- Surowa komunikacja (JSON żądania, linie NDJSON) ma być widoczna tam, gdzie się odbywa.

## Etapy

Każdy etap: `ng build` bez błędów → zielone `ng test` → prettier → commit na `main` z opisem → podsumowanie dla użytkownika
(co powstało, co sprawdzić ręcznie).

1. ✅ Szkielet, proxy, rdzeń Ollamy (NDJSON, klient, statystyki), widok Modele.
2. ✅ Arena: kolumny 2–4, parametry, tryby po kolei/równolegle, Stop, thinking, surowe dane, wykresy, ostrzeżenie o przeładowaniu.
3. Zestawy, IndexedDB, historia, porównanie przebiegów, eksport/import, przykładowy zestaw.
4. Sędzia: rubryka, anonimizacja, JSON Schema, walidacja i ponowienia, listwise/pairwise, ostrzeżenia, podgląd promptu.
5. Moje oceny na ślepo i metryki zgodności.
6. Laboratorium biasów i podsumowanie.
7. E2E, przegląd ramek „Co tu widać?”, README z eksperymentami, porządki.
