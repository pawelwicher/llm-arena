# Werdykt — konwencje projektu

Edukacyjna arena lokalnych modeli Ollama z sędzią LLM. Pełne wymagania: [SPEC.md](SPEC.md).
Najważniejsze: kod ma **uczyć** — czytelność i zrozumienie są ważniejsze niż liczba funkcji.
Użytkownik pisze po polsku; odpowiadaj po polsku.

## Polecenia

- `npm start` — dev server na http://localhost:4200, proxy `/api` → `http://localhost:11434` (`proxy.conf.json`).
- `npx ng build` — musi przejść bez błędów i ostrzeżeń.
- `npx ng test --watch=false` — Vitest (jsdom).
- `npm run e2e` — Playwright: własny dev server na porcie 4311 (4200 zostaje do pracy), zainstalowany Chrome
  (`channel: 'chrome'`, bez pobierania przeglądarek), Ollama zamockowana.
- `npx prettier --write "src/**/*.{ts,html,css}"` — formatowanie (`.prettierrc`).
- Edycja `.ts` przy działającym `npm start` przeładowuje stronę i przerywa trwające generowanie lub ocenę
  (ich stan jest w pamięci serwisów). Nie edytuj `src/`, gdy w przeglądarce coś trwa.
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

- TypeScript strict, **bez `any`**: `unknown` + type guardy (`isRecord` w `core/guards.ts`). Jedyny `as T` na granicy API
  w `OllamaClient.requestJson` (poza rzutowaniem `event.target` w komponentach). Import JSON waliduje `core/transfer.ts`.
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
             column-config.ts ColumnConfig (model + parametry), buildChatRequest, sameSettings
             domain.ts       Suite, SuitePrompt, Run, Generation (= GenerationResult + promptId/configId/request),
                             JudgeEvaluation/JudgeVerdict, HumanRating, LabExperiment
             db.ts           serwis IndexedDB (idb), otwierany leniwie; v1 wgrywa przykładowy zestaw, v2 dodaje
                             evaluations/ratings/experiments (indeks runId); usunięcie przebiegu kasuje jego oceny
             math.ts         mean, standardDeviation, pearson, spearman (rangi z remisami), createRandom (ziarno), shuffle
             transfer.ts     format pliku eksportu (v2: suites, runs + evaluations/ratings/experiments przebiegów)
                             i walidacja importu ze ścieżką błędu
             sample-suite.ts 8 promptów po polsku (fakt, matematyka, kod, streszczenie, format, kreatywne,
                             podchwytliwe, „nie wiem”) z wzorcami i kryteriami dla sędziego
  shared/    explain-box.ts („Co tu widać?”), format.ts (liczby i daty po polsku, odmiana `formatCount`, excerpt), bar-chart.ts,
             scatter-chart.ts (SVG, niceTicks), import-button.ts (import pliku → raport), download.ts,
             run-selection.ts (runSelection(): przebiegi z ≥ 2 konfiguracjami, wybór przez ?run=)
  models/    widok Modele
  arena/     arena-store.ts (serwis root: kolumny, runda, po kolei/równolegle, Stop, saveRound → Run),
             load-analysis.ts (warm/cold/reload), column-editor.ts,
             column-output.ts (GenerationView — ten sam komponent na żywo i w historii), arena-page.*
  suites/    suite-runner.ts (serwis root + progressCells), suite-editor.ts, suite-run-panel.ts, suites-page.*
  history/   run-stats.ts (configTotals), run-compare.ts (compareRuns), run-totals.ts, run-answers.ts,
             prompt-picker.ts, history-page.*, run-page.* (/history/:id), compare-page.* (/history/compare?a=&b=)
  judge/     rubric.ts (DEFAULT_CRITERIA, criterionKey, weightedScore), anonymize.ts (planJudging: jednostki
             oceny + kolejność z ziarna), judge-prompt.ts (schemat, prompty, requestForUnit, retryMessages),
             judge-validation.ts (parseVerdict → błędy pisane do modelu, toVerdictResult), judge-setup.ts
             (ustawienia w localStorage, ostrzeżenia, createEvaluation), scoring.ts (judgeTotals, niespójność),
             judge-runner.ts (runVerdict z ponowieniami + serwis root z kolejką ocen), judge-page.*,
             rubric-editor.ts, evaluation-view.ts, verdict-card.ts
  ratings/   agreement.ts (humanWinner, judgeAnswerScores, agreement, humanAverages), ratings-page.*
  lab/       bias-analysis.ts (positionBias, lengthBias, stability, familyBias — czyste funkcje na zapisanych
             ocenach), lab-results.ts (widoki wyników), lab-page.* (/lab?run=: uruchamianie eksperymentów)
  summary/   summary.ts (summarize: sędzia + moje oceny + szybkość na konfigurację), summary-page.*
