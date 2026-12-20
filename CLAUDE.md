# Werdykt — konwencje projektu

Edukacyjna arena lokalnych modeli Ollama z sędzią LLM. Wymagania pierwotnej wersji: [SPEC.md](SPEC.md) —
użytkownik potem ją uprościł (zob. „Uproszczenie” niżej); pełna wersja jest pod tagiem `pelna-wersja`.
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
  w `OllamaClient.requestJson` (poza rzutowaniem `event.target` w komponentach). Ustawienia z `localStorage`
  czytają funkcje `parse…` (pole po polu, z wartością domyślną przy błędzie).
- Identyfikatory po angielsku, UI po polsku. Komentarze po polsku i tylko tam, gdzie tłumaczą koncepcję LLM
  (np. czemu `num_predict` obejmuje thinking) — nie komentuj oczywistego kodu.
- Logika w czystych funkcjach w osobnych plikach (`ndjson.ts`, `generation.ts`, `experiments.ts`, …); komponenty są cienkie.
  Czas (`performance.now()`), losowość (`random`) i I/O przekazuj jako argumenty, żeby funkcje dało się testować.
- Bez abstrakcji „na zapas”. Mało plików, dobre nazwy.
- Bez bibliotek UI i wykresów: czysty CSS (zmienne w `src/styles.css`) i SVG.

## Struktura

```
src/app/
  core/      komunikacja z Ollamą
             ollama-api.ts   typy API (pola udokumentowane vs „zaobserwowane” w 0.40.24 — te są opcjonalne)
             ndjson.ts       bajty → linie → zdarzenia strumienia (TextDecoder { stream: true }, niepełna linia)
             ollama-client.ts serwis fetch: listModels, showModel, listRunning, unload, streamChat (AsyncGenerator)
             generation.ts   reduktor stanu generowania + statystyki (ns → ms, tok/s, TTFT) + consumeStream
             model-facts.ts  fakty o modelu z /api/show i /api/ps, estimateTokens (znaki / 2,5)
             column-config.ts ColumnConfig (model + parametry), buildChatRequest, parseStoredColumns
  shared/    explain-box.ts („Co tu widać?”), format.ts (liczby po polsku, odmiana `formatCount`, STATUS_LABELS,
             excerpt), bar-chart.ts (SVG)
  models/    widok Modele
  arena/     arena-store.ts (serwis root: kolumny, runda, po kolei/równolegle, Stop), load-analysis.ts
             (warm/cold/reload), column-editor.ts, column-output.ts, arena-page.*
  judge/     rubric.ts (Criterion, DEFAULT_CRITERIA, criterionKey, weightedScore, verdictScores, winnerByScores),
             judge-prompt.ts (LABELS A/B, schemat, prompty, buildJudgeRequest, retryMessages),
             judge-validation.ts (parseVerdict → błędy pisane do modelu, toVerdictResult),
             judge-setup.ts (ustawienia w localStorage, ostrzeżenia, contextWarning),
             judge-store.ts (runVerdict z ponowieniami, labelOrder, serwis root JudgeStore: pytanie → 2 odpowiedzi
             → werdykt), judge-page.*, rubric-editor.ts, verdict-card.ts
  experiments/ experiments.ts (5 definicji: plan żądań + raport z wynikami — czyste funkcje),
             experiment-runner.ts (serwis root: wyładowanie, partie kroków po kolei/naraz, Stop; ustawienia kart
             w localStorage), experiments-page.*
docs/        architektura.html → architektura.pdf (node docs/render-pdf.mjs); aktualizuj po zmianach struktury
             przewodnik.html → przewodnik.pdf (node docs/render-pdf.mjs przewodnik): widoki ze zrzutami
             z docs/przewodnik/*.jpg; aktualizuj po zmianach UI
e2e/         ollama-mock.ts (atrapa /api/tags, /show, /ps, /chat przez page.route), *.spec.ts (Playwright)
```

Wykresy: kolory kolumn to `--series-1..4` w `src/styles.css` (paleta sprawdzona walidatorem CVD dla jasnego
i ciemnego motywu). Kolor idzie za kolumną (w Sędzi — za modelem 1/2), nie za miejscem w rankingu. Przy słupku
zawsze etykieta i wartość (w jasnym motywie kolory 2–4 mają kontrast < 3:1, więc sam kolor nie może nieść informacji).

## Ollama — ustalenia (zweryfikowane, nie zgaduj)

Przed użyciem nowego pola sprawdź docs.ollama.com i odpowiedź działającego serwera.
- Czasy w odpowiedziach są w **nanosekundach**. Metryki są tylko w ostatniej linii strumienia (`done: true`).
- Błąd w trakcie strumienia: linia `{"error": "…"}` przy HTTP 200. Strumień bez `done: true` = niekompletny.
- Błędy HTTP: `{"error": "…"}` z kodem 4xx/5xx (404 nieznany model, 400 zły JSON).
- `num_predict` obejmuje tokeny thinkingu — przy małym limicie odpowiedź może być pusta (`done_reason: "length"`).
  qwen3:8b, „Ile to 17 × 24?”, limit 100: 100 tokenów myślenia, pusta odpowiedź; bez thinkingu — 4 tokeny.
