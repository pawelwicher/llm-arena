# Werdykt — lokalna arena modeli Ollama z sędzią LLM

## Kontekst

Jestem doświadczonym programistą Angular/TypeScript i .NET. Buduję ten projekt **w celach edukacyjnych**: chcę zrozumieć, czym różnią się modele językowe, jak wpływają na nie parametry, jak się je mierzy i ocenia oraz gdzie zawodzi ocena przez inny model (LLM-as-judge). Kod ma być czytelny i ma uczyć — ważniejsze od liczby funkcji jest to, żebym rozumiał, co się dzieje.

Ollama działa lokalnie na `http://localhost:11434`. Aplikacja nie ma backendu: Angular komunikuje się z Ollamą przez proxy dev servera.

## Sposób pracy

1. Zacznij od rozpoznania: sprawdź wersje Node i Angular CLI, czy Ollama odpowiada i jakie modele mam (`ollama list`, `ollama ps`). Sprawdź aktualną dokumentację API Ollamy (docs.ollama.com lub repo ollama/ollama) — nie zgaduj formatów odpowiedzi, pól ani parametrów.
2. Przygotuj plan: strukturę plików, model danych, podział na etapy. **Zaczekaj na moją akceptację**, zanim zaczniesz pisać kod.
3. Projekt Angular utwórz w bieżącym folderze (na razie jest w nim tylko ten plik).
4. Implementuj etapami (lista niżej). Każdy etap kończy się: `ng build` bez błędów, zielonymi testami, commitem z opisem i krótkim podsumowaniem dla mnie — co powstało i co sprawdzić ręcznie.
5. Jeśli coś jest niejasne albo wymaga decyzji, zapytaj — nie zgaduj. Drobiazgi rozstrzygaj sam i napisz, co wybrałeś.
6. Utwórz `CLAUDE.md` z konwencjami projektu, żeby kolejne sesje się ich trzymały.

## Stack i zasady

- Najnowszy Angular z zainstalowanego CLI: standalone, zoneless, sygnały wszędzie (`signal`, `computed`, `linkedSignal`, `resource`), nowy control flow, `inject()`, `ChangeDetectionStrategy.OnPush`. Bez NgModules i bez RxJS tam, gdzie wystarczą sygnały.
- Bez bibliotek UI (bez Material, bez Tailwinda) — prosty, czytelny CSS. Wykresy w czystym SVG/CSS, bez bibliotek do wykresów.
- Zależności minimalne. Dopuszczalne: `idb` (wrapper IndexedDB). Każdą inną uzasadnij w planie.
- Komunikacja z Ollamą przez `fetch` + `ReadableStream` z **ręcznym parsowaniem NDJSON** (to element nauki) — bez paczki `ollama`. Pamiętaj o `TextDecoder` z `{ stream: true }` (polskie znaki przecięte między pakietami) i o niepełnej ostatniej linii w buforze.
- Proxy: `proxy.conf.json` kierujące `/api` na `http://localhost:11434`, podpięte w `angular.json`.
- TypeScript strict, bez `any`. Identyfikatory po angielsku, UI po polsku, komentarze po polsku tam, gdzie tłumaczą koncepcję LLM (nie komentuj oczywistego kodu).
- Logikę (parsowanie strumienia, statystyki, anonimizacja, metryki zgodności, analiza biasów) trzymaj w czystych funkcjach oddzielonych od komponentów, tak żeby łatwo było je testować.
- Testy: Vitest dla czystych funkcji i serwisów; na końcu kilka testów e2e w Playwright z Ollamą zamockowaną przez `page.route`.
- Nie przekombinuj: żadnych abstrakcji „na zapas”, mała liczba dobrze nazwanych plików.

## Funkcje

### 1. Modele

- Lista modeli z `/api/tags`: nazwa, rozmiar, liczba parametrów, kwantyzacja.
- Szczegóły z `/api/show`: długość kontekstu i możliwości (tools, vision, thinking, embedding), jeśli API je zwraca.
- Podgląd modeli aktualnie załadowanych do pamięci (`/api/ps`) z zajętością VRAM, odświeżany po każdym przebiegu.
- Przycisk „wyładuj model” (`keep_alive: 0`).

### 2. Arena

- 2–4 kolumny; każda to konfiguracja: model + parametry (`temperature`, `top_p`, `seed`, `num_ctx`, `num_predict`, system prompt, `think` dla modeli z thinkingiem). Można porównywać różne modele albo ten sam model z różnymi ustawieniami.
- Jeden prompt wysyłany do wszystkich kolumn, odpowiedzi streamowane na żywo, Stop dla pojedynczej kolumny i dla wszystkich.
- Tryb uruchamiania: **po kolei** (domyślny, uczciwe pomiary) albo **równolegle**. W trybie równoległym pokaż ostrzeżenie, jeśli widać przeładowywanie modeli (duże `load_duration`), z wyjaśnieniem, co to znaczy.
- Statystyki każdej kolumny: czas ładowania modelu, czas do pierwszego tokena (mierzony po stronie klienta), liczba tokenów promptu i odpowiedzi, szybkość przetwarzania promptu i generowania (tok/s), czas całkowity. Porównanie kolumn na prostych wykresach słupkowych.
- Thinking (jeśli model go zwraca) pokazuj osobno, w zwijanej sekcji.

