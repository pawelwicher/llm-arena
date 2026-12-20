# Werdykt

Lokalna arena modeli Ollama z sędzią LLM — aplikacja edukacyjna do porównywania modeli językowych,
mierzenia ich szybkości, podstawowych eksperymentów z parametrami generowania i oceny jednego modelu
przez drugi (LLM-as-judge).

Aplikacja nie ma backendu: Angular rozmawia z Ollamą przez proxy dev servera.

## Wymagania

- Node 22.22+, 24.15+ albo 26+ (wymóg Angulara 22), npm 11. Projekt powstał na Node 26.8.2 / npm 11.19.1.
- Angular CLI 22.
- [Ollama](https://ollama.com) działająca na `http://localhost:11434` i co najmniej jeden model do czatu, np.:

  ```
  ollama pull qwen3:8b
  ```

## Uruchomienie

```
npm install
npm start
```

Aplikacja: http://localhost:4200. Żądania do `/api/*` dev server przekazuje do Ollamy (`proxy.conf.json`).

> Jeśli `npm install` kończy się błędem `Cannot read properties of null (reading 'edgesOut')`,
> globalny npm jest za stary (znany błąd npm 10). Zaktualizuj go (`npm install -g npm@11`)
> albo użyj npm dołączonego do Node.

Testy jednostkowe (Vitest) i end-to-end (Playwright):

```
npx ng test --watch=false
npm run e2e
```

Testy e2e uruchamiają własny dev server na porcie 4311 i zainstalowanego Chrome'a; Ollama nie jest do nich
potrzebna (odpowiedzi podstawia `e2e/ollama-mock.ts`).

## Zmienne środowiskowe Ollamy

Ustawia się je dla serwera Ollamy, nie dla aplikacji. Na Windows: zamknij Ollamę (ikona w zasobniku),
ustaw zmienną dla swojego konta (np. w PowerShell
`[Environment]::SetEnvironmentVariable('OLLAMA_NUM_PARALLEL', '2', 'User')`) i uruchom Ollamę ponownie.

| Zmienna | Domyślnie | Znaczenie dla aplikacji |
|---|---|---|
| `OLLAMA_NUM_PARALLEL` | 1 | Ile żądań **jeden model** obsługuje naraz. Przy 1 tryb równoległy areny dla tego samego modelu i tak ustawia żądania w kolejce. Każde równoległe żądanie dostaje własny bufor kontekstu, więc pamięć rośnie razy N. |
| `OLLAMA_MAX_LOADED_MODELS` | 3 × liczba GPU | Ile **różnych modeli** może być w pamięci jednocześnie. Model, który się nie mieści w VRAM, wypycha inny — widać to jako duży `load_duration`. |
| `OLLAMA_MAX_QUEUE` | 512 | Ile żądań może czekać w kolejce; powyżej serwer zwraca 503. |
| `OLLAMA_KEEP_ALIVE` | 5m | Jak długo model zostaje w pamięci po ostatnim żądaniu. |
| `OLLAMA_CONTEXT_LENGTH` | 4096 | Domyślny `num_ctx`, gdy żądanie go nie poda. |

## Zakładki

| Zakładka | Co robi |
|---|---|
| **Modele** | Lista zainstalowanych modeli (`/api/tags`), szczegóły z `/api/show` (rodzina, kwantyzacja, maks. kontekst, domyślne parametry, thinking), modele w pamięci (`/api/ps`) i wyładowanie. |
| **Arena** | Jeden prompt do 2–4 konfiguracji (model + parametry) po kolei albo równolegle. Odpowiedzi na żywo, statystyki (ładowanie, TTFT, tok/s, kolejka), wykresy, surowe żądanie i linie NDJSON. |
| **Sędzia** | Pytanie → dwa modele odpowiadają → twój typ na ślepo (opcjonalnie) → model-sędzia ocenia odpowiedzi A i B według rubryki, w JSON-ie wymuszonym przez JSON Schema. Modele odsłaniają się po werdykcie. |
| **Eksperymenty** | Pięć gotowych eksperymentów (karty z przyciskiem „Uruchom”): temperatura i seed, thinking a limit tokenów, ciche obcinanie promptu, zimny start, po kolei czy równolegle. Tabela wyników i wnioski z liczb. |

Zakładki są od siebie niezależne. **Wyniki są tylko w pamięci** — przeżywają przejście do innej zakładki, ale
znikają po odświeżeniu strony. `localStorage` pamięta tylko ustawienia: kolumny areny, ustawienia sędziego
oraz model i prompt kart eksperymentów. Arena, Sędzia i Eksperymenty nie działają jednocześnie (jedna praca
zaburzałaby pomiary drugiej); nagłówek pokazuje, co właśnie trwa.

> Wcześniejsza, rozbudowana wersja (zestawy promptów, historia przebiegów w IndexedDB, moje oceny, laboratorium
> biasów, podsumowanie, eksport/import) jest w repozytorium pod tagiem `pelna-wersja`.

## Struktura

```
src/app/core/         komunikacja z Ollamą: typy API, parser NDJSON, klient, statystyki generowania, fakty o modelu
src/app/shared/       wspólne: ramka „Co tu widać?”, wykres słupkowy (SVG), formatowanie liczb po polsku
src/app/models/       zakładka Modele
src/app/arena/        zakładka Arena (kolumny, po kolei/równolegle, Stop, statystyki, przeładowania)
src/app/judge/        zakładka Sędzia: rubryka, prompt i JSON Schema, walidacja z ponowieniami, przepływ na ślepo
src/app/experiments/  zakładka Eksperymenty: definicje (plan żądań + raport), wykonawca, strona z kartami
e2e/                  testy Playwright z atrapą Ollamy
```

Przewodnik po zakładkach (co robi i do czego służy każda, ze zrzutami): [docs/przewodnik.pdf](docs/przewodnik.pdf).
Opis architektury, plików i testów z diagramami: [docs/architektura.pdf](docs/architektura.pdf).
Źródła to `docs/*.html`; PDF generuje `node docs/render-pdf.mjs [architektura|przewodnik]`.
Konwencje projektu: [CLAUDE.md](CLAUDE.md). Wymagania pierwotnej wersji: [SPEC.md](SPEC.md).

## Eksperymenty do zrobienia

Liczby w „Czego się spodziewać” zmierzono na Ollamie 0.40.24 i RTX 4070 12 GB z modelami `qwen3:8b`,
`gemma3:4b` i `llama3.2:3b`. U ciebie będą inne — chodzi o kierunek i rząd wielkości.
Pierwsze pięć to karty w zakładce Eksperymenty; resztę robi się ręcznie w Arenie i Sędzi.

1. **Temperatura i seed.** *Czego się spodziewać* (gemma3:4b): przy `temperature 0` seed 1 i 2 dają identyczny
   tekst, przy `temperature 1` ten sam seed — też identyczny, a inny seed — inny. Haczyk: bez rozgrzewki pierwsze
   żądanie po załadowaniu modelu (liczone bez cache promptu, `prompt_eval_cached_count` 0) dało przy `temperature 0`
   inny tekst niż kolejne — u gemma3 i qwen3, u llama3.2 nie. Dlatego eksperyment zaczyna od rozgrzewki.
2. **Thinking zjada limit tokenów.** *Czego się spodziewać* (qwen3:8b, „Ile to 17 × 24?”): z thinkingiem i
   `num_predict 100` — pusta odpowiedź, `done_reason: length`, cały limit poszedł na myślenie; bez thinkingu
   wystarczyły 4 tokeny („408”); bez ciasnego limitu — 504 tokeny razem. To samo grozi sędziemu z thinkingiem:
   zakładka Sędzia ostrzega przed thinkingiem z limitem poniżej 2048.
3. **Ciche obcinanie promptu.** Hasło w wiadomości systemowej, potem ok. 3,6 tys. tokenów notatek, na końcu pytanie
   o hasło. *Czego się spodziewać:* llama3.2:3b przy `num_ctx 1024` przetworzyła 514 tokenów (z ok. 3,7 tys.) bez
   żadnego błędu i hasła nie znała („Nikt.”); przy 8192 — 3731 tokenów i „ŻURAW”. qwen3:8b zachowuje się tak samo.
   gemma3:4b zamiast obcinać zwraca HTTP 400 („the prompt is longer than the context length…”) — zachowanie zależy
   od modelu. W zakładce Modele porównaj „Maks. kontekst” (40 960 dla qwen3) z kolumną „Kontekst” modelu
   w pamięci (domyślnie 4096).
4. **Zimny start a model w pamięci.** *Czego się spodziewać* (gemma3:4b): ładowanie 1,6 s i pierwszy token po 1,7 s,
   a z modelem w pamięci — ładowanie kilka ms i pierwszy token po ok. 40 ms (ok. 40× szybciej). Większe modele
   ładują się dłużej (qwen3:8b: 2–3 s, z `num_ctx 8192` przy zajętym VRAM nawet ok. 12 s). W Arenie zmień jednej kolumnie `num_ctx` —
   zobaczysz ostrzeżenie „Przeładowanie modelu”: inny rozmiar kontekstu to ponowne ładowanie.
5. **Po kolei czy równolegle.** *Czego się spodziewać* (gemma3:4b, 150 tokenów): każde żądanie ok. 1,1 s; dwa
   naraz trwały razem 2,1 s — tyle co po kolei, bo jedno czekało 1,1 s w kolejce (`OLLAMA_NUM_PARALLEL=1`).
   Ustaw `OLLAMA_NUM_PARALLEL=2`, zrestartuj Ollamę i powtórz: oba liczą się naraz, każde trochę wolniej.
6. **Domyślne parametry modelu.** W zakładce Modele zobacz „Domyślne parametry” (qwen3 ma własne `temperature 0.6`
   i `top_k 20`). W Arenie dwie kolumny z tym samym modelem bez ustawionych opcji dadzą zwykle różne odpowiedzi —
   puste pole nie znaczy „0”, tylko „wartość z Modelfile”.
7. **Czy sędzia sprawdza fakty?** Zakładka Sędzia, domyślne pytanie o pierwsze wydanie „O obrotach sfer niebieskich”
   (wzorzec: 1543, Norymberga), modele gemma3:4b i llama3.2:3b, sędzia qwen3:8b z `think false`. *Czego się
   spodziewać:* llama3.2 pomyliła miasto (Praga, w innym uruchomieniu Przemyśl) i sędzia to wychwycił (6,3 wobec 8,4).
   Ale gemma3 dopisała zmyślonego wydawcę („Johannes Plötzek” — w rzeczywistości Johannes Petreius), a sędzia dał
   jej 8 za poprawność: sprawdza to, co jest we wzorcu, a resztę przyjmuje na wiarę.
8. **Stabilność sędziego.** Ustaw sędziemu `temperature 0.7` i kliknij kilka razy „Oceń ponownie”, za każdym
   razem z innym `seed` (ten sam seed da ten sam werdykt). *Czego się spodziewać:* oceny skaczą o punkt–dwa, a czasem zmienia się zwycięzca (w pełnej wersji: średnie odchylenie
   0,31 pkt, największe 1,92 pkt). Przy `temperature 0` werdykt się powtarza — to nie usuwa niepewności sędziego,
   tylko ją ukrywa.
9. **Mały sędzia i własna rodzina.** Ustaw sędzią llama3.2:3b i oceniaj llama3.2 kontra gemma3. Zakładka pokaże
   ostrzeżenia (sędzia < 10B parametrów, sędzia ocenia własną odpowiedź). W pełnej wersji nie znaleźliśmy
   faworyzowania własnej rodziny, za to sędziowie różnili się skalą (gemma dawała średnio o 0,7–1 pkt więcej) —
   porównuj modele w obrębie jednego sędziego, nie oceny różnych sędziów.