- Domyślny `num_ctx` to 4096 (widać w `/api/ps`), choć qwen3 obsługuje 40 960.
- `think`: boolean albo poziom z `/api/show` → `thinking.values`. `thinking.values: [false]` = brak thinkingu
  (llama3.2); `think: true` do takiego modelu → HTTP 400. `format` (JSON Schema) działa razem z `think`.
- Wyładowanie: `POST /api/chat` z `messages: []` i `keep_alive: 0` → `done_reason: "unload"`. Jest asynchroniczne:
  model znika z `/api/ps` dopiero po kilku sekundach (wcześniej ma `expires_at` ≈ teraz).
- `format` (JSON Schema) wymusza kolejność pól, `enum` oraz `minimum`/`maximum` liczb całkowitych (prompt
  „oceń 0–100” dał oceny przycięte do zakresu). Pole tekstowe bez limitu potrafi się zapętlić (llama3.2 generowała
  > 3 min) — sędzia ma zawsze `num_predict` i `maxLength`, a walidacja obsługuje ucięty JSON.
- Prompt dłuższy niż `num_ctx` — **zależy od modelu**. llama3.2 i qwen3 obcinają go **bez błędu** do ok. połowy
  kontekstu (ctx 1024 → 514 tokenów, 2048 → 1026, 8192 → 4098), a wiadomość systemowa z początku przepada.
  gemma3 zwraca HTTP 400 „the prompt is longer than the context length…”. Sędzia ma domyślnie `num_ctx: 8192`
  + ostrzeżenie.
- Polski tekst to ok. 2,4 znaku na token (gemma3, llama3.2, qwen3) — `estimateTokens` dzieli przez 2,5.

Zmierzone (Ollama 0.40.24, RTX 4070 12 GB):
- `load_duration`: model w pamięci 2–25 ms, zimny start 1–30 s (gemma3:4b ~1,6 s, TTFT 1,7 s → ~40 ms w pamięci).
  Dwa równoległe żądania przy zimnym starcie pokazują OBA ~to samo `load_duration` (drugie czeka na to samo
  ładowanie) — to nie jest przeładowanie.
- Zmiana `num_ctx` dla załadowanego modelu = ponowne ładowanie (~3 s, przy pełnym VRAM nawet ~12 s).
- `total − load − prompt − eval` = czas w kolejce (przy `OLLAMA_NUM_PARALLEL=1` drugie żądanie do tego samego
  modelu czeka — dwa naraz trwały tyle co po kolei, 2,1 s). Bez przerwania długiego generowania kolejne żądanie
  czekało 6,2 s, po przerwaniu 13 ms — abort `fetch` przez proxy faktycznie zatrzymuje generowanie na serwerze.
- `temperature: 0` → `seed` bez znaczenia (identyczny tekst). `temperature: 1` + ten sam `seed` → identyczny tekst.
  **Ale** pierwsze żądanie po załadowaniu (`prompt_eval_cached_count` 0) przy `temperature: 0` dało inny tekst niż
  kolejne, które brały początek promptu z cache (gemma3, qwen3; llama3.2 — ten sam). Stąd rozgrzewka
  przed porównaniem seedów.
- Pierwsze generowanie po załadowaniu bywa wielokrotnie wolniejsze (qwen3: 2,6 tok/s zamiast 87).
- gemma3:4b sama w VRAM: ~140 tok/s generowania. Przy trzech modelach naraz (~11,7 GB) prompt szedł ~5 tok/s.

## Uproszczenie (grudzień 2026, decyzja użytkownika)

„Aplikacja jest dość skomplikowana, każda zakładka powinna być niezależna, nie zapisuj wyników, zrób tylko
podstawowe eksperymenty.” Usunięte: Zestawy, Historia, Moje oceny, Laboratorium, Podsumowanie, IndexedDB (`idb`),
eksport/import. Stan sprzed zmiany: tag `pelna-wersja`.
- 4 zakładki: **Modele**, **Arena**, **Sędzia**, **Eksperymenty**. Każda działa sama — nie potrzebuje danych z innej.
- Wyniki tylko w pamięci serwisów (`providedIn: 'root'`, przeżywają zmianę zakładki, znikają po odświeżeniu).
  `localStorage` trzyma tylko ustawienia: kolumny areny (`werdykt.arena.columns`), ustawienia sędziego
  (`werdykt.judge.setup`), model i prompt kart eksperymentów (`werdykt.experiments.settings`).
- Arena, Sędzia i Eksperymenty wzajemnie się blokują (strony sprawdzają `running()` pozostałych serwisów —
  pomiary jednej pracy zaburzałyby drugą). Nagłówek pokazuje, co trwa, z linkiem do zakładki.

## Decyzje projektowe

Arena:
- 2–4 kolumny = konfiguracje (model + parametry); tryb po kolei (model ładuje się raz na kolumnę) albo równolegle.
- Puste pole opcji nie trafia do żądania — działa wartość z Modelfile. `think` wysyłany tylko, gdy ustawiony.
- Średnia szybkość generowania = Σ tokenów / Σ czasu generowania (nie średnia z tok/s); średnie tylko z `done`.