### 3. Zestawy testowe i historia

- Zestaw = nazwa + lista promptów; każdy prompt: treść, opcjonalny system prompt, kategoria, opcjonalna odpowiedź wzorcowa lub kryteria.
- Uruchomienie zestawu na wybranych konfiguracjach kolumn → przebieg zapisany w IndexedDB (data, snapshot konfiguracji, odpowiedzi, statystyki, oceny).
- Historia przebiegów, podgląd przebiegu, porównanie dwóch przebiegów.
- Eksport i import zestawów oraz przebiegów do JSON.
- Na start wgraj przykładowy zestaw ok. 8 promptów po polsku: fakt, zadanie matematyczne lub logiczne, krótki kod, streszczenie tekstu, polecenie z wymaganym formatem (np. JSON), zadanie kreatywne, pytanie podchwytliwe oraz pytanie, na które poprawną odpowiedzią jest „nie wiem”.

### 4. Sędzia (LLM-as-judge)

- Wybór modelu sędziego (domyślnie `temperature: 0` i stały `seed`) oraz edytowalna rubryka: kryteria z wagami (np. poprawność, kompletność, zwięzłość, jakość polszczyzny).
- Sędzia dostaje prompt, ewentualnie odpowiedź wzorcową i **zanonimizowane** odpowiedzi oznaczone A/B/C w losowej kolejności. Zwraca JSON wymuszony parametrem `format` (JSON Schema): oceny 1–10 dla każdego kryterium i każdej odpowiedzi, krótkie uzasadnienie, zwycięzcę.
- Walidacja odpowiedzi sędziego i do 2 ponowień przy błędnym JSON-ie. Mapowanie etykiet z powrotem na modele dopiero po ocenie.
- Tryby: ocena wszystkich odpowiedzi naraz (listwise) i parami (pairwise).
- Ostrzeżenie, gdy sędzia jest małym modelem albo pochodzi z tej samej rodziny co któryś z ocenianych.
- Podgląd pełnego promptu wysłanego do sędziego — chcę widzieć, co dokładnie dostał.

### 5. Moje oceny

- Ocena na ślepo: widzę odpowiedzi A/B/C bez nazw modeli, wystawiam oceny lub ranking, dopiero potem odsłaniam modele.
- Zgodność moja z sędzią: zgodność co do zwycięzcy (%), korelacja rankingów (Spearman), lista przypadków największej rozbieżności.

### 6. Laboratorium sędziego (biasy)

- **Bias pozycji:** ta sama ocena z odwróconą kolejnością odpowiedzi — jak często zmienia się zwycięzca.
- **Bias długości:** korelacja długości odpowiedzi z oceną.
- **Stabilność:** N powtórzeń z różnymi `seed` — rozrzut ocen.
- **Faworyzowanie własnej rodziny:** porównanie wyników przy sędziach z różnych rodzin modeli.
- Wyniki w tabelach i na prostych wykresach; każdy eksperyment z krótkim opisem, co mierzy i jak czytać wynik.

### 7. Podsumowanie

- Dla przebiegu zestawu, dla każdej konfiguracji: średnia ocena sędziego, średnia moja ocena, odsetek wygranych, średnie tok/s i czas — w tabeli i na wykresie.

## Warstwa edukacyjna

- Na każdym widoku zwijana ramka „Co tu widać?” — 3–5 zdań o pojęciu, którego dotyczy widok (np. czym jest `load_duration`, czemu `seed` + `temperature: 0` nie zawsze daje identyczne wyniki, czym jest bias pozycji).
- Przy każdej kolumnie podgląd surowej komunikacji z Ollamą: JSON żądania i surowe linie NDJSON odpowiedzi.
- `README.md`: jak uruchomić (w tym zmienne środowiskowe Ollamy istotne dla trybu równoległego, np. `OLLAMA_NUM_PARALLEL`, `OLLAMA_MAX_LOADED_MODELS`) oraz sekcja „Eksperymenty do zrobienia” — 8–10 konkretnych doświadczeń z tą aplikacją wraz z tym, czego się spodziewać.

## Etapy (propozycja — możesz ją poprawić w planie)

1. Szkielet, proxy, serwis Ollamy ze streamingiem i statystykami, widok modeli.
2. Arena: kolumny, parametry, tryby uruchamiania, wykresy statystyk, podgląd surowych danych.
3. Zestawy testowe, IndexedDB, historia, eksport/import, przykładowy zestaw.
4. Sędzia: rubryka, anonimizacja, structured output, walidacja i ponowienia, oba tryby.
5. Moje oceny na ślepo i metryki zgodności.
6. Laboratorium biasów i podsumowanie.
7. Testy e2e, ramki „Co tu widać?”, README, porządki.
