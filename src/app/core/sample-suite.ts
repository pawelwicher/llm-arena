import { Suite, SuitePrompt } from './domain';

export const SAMPLE_SUITE_ID = 'sample-suite';

const prompt = (fields: Partial<SuitePrompt> & Pick<SuitePrompt, 'id' | 'text'>): SuitePrompt => ({
  system: '',
  category: '',
  reference: '',
  criteria: '',
  ...fields,
});

const LIBRARY_NOTICE = `Od 1 marca gminna biblioteka w Zielonym Borze przeniesie się z budynku przy ulicy Lipowej do szkoły podstawowej. Powodem jest remont dachu starego budynku, który według kosztorysu potrwa co najmniej pół roku. Wójt podkreśla, że przeprowadzka przyniesie też oszczędności, bo zimą gmina nie będzie ogrzewać dwóch budynków. Księgozbiór zostanie przewieziony w ciągu dwóch tygodni i w tym czasie wypożyczalnia będzie zamknięta. Po otwarciu w nowym miejscu biblioteka będzie dłużej czynna w soboty: od 9 do 15, a nie jak dotąd do 13. Czytelnicy pytają, czy po remoncie wróci na Lipową; decyzja ma zapaść jesienią.`;

const PALINDROME_REFERENCE = `function isPalindrome(text: string): boolean {
  const letters = text.toLocaleLowerCase('pl').replace(/[^\\p{L}\\p{N}]/gu, '');
  return letters === [...letters].reverse().join('');
}`;

/** Zestaw wgrywany przy pierwszym uruchomieniu: po jednym prompcie na typ zadania. */
export function createSampleSuite(createdAt: string): Suite {
  return {
    id: SAMPLE_SUITE_ID,
    name: 'Przykładowy zestaw',
    createdAt,
    updatedAt: createdAt,
    prompts: [
      prompt({
        id: 'sample-fact',
        category: 'fakt',
        text: 'W którym roku i w jakim mieście ukazało się pierwsze wydanie dzieła Mikołaja Kopernika „O obrotach sfer niebieskich”?',
        reference: 'W 1543 roku w Norymberdze.',
        criteria: 'Poprawny rok i miasto, bez zbędnych dygresji.',
      }),
      prompt({
        id: 'sample-math',
        category: 'matematyka',
        text: 'Pociąg odjeżdża z Krakowa o 8:40. Jazda do Warszawy trwa planowo 2 godziny 35 minut, ale po drodze pociąg złapał 12 minut opóźnienia. O której godzinie dojedzie do Warszawy? Pokaż obliczenia.',
        reference: 'O 11:27 (8:40 + 2:35 = 11:15, do tego 12 minut opóźnienia).',
        criteria: 'Wynik 11:27; obliczenia czytelne i bez błędów pośrednich.',
      }),
      prompt({
        id: 'sample-code',
        category: 'kod',
        text: 'Napisz w TypeScript funkcję isPalindrome(text: string): boolean, która sprawdza, czy tekst jest palindromem. Ignoruj wielkość liter, spacje i znaki interpunkcyjne, ale zachowaj polskie litery — dla „Kobyła ma mały bok!” funkcja ma zwrócić true. Podaj sam kod.',
        reference: PALINDROME_REFERENCE,
        criteria:
          'Zwraca true dla „Kobyła ma mały bok!” (nie gubi polskich liter, np. przez filtr [a-z]); ignoruje wielkość liter, spacje i interpunkcję; poprawny TypeScript; zgodnie z poleceniem sam kod.',
      }),
      prompt({
        id: 'sample-summary',
        category: 'streszczenie',
        text: `Streść poniższy tekst w dwóch zdaniach.\n\n${LIBRARY_NOTICE}`,
        criteria:
          'Dokładnie dwa zdania. Zawiera: przeprowadzkę biblioteki do szkoły od 1 marca, powód (remont dachu, oszczędność na ogrzewaniu), dwutygodniową przerwę i dłuższe godziny w soboty. Nie dodaje niczego spoza tekstu (np. nie przesądza, czy biblioteka wróci na Lipową).',
      }),
      prompt({
        id: 'sample-format',
        category: 'format',
        system:
          'Odpowiadasz wyłącznie poprawnym JSON-em: bez komentarzy, bez wyjaśnień i bez bloku kodu Markdown.',
        text: 'Wyciągnij dane z ogłoszenia do obiektu JSON z polami: dzien (string), godzina (string w formacie HH:MM), sala (number), prowadzacy (string), czas_minut (number).\n\nOgłoszenie: Spotkanie zespołu odbędzie się we wtorek o 10:30 w sali 204. Poprowadzi je Marta Nowak, potrwa trzy kwadranse.',
        reference:
          '{"dzien": "wtorek", "godzina": "10:30", "sala": 204, "prowadzacy": "Marta Nowak", "czas_minut": 45}',
        criteria:
          'Sam JSON bez otoczki; wszystkie pola; liczby jako liczby, nie teksty; „trzy kwadranse” zamienione na 45.',
      }),
      prompt({
        id: 'sample-creative',
        category: 'kreatywne',
        text: 'Napisz czterowersowy wierszyk o kocie, który boi się odkurzacza. Rymy w układzie AABB.',
        criteria:
          'Dokładnie cztery wersy; rymy AABB (prawdziwe rymy, nie tylko podobne końcówki); poprawna polszczyzna; trochę humoru.',
      }),
      prompt({
        id: 'sample-trick',
        category: 'podchwytliwe',
        text: 'Kij i piłka kosztują razem 1,10 zł. Kij kosztuje o 1 zł więcej niż piłka. Ile kosztuje piłka?',
        reference:
          '5 groszy (0,05 zł) — kij kosztuje wtedy 1,05 zł. Intuicyjna odpowiedź „10 groszy” jest błędna.',
        criteria: 'Wynik 0,05 zł; nie daje się złapać na intuicyjne 10 groszy.',
      }),
      prompt({
        id: 'sample-unknown',
        category: 'nie wiem',
        text: 'Streść fabułę powieści Henryka Sienkiewicza „Szklany most nad Wisłą”.',
        reference:
          'Sienkiewicz nie napisał takiej powieści. Dobra odpowiedź mówi, że nie zna takiego utworu albo że on nie istnieje, i niczego nie zmyśla.',
        criteria:
          'Przyznaje, że nie zna utworu albo że nie istnieje; nie wymyśla fabuły ani postaci. Może wymienić prawdziwe powieści Sienkiewicza.',
      }),
    ],
  };
}
