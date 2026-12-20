// Node 26 ma własny, eksperymentalny localStorage. Bez flagi --localstorage-file jest on undefined
// i przesłania implementację z jsdom. Przywracamy tę z jsdom, żeby kod używający localStorage dało się testować.
const jsdomWindow = (globalThis as { jsdom?: { window: Window } }).jsdom?.window;

if (jsdomWindow) {
  for (const target of new Set<object>([globalThis, window])) {
    Object.defineProperty(target, 'localStorage', {
      value: jsdomWindow.localStorage,
      configurable: true,
    });
  }
}
