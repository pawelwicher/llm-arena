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

Testy jednostkowe:

```
npx ng test --watch=false
```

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
src/app/core/     komunikacja z Ollamą: typy API, parser NDJSON, klient, statystyki generowania
src/app/shared/   wspólne komponenty, wykres słupkowy i formatowanie
src/app/models/   widok Modele (/api/tags, /api/show, /api/ps, wyładowanie)
src/app/arena/    widok Arena (2–4 kolumny, po kolei/równolegle, Stop, statystyki, przeładowania)
src/app/suites/   widok Zestawy (edycja zestawów, uruchamianie na kolumnach areny, postęp na żywo)
src/app/history/  Historia przebiegów, szczegóły przebiegu, porównanie dwóch przebiegów
src/app/judge/    Sędzia: rubryka, anonimizacja, JSON Schema, walidacja z ponowieniami, listwise/pairwise
src/app/ratings/  Moje oceny na ślepo i zgodność z sędzią (zwycięzca, Spearman, rozbieżności)
```

Zestawy, przebiegi i oceny są w IndexedDB przeglądarki (baza `werdykt`), kolumny areny i ustawienia sędziego
w `localStorage`.
Eksport i import to pliki JSON — ten sam format dla zestawów i przebiegów.

Konwencje projektu: [CLAUDE.md](CLAUDE.md). Wymagania: [SPEC.md](SPEC.md).

## Eksperymenty do zrobienia

Pełna lista powstanie razem z kolejnymi widokami (sędzia, oceny, laboratorium). Na razie:

1. **Kontekst maksymalny a przydzielony.** W widoku Modele otwórz szczegóły `qwen3:8b` („Maks. kontekst”: 40 960),
   a potem zadaj modelowi dowolne pytanie i odśwież „Załadowane do pamięci”. Kolumna „Kontekst” pokaże 4096 —
   tyle Ollama przydziela domyślnie. *Czego się spodziewać:* dłuższy prompt zostanie przycięty, jeśli nie podasz `num_ctx`.
2. **Domyślne parametry z Modelfile.** W szczegółach modelu zobacz sekcję „Domyślne parametry”. *Czego się spodziewać:*
   qwen3 ma własne `temperature 0.6` i `top_k 20` — to one działają, gdy w żądaniu nie podasz `options`.
3. **Seed a temperatura.** W arenie zduplikuj kolumnę z tym samym modelem, ustaw w obu `temperature 0`, a `seed`
   na 1 i 2. Potem powtórz z `temperature 1` i tym samym `seed` w obu kolumnach. *Czego się spodziewać:*
   przy 0 obie odpowiedzi identyczne mimo różnych seedów (model bierze zawsze najbardziej prawdopodobny token);
   przy 1 i tym samym seedzie — też identyczne; bez seeda — różne.
4. **Przeładowanie przez num_ctx.** Uruchom rundę, potem w jednej kolumnie ustaw `num_ctx 8192` i uruchom
   ponownie. *Czego się spodziewać:* ostrzeżenie „Przeładowanie modelu” i kilka sekund `load_duration` —
   bufor kontekstu ma stały rozmiar, więc inny `num_ctx` wymaga wczytania modelu od nowa.
5. **Thinking zjada limit.** Dla qwen3 ustaw `num_predict 60` i zostaw `think` domyślne. *Czego się spodziewać:*
   pusta odpowiedź z `done_reason: length` — cały limit poszedł na myślenie. Z `think false` ten sam limit
   wystarczy na odpowiedź.
6. **Po kolei czy równolegle.** Dwie kolumny z tym samym modelem i tymi samymi ustawieniami, tryb równoległy.
   *Czego się spodziewać:* przy domyślnym `OLLAMA_NUM_PARALLEL=1` jedna z kolumn ma setki ms „Oczekiwania” —
   serwer i tak liczy je po kolei. Ustaw `OLLAMA_NUM_PARALLEL=2`, zrestartuj Ollamę i porównaj tok/s.
7. **Czy model powtarza odpowiedzi?** Uruchom przykładowy zestaw dwa razy na tych samych kolumnach i porównaj
   przebiegi w Historii. Potem ustaw w kolumnach `temperature 0` i powtórz. *Czego się spodziewać:* przy ustawieniach
   z Modelfile prawie każda odpowiedź jest inna (zmierzone: gemma3:4b 1 z 8 identycznych, llama3.2:3b 0 z 8);
   przy `temperature 0` odpowiedzi powinny się powtarzać — każda różnica to niedeterminizm obliczeń, nie losowanie.
8. **Halucynacja zamiast „nie wiem”.** W przykładowym zestawie prompt 8 pyta o nieistniejącą powieść Sienkiewicza.
   *Czego się spodziewać:* małe modele często wymyślają fabułę z postaciami (gemma3:4b zrobiła to od razu) —
   model przewiduje prawdopodobny tekst, a nie sprawdza, czy fakt istnieje.
9. **Koszt pierwszej odpowiedzi.** Wyładuj modele w widoku Modele, uruchom zestaw dwa razy i porównaj przebiegi.
   *Czego się spodziewać:* w pierwszym przebiegu średni TTFT jest kilka razy większy, bo pierwsza odpowiedź każdej
   konfiguracji zawiera ładowanie modelu (zmierzone dla gemma3:4b: ładowanie łącznie 2,6 s → 42 ms,
   średni TTFT 376 ms → 93 ms).
