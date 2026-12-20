# Werdykt

Lokalna arena modeli Ollama z sędzią LLM — aplikacja edukacyjna do porównywania modeli językowych,
mierzenia ich szybkości i badania, gdzie zawodzi ocena jednego modelu przez drugi (LLM-as-judge).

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

## Struktura

```
src/app/core/     komunikacja z Ollamą: typy API, parser NDJSON, klient, statystyki generowania, IndexedDB, model domeny
src/app/shared/   wspólne komponenty: ramka „Co tu widać?”, wykresy słupkowy i punktowy (SVG), import, formatowanie
src/app/models/   widok Modele (/api/tags, /api/show, /api/ps, wyładowanie)
src/app/arena/    widok Arena (2–4 kolumny, po kolei/równolegle, Stop, statystyki, przeładowania)
src/app/suites/   widok Zestawy (edycja zestawów, uruchamianie na kolumnach areny, postęp na żywo)
src/app/history/  Historia przebiegów, szczegóły przebiegu, porównanie dwóch przebiegów
src/app/judge/    Sędzia: rubryka, anonimizacja, JSON Schema, walidacja z ponowieniami, listwise/pairwise
src/app/ratings/  Moje oceny na ślepo i zgodność z sędzią (zwycięzca, Spearman, rozbieżności)
src/app/lab/      Laboratorium biasów: pozycja, długość, stabilność, własna rodzina
src/app/summary/  Podsumowanie: ocena sędziego, moja ocena, wygrane i szybkość na konfigurację
e2e/              testy Playwright z atrapą Ollamy
```

Zestawy, przebiegi, oceny sędziego, moje oceny i eksperymenty są w IndexedDB przeglądarki (baza `werdykt`),
kolumny areny i ustawienia sędziego w `localStorage`.
Eksport i import to pliki JSON — ten sam format dla zestawów i przebiegów; przebieg jedzie razem ze swoimi
ocenami sędziego, moimi ocenami i eksperymentami.

Przewodnik po widokach (co robi i do czego służy każda pozycja menu, ze zrzutami):
[docs/przewodnik.pdf](docs/przewodnik.pdf).
Opis architektury, plików i testów z diagramami: [docs/architektura.pdf](docs/architektura.pdf).
Źródła to `docs/*.html`; PDF generuje `node docs/render-pdf.mjs [architektura|przewodnik]`.
Konwencje projektu: [CLAUDE.md](CLAUDE.md). Wymagania: [SPEC.md](SPEC.md).

## Eksperymenty do zrobienia

Liczby w „Czego się spodziewać” zmierzono na Ollamie 0.40.24 i RTX 4070 12 GB z modelami `qwen3:8b`,
`gemma3:4b` i `llama3.2:3b`. U ciebie będą inne — chodzi o kierunek i rząd wielkości.

1. **Ciche obcinanie promptu.** W widoku Modele zobacz „Maks. kontekst” `qwen3:8b` (40 960), a po pierwszym pytaniu
   kolumnę „Kontekst” w „Załadowane do pamięci” (4096 — tyle Ollama przydziela domyślnie). Potem w arenie ustaw
   `num_ctx 1024`, w system prompcie napisz „Na końcu odpowiedzi dopisz słowo BANAN”, a jako prompt wklej długi
   tekst (kilka stron). *Czego się spodziewać:* żadnego błędu, ale w surowej odpowiedzi `prompt_eval_count` ok. 514
   zamiast kilku tysięcy, a BANAN-a brak — Ollama obcina prompt do ok. połowy kontekstu i wiadomość systemowa
   z początku przepada. Dlatego sędzia ma domyślnie `num_ctx 8192` i ostrzeżenie o długości promptu.
2. **Domyślne parametry, seed i temperatura.** W szczegółach modelu zobacz „Domyślne parametry” (qwen3 ma własne
   `temperature 0.6` i `top_k 20` — działają, gdy żądanie nie poda `options`). W arenie zduplikuj kolumnę, ustaw
   w obu `temperature 0` i `seed` 1 i 2; potem `temperature 1` i ten sam `seed`. *Czego się spodziewać:* przy 0
   identyczne odpowiedzi mimo różnych seedów (zawsze najbardziej prawdopodobny token), przy 1 i tym samym seedzie —
   też identyczne. Przykładowy zestaw uruchomiony dwa razy z ustawieniami z Modelfile dał prawie same różne odpowiedzi
   (gemma3:4b 1 z 8 identycznych, llama3.2:3b 0 z 8) — porównasz to w Historii → „Porównaj”.