Sędzia:
- Przepływ: pytanie (+ opcjonalna odpowiedź wzorcowa, widzi ją tylko sędzia) → model 1 i model 2 odpowiadają
  po kolei w kolejności etykiet → mój typ na ślepo (opcjonalny) → werdykt. Modele odsłaniają się po werdykcie.
- Kolejność A/B losuje `labelOrder(random)` przy generowaniu; „Oceń ponownie” używa tych samych etykiet.
- Sędzia ocenia tylko, gdy obie odpowiedzi są `done`. Thinking ocenianych modeli nie trafia do sędziego.
- Schemat JSON sędziego: uzasadnienie **przed** ocenami. Klucze po polsku w ASCII (`odpowiedzi`, `komentarz`,
  `oceny`, `porownanie`, `zwyciezca`, `remis`); klucz kryterium = `criterionKey(name)`. Średnią ważoną liczy kod;
  zwycięzca ≠ najwyższa średnia = „niespójny”.
- Ponowienie po błędnym JSON-ie dokleja do rozmowy odpowiedź i opis błędu (przy `temperature: 0` identyczne
  ponowienie dałoby ten sam wynik). Błąd HTTP i Stop nie są ponawiane. `MAX_ATTEMPTS = 3`.
- „Mały sędzia” = poniżej 10B parametrów. Ta sama rodzina = `details.family`.

Eksperymenty:
- Eksperyment = `ExperimentDefinition`: `plan(input)` zwraca kroki (żądania) z numerem partii — ta sama partia idzie
  równolegle, kolejne po kolei; `report(outcomes)` liczy tabelę i wnioski. Wnioski pisze kod z liczb tego
  uruchomienia (np. „identyczne / różne”), a obok stoi, czego się spodziewać.
- Pięć eksperymentów: temperatura i seed, thinking a `num_predict`, ciche obcinanie promptu, zimny start,
  po kolei vs równolegle. Kroki z `warmup: true` ładują model i nie trafiają do tabeli.
- Zimny start wyładowuje model tylko, gdy jest w `/api/ps`, i czeka (do 40 × 500 ms), aż z niego zniknie.
- W eksperymentach nie o thinkingu wysyłamy `think: false` — tylko gdy model na to pozwala.

Wspólne: `GenerationResult` (migawka do widoku) ma liczbę linii NDJSON i ostatnią linię z metrykami; czasy klienta
jako odstępy w ms (`ttftMs`, `firstContentMs`, `wallMs`).

## Zależności

Runtime: tylko Angular (bez dodatkowych paczek). Dev: to, co dał `ng new`, plus `@playwright/test` (e2e).
Każda inna paczka wymaga uzasadnienia i zgody użytkownika.

## Testy

- Vitest, plik `*.spec.ts` obok testowanego pliku; nazwy `describe`/`it` po angielsku.
- Testuj czyste funkcje i serwisy; `fetch` mockuj przez `vi.stubGlobal('fetch', …)`, `OllamaClient` w serwisach
  podmieniaj przez `{ provide: OllamaClient, useValue: fake }` (zob. `arena-store.spec.ts`, `experiment-runner.spec.ts`).
- `src/test-setup.ts` przywraca `localStorage` z jsdom — Node 26 przesłania go własnym (undefined bez flagi).
- Efekty (`effect`) w testach uruchamia `TestBed.tick()`.
- Pliki `*.testing.ts` = dane testowe współdzielone przez specy (wyłączone z `tsconfig.app.json`).
- Angular usuwa węzły tekstowe złożone z samych białych znaków między elementami: `<b>x:</b> <span>` traci spację.
- E2E: Playwright w `e2e/`, Ollama zamockowana przez `page.route` (`e2e/ollama-mock.ts`). Atrapa sędziego czyta
  etykiety i kryteria ze schematu `format` i ocenia po treści odpowiedzi — test sprawdza, że A/B wracają do modeli.
  Atrapa odpowiada jak Ollama: przy `temperature 0` tekst nie zależy od `seed`, przy > 0 — zależy.
  Każdy test ma świeży kontekst przeglądarki (pusty localStorage); stan startowy przez `addInitScript`.
  Pliki e2e transpiluje Playwright — `ng build` ich nie typuje. Selektory po rolach i tekstach widocznych dla użytkownika.

## Warstwa edukacyjna

- Każdy widok ma `<app-explain-box>` („Co tu widać?”) z najwyżej 5 zdaniami o pojęciu, którego dotyczy;
  szczegóły trafiają do opisów przy kontrolkach i kartach.
- Surowa komunikacja (JSON żądania, linie NDJSON, ostatnie linie z metrykami) ma być widoczna tam, gdzie się odbywa.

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
8. ✅ Uproszczenie: 4 niezależne zakładki, wyniki tylko w pamięci, 5 podstawowych eksperymentów (etapy 3, 5, 6
   i część 4 usunięte — są pod tagiem `pelna-wersja`).