docs/        architektura.html → architektura.pdf (node docs/render-pdf.mjs); aktualizuj po zmianach struktury
             przewodnik.html → przewodnik.pdf (node docs/render-pdf.mjs przewodnik): widoki ze zrzutami
             z docs/przewodnik/*.jpg; aktualizuj po zmianach UI
e2e/         ollama-mock.ts (atrapa /api/tags, /show, /ps, /chat przez page.route), *.spec.ts (Playwright)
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
- Wyładowanie: `POST /api/chat` z `messages: []` i `keep_alive: 0` → `done_reason: "unload"`. Jest asynchroniczne:
  model znika z `/api/ps` dopiero po kilku sekundach (wcześniej ma `expires_at` ≈ teraz).
- `format` (JSON Schema) wymusza kolejność pól, `enum` oraz `minimum`/`maximum` liczb całkowitych (prompt
  „oceń 0–100” dał oceny przycięte do zakresu). Pole tekstowe bez limitu potrafi się zapętlić (llama3.2 generowała
  > 3 min) — sędzia ma zawsze `num_predict` i `maxLength`, a walidacja obsługuje ucięty JSON.
- Prompt dłuższy niż `num_ctx` jest obcinany **bez błędu** do ok. połowy kontekstu (ctx 1024 → 514 tokenów,
  2048 → 1026), a wiadomość systemowa z początku przepada. Sędzia ma domyślnie `num_ctx: 8192` + ostrzeżenie.

Zmierzone (Ollama 0.40.24, RTX 4070 12 GB):
- `load_duration`: model w pamięci 2–25 ms, zimny start 1–30 s. Dwa równoległe żądania przy zimnym starcie
  pokazują OBA ~to samo `load_duration` (drugie czeka na to samo ładowanie) — to nie jest przeładowanie.
- Zmiana `num_ctx` dla załadowanego modelu = ponowne ładowanie (~3 s, przy pełnym VRAM nawet ~12 s).
- `total − load − prompt − eval` = czas w kolejce (przy `OLLAMA_NUM_PARALLEL=1` drugie żądanie do tego samego
  modelu czeka). Bez przerwania długiego generowania kolejne żądanie czekało 6,2 s, po przerwaniu 13 ms —
  abort `fetch` przez proxy faktycznie zatrzymuje generowanie na serwerze.
- `temperature: 0` → `seed` bez znaczenia (identyczny tekst). `temperature: 1` + ten sam `seed` → identyczny tekst.
- Pierwsze generowanie po załadowaniu bywa wielokrotnie wolniejsze (qwen3: 2,6 tok/s zamiast 87).
- gemma3:4b sama w VRAM: ~140 tok/s generowania. Przy trzech modelach naraz (~11,7 GB) prompt szedł ~5 tok/s.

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
- Import JSON zastępuje rekordy o tym samym `id` i raportuje „dodano / zastąpiono”. Jeden format pliku dla zestawów
  i przebiegów; brakujące opcjonalne pola promptu = '' (zestaw da się napisać ręcznie).

Etap 3:
- Przebieg **nie zapisuje linii NDJSON z tokenami** — tylko ich liczbę (`lineCount`) i ostatnią linię (`final`).
  Czasy klienta zapisane jako odstępy w ms (`ttftMs`, `firstContentMs`, `wallMs`). Zmierzone: 16 odpowiedzi = 24 KB
  zamiast ~300 KB (z thinkingiem byłoby kilka MB na przebieg).
- System prompt promptu z zestawu jest **doklejany** po system prompcie kolumny (`\n\n`), nie zastępuje go.
- Zestaw po kolei = konfiguracja przechodzi przez wszystkie prompty, potem następna (model ładuje się raz).
  Równolegle = wszystkie konfiguracje naraz, każda po swoich promptach.
- Konfiguracje zestawu to kolumny areny (zaznaczane w panelu); edycja konfiguracji tylko w Arenie.
- Przebieg zapisuje się na starcie i po każdej odpowiedzi; brakująca para prompt × konfiguracja = przerwany.
  Widoki trwającego przebiegu biorą go z `SuiteRunner.run()`, nie z bazy (tam jest starsza migawka).
- Arena i zestaw nie mogą działać jednocześnie (blokują to strony, serwisy nie wstrzykują się nawzajem).
- Średnia szybkość generowania = Σ tokenów / Σ czasu generowania (nie średnia z tok/s); średnie tylko z `done`.
- Porównanie przebiegów: prompty po treści (+ system), konfiguracje po `sameSettings`; „identyczne” tylko dla par `done`.
- `linkedSignal`: kopia robocza zestawu, wybór kolumn w panelu, wybrany prompt (wariant z `previous` — zachowuje
  wybór, gdy dochodzą nowe odpowiedzi).

Etap 4:
- Sędzia ocenia tylko odpowiedzi `done`; prompt z mniej niż 2 takimi jest pomijany. Thinking ocenianych modeli
  nie trafia do sędziego. System prompt kolumny też nie (to badana konfiguracja), system prompt promptu — tak.
- Klucze JSON sędziego po polsku w ASCII (`odpowiedzi`, `komentarz`, `oceny`, `porownanie`, `zwyciezca`, `remis`);
  klucz kryterium = `criterionKey(name)`. Średnią ważoną liczy kod; zwycięzca ≠ najwyższa średnia = „niespójny”.
- `orderSeed` (kolejność odpowiedzi) jest niezależny od `options.seed` (próbkowanie sędziego). Ziarno kolejności
  widać w podglądzie promptu i zostaje między ocenami, dopóki go nie wylosujesz — dwaj sędziowie dostają tę samą kolejność.
- Werdykt zapisuje żądanie pierwszej próby i wszystkie próby (treść, thinking, final, błąd); ponowienie = żądanie
  + `retryMessages`. Błąd HTTP i Stop nie są ponawiane. `MAX_ATTEMPTS = 3`.
- Arena, zestaw i sędzia wzajemnie się blokują (strony sprawdzają `running()` pozostałych serwisów).
- Pliki `*.testing.ts` = dane testowe współdzielone przez specy (wyłączone z `tsconfig.app.json`).

Etap 5:
- Moja kolejność na ślepo ma osobne, niezapisywane ziarno (losowane przy wejściu na stronę); zapisana ocena
  pamięta etykiety, które widziałem. Na ślepo widać tylko treść — bez modelu, statystyk i thinkingu.
- Oceny sędziego przy odpowiedzi pokazują się dopiero po zapisaniu mojej oceny.
- Ocena sędziego odpowiedzi = średnia ważona; przy parach średnia ze wszystkich par z tą odpowiedzią.
- Zgodność co do zwycięzcy liczona na werdyktach (przy parach — na parach); remis musi się zgadzać dokładnie.

Etap 6:
- Eksperyment = `LabExperiment` (rodzaj + id ocen) + zwykłe oceny sędziego z `purpose: 'lab'` i `variant`.
  Wyniku nie zapisujemy — liczy go czysta funkcja z `bias-analysis.ts` na zapisanych ocenach.
- Pozycja: dwie oceny z tym samym `orderSeed`, druga z `reversed` (dokładne odwrócenie, nie nowe losowanie).
  Werdykty łączone po `promptId` + posortowanych `configIds`.
- Długość: bez nowych wywołań. Spearman długości treści (znaki) z oceną sędziego i z moją oceną + udział wygranych
  najdłuższej odpowiedzi wobec oczekiwanego.
- Stabilność: N ocen przy temperature T z `seed` 1..N + dwie kontrolne przy 0 (seed 1 i 2), kolejność ta sama.
  Miary: SD oceny odpowiedzi (n−1), ten sam zwycięzca we wszystkich powtórzeniach, identyczny tekst kontroli.
- Rodzina: każdy sędzia ocenia ten sam przebieg w tej samej kolejności. Preferencja = średnie odchylenie od średniej
  sędziów dla własnej rodziny − dla pozostałych (odejmuje ogólną surowość sędziego). Sędzia z thinkingiem dostaje
  `think: false`, reszta ustawień jak w widoku Sędzia.
- Wykres słupkowy zaczyna się od 0 — wartości ujemne (odchylenia) tylko w tabeli. Kategorie, które nie są
  konfiguracjami (pozycje A/B), mają `series: -1` = neutralny szary.
- Przerwany eksperyment (np. po przeładowaniu strony) widać jako „kompletne oceny x z y”; liczy się z tego, co zapisano.
- Podsumowanie: jeden wykres na miarę (różne jednostki nie dzielą osi); ocena sędziego tylko z ocen `purpose: 'main'`.

Etap 7:
- Eksport przebiegu zabiera jego oceny sędziego, moje oceny i eksperymenty (`EXPORT_VERSION` 2; plik v1 wczytuje się
  dalej). Ocena, moja ocena i eksperyment muszą wskazywać przebieg z tego samego pliku, eksperyment — oceny z pliku.
  Import w jednej transakcji: wszystko albo nic.
- Ramki „Co tu widać?” mają najwyżej 5 zdań; szczegóły trafiają do opisów przy kontrolkach.

## Zależności

Runtime: tylko `idb` 8. Dev: to, co dał `ng new`, plus `fake-indexeddb` 6 (testy IndexedDB) i
`@playwright/test` (e2e, etap 7). Każda inna paczka wymaga uzasadnienia i zgody użytkownika.

## Testy

- Vitest, plik `*.spec.ts` obok testowanego pliku; nazwy `describe`/`it` po angielsku.
- Testuj czyste funkcje i serwisy; `fetch` mockuj przez `vi.stubGlobal('fetch', …)`, `OllamaClient` w serwisach
  podmieniaj przez `{ provide: OllamaClient, useValue: fake }` (zob. `arena-store.spec.ts`).
- `src/test-setup.ts` przywraca `localStorage` z jsdom — Node 26 przesłania go własnym (undefined bez flagi).
- Efekty (`effect`) w testach uruchamia `TestBed.tick()`.
- IndexedDB w testach: `import 'fake-indexeddb/auto'` i w `beforeEach` `globalThis.indexedDB = new IDBFactory()`
  (świeża baza na test, zob. `db.spec.ts`). Serwisy używające bazy dostają fake `{ provide: Database, useValue }`.
- Angular usuwa węzły tekstowe złożone z samych białych znaków między elementami: `<b>x:</b> <span>` traci spację.
- E2E: Playwright w `e2e/`, Ollama zamockowana przez `page.route` (`e2e/ollama-mock.ts`). Atrapa sędziego czyta
  etykiety i kryteria ze schematu `format` i ocenia po treści odpowiedzi — test sprawdza, że A/B wracają do modeli.
  Każdy test ma świeży kontekst przeglądarki (pusta IndexedDB i localStorage); stan startowy przez `addInitScript`.
  Pliki e2e transpiluje Playwright — `ng build` ich nie typuje. Selektory po rolach i tekstach widocznych dla użytkownika.

## Warstwa edukacyjna

- Każdy widok ma `<app-explain-box>` („Co tu widać?”) z 3–5 zdaniami o pojęciu, którego dotyczy.
- Surowa komunikacja (JSON żądania, linie NDJSON) ma być widoczna tam, gdzie się odbywa.

## Etapy

Każdy etap: `ng build` bez błędów → zielone `ng test` → prettier → commit na `main` z opisem → podsumowanie dla użytkownika
(co powstało, co sprawdzić ręcznie).

1. ✅ Szkielet, proxy, rdzeń Ollamy (NDJSON, klient, statystyki), widok Modele.
2. ✅ Arena: kolumny 2–4, parametry, tryby po kolei/równolegle, Stop, thinking, surowe dane, wykresy, ostrzeżenie o przeładowaniu.
3. ✅ Zestawy, IndexedDB, historia, porównanie przebiegów, eksport/import, przykładowy zestaw.
4. ✅ Sędzia: rubryka, anonimizacja, JSON Schema, walidacja i ponowienia, listwise/pairwise, ostrzeżenia, podgląd promptu.
5. ✅ Moje oceny na ślepo i metryki zgodności.
6. ✅ Laboratorium biasów i podsumowanie.
7. ✅ E2E, przegląd ramek „Co tu widać?”, README z eksperymentami, porządki.