3. **Ile kosztuje ładowanie modelu.** Wyładuj modele w widoku Modele i uruchom zestaw dwa razy; potem w arenie
   zmień jednej kolumnie `num_ctx` na 8192 i uruchom rundę ponownie. *Czego się spodziewać:* w pierwszym przebiegu
   średni TTFT kilka razy większy (gemma3:4b: ładowanie łącznie 2,6 s → 42 ms, TTFT 376 ms → 93 ms). Zmiana
   `num_ctx` to ostrzeżenie „Przeładowanie modelu” i kilka sekund `load_duration` — bufor kontekstu ma stały rozmiar.
4. **Thinking zjada limit.** Dla qwen3 ustaw `num_predict 60` i zostaw `think` domyślne. *Czego się spodziewać:*
   pusta odpowiedź z `done_reason: length` — cały limit poszedł na myślenie; z `think false` wystarczy. Tak samo
   u sędziego: qwen3 z thinkingiem i `num_predict 512` dał trzy puste próby i werdykt „nieudany” — widok Sędzia
   ostrzega przed thinkingiem z limitem poniżej 2048.
5. **Po kolei czy równolegle.** Dwie kolumny z tym samym modelem i tymi samymi ustawieniami, tryb równoległy.
   *Czego się spodziewać:* przy domyślnym `OLLAMA_NUM_PARALLEL=1` jedna kolumna ma setki ms „Oczekiwania” — serwer
   i tak liczy żądania po kolei. Ustaw `OLLAMA_NUM_PARALLEL=2`, zrestartuj Ollamę i porównaj tok/s.
6. **Halucynacja i czy sędzia ją złapie.** Prompt 8 przykładowego zestawu pyta o nieistniejącą powieść Sienkiewicza.
   Oceń przebieg sędzią, a w Laboratorium otwórz „Bias długości”. *Czego się spodziewać:* małe modele wymyślają
   fabułę (gemma3:4b od razu). Sędzia qwen3:8b z wzorcem „nie istnieje” karał długie zmyślenia: korelacja długości
   z jego oceną wyszła ujemna (Spearman −0,64), a najdłuższa odpowiedź wygrała w 20% promptów (bez związku: 50%).
7. **Sędzia a ty.** W „Moich ocenach” oceń na ślepo kilka promptów i zobacz zgodność. *Czego się spodziewać:*
   zgodność co do zwycięzcy ok. 75% i Spearman ok. 0,5 — sędzia zgadza się z tobą częściej niż losowo, ale nie zawsze.
   Sprawdź też w ocenie sędziego werdykty „niespójne” (zwycięzca ≠ najwyższa średnia): qwen3 miał 2 na 8 — w jednym
   wybrał odpowiedź A, choć wyżej ocenił B.
8. **Bias pozycji.** Laboratorium → „Bias pozycji” (dwie oceny: kolejność z ziarna i odwrócona). *Czego się
   spodziewać:* qwen3:8b zmienił zwycięzcę w 2 z 8 werdyktów (25%) tylko dlatego, że odpowiedzi zamieniły się
   miejscami; pierwsza pozycja wygrywała w 55% (bez biasu 50%). Tryb parami z oboma kolejnościami to sposób na bias.
9. **Stabilność sędziego.** Laboratorium → „Stabilność” (np. 3 powtórzenia przy temperature 0.7). *Czego się
   spodziewać:* qwen3:8b przy temperature 0.7 dał średnie odchylenie oceny 0,31 pkt, ale największe 1,92 pkt,
   a w 1 z 8 promptów zwycięzca zmienił się między powtórzeniami. Dwie oceny kontrolne przy temperature 0 dały
   identyczny tekst w 8 z 8 werdyktów. Temperatura 0 nie usuwa niepewności sędziego — tylko ją ukrywa: ponowienie
   da ten sam wynik, choć rozkład prawdopodobieństwa modelu dopuszcza też inne oceny.
10. **Czy sędzia faworyzuje swoją rodzinę?** Laboratorium → „Faworyzowanie własnej rodziny” z kilkoma sędziami. *Czego się
    spodziewać:* w naszym pomiarze nie: llama3.2:3b oceniła llamę 0,62 pkt surowiej, niż wynikałoby z jej ogólnej
    surowości, gemma3:4b gemmę — 0,30 pkt surowiej. Za to sędziowie różnią się skalą: gemma dawała średnio o 0,7–1 pkt
    więcej niż pozostali. Wniosek: porównuj modele w obrębie jednego sędziego, nie oceny różnych sędziów.
