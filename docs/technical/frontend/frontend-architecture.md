---
id: fe-architecture
status: draft
last_reviewed: 2026-12-02
type: fact
scope: frontend/architecture
applies_to:
  - frontend/src/**
---

# Architektura frontendu (stan faktyczny)

Krótki opis stanu, żeby mapa wiedzy nie miała dziury. Frontend **nie jest** przedmiotem migracji backendu i konsumuje REST API bez zmian ([CLAUDE.md](../../../CLAUDE.md)). Docelowa mapa ekranów i tras, konwencje UI (formatowanie, stany, błędy, wykresy, formularze) i decyzje infrastrukturalne frontendu opisuje [IA i konwencje UI](../../research/00_analiza_koncowa.md).

## Stos

React + Vite + TypeScript, MUI (motyw w `lib/theme.ts`), TanStack Query (dane z API) i TanStack Table, Recharts (wykresy). Build: `npm run build` (`tsc -b && vite build`), lint: `npm run lint`, testy: `npm test` (Vitest + Testing Library + jsdom), pokrycie: `npm run test:coverage`, format: `npm run format` (Prettier).

**Testy** leżą obok kodu (`X.test.ts(x)`). `src/test/` ma setup, `renderWithProviders`, fabryki obiektów API (`factories.ts`, zamiast rzutowań `as`), błędy axios (`axios.ts`) i `enter` (wpisanie w pole jednym krokiem). Mocki są czyszczone przed każdym testem (`mockReset`, `restoreMocks` w `vite.config.ts`), więc test sam ustawia zwracane wartości.

## Struktura `frontend/src/`

| Katalog | Zawartość |
|---|---|
| `pages/` | Strony, ładowane leniwie (`React.lazy` w `AppRoutes.tsx`, które trzyma wszystkie trasy), poza `Login/RegisterPage`; wykresy konta, jednego portfela i porównania to jedna strona `ChartsPage` (`/charts`) z dwiema zakładkami; widok zbiorczy to `AggregatePortfolioPage` (`/portfolio`) i `AggregateHistoryPage` (`/portfolio/history`), tylko do odczytu |
| `components/` | Komponenty współdzielone, `charts/` (karty wykresów, widoki `AccountChartsView`, `PocketChartsView`, `ComparisonChartsView`, panele zakładek `PortfolioChartsTab` i `ComparisonTab`, selektory widoku, portfeli i benchmarków), `dialogs/`, `layout/`, `auth/`, tabele |
| `services/` | Klienci API: `authService`, `pocketService`, `operationService`, `positionService`, `analyticsService`, `bondService`, `importService`, `fxRateService` |
| `hooks/` | Hooki danych i pomocnicze: `usePockets`, `useOperations`, `usePositions`, `usePocketVectors`, `usePortfolioChartSeries`, `useChartRange`, `useNotify`, `usePocketNameParam`, `useAccountPositions`, `useAccountCurrency` (waluta konta i jej zapis), `usePortfolioView` (bieżący widok: URL, potem ostatni wybór) |
| `contexts/` | `AuthContext` (sesja) |
| `lib/` | Logika bez Reacta, z testami: `api.ts` (klient HTTP, odświeżanie tokenu), `errors.ts` (słownik kodów błędów), `queryClient.ts` (retry i unieważnianie), `tokenStorage.ts`, `routes.ts`, `trade.ts`, `dashboard.ts`, `operationForm.ts`, `registration.ts`, `chartRange.ts` (domyślny start zakresu wykresów), `chartSelection.ts` (limity wyboru, benchmarki) |
| `utils/` | `formatMoney.ts` (wszystkie formatery `pl-PL`), `portfolioSeries.ts`, `chartData.ts` (wektory API → wiersze wykresów) |
| `types/api.ts` | Typy odpowiedzi API |

## Reguły, które trzeba zachować

- **Nazwa portfela w URL.** Trasa to `/pockets/:slug`, gdzie slug to nazwa portfela. Link buduj przez `pocketPath(name, section?)` (koduje), nazwę czytaj przez `usePocketNameParam()`. React Router sam dekoduje parametry — drugi `decodeURIComponent` wywala aplikację na nazwie z `%`.
- **Unieważnianie po zapisie.** Każda zmiana operacji, importu lub portfela woła `invalidatePortfolioData` (`lib/queryClient.ts`): księga jest przebudowywana na serwerze, więc nieaktualne są też wektory wykresów. Nowy klucz zapytania zależny od księgi dopisz do `PORTFOLIO_DATA_KEYS`.
- **Błędy.** Jedno miejsce: `getErrorMessage` (`lib/errors.ts`) — słownik po `code` z backendu (ADR-0007), potem komunikat wg statusu, potem `detail`. Nowy `code` z backendu dopisz do `ERROR_MESSAGES`. 4xx nie jest ponawiane (`shouldRetry`).
- **Sesja.** Tokeny tylko przez `tokenStorage`. Gdy odświeżenie się nie uda, `lib/api.ts` wysyła zdarzenie `SESSION_EXPIRED_EVENT`; `AuthContext` czyści stan i cache, a `ProtectedRoute` przenosi na `/login` z zapamiętanym adresem.
- **Podsumowanie kupna i sprzedaży** liczy `lib/trade.ts` tak jak księga backendu (`ledger.py`): `(ilość · cena ± prowizja) · kurs`, prowizja w walucie waloru. Do API idzie `amount` w walucie waloru.
- **Tabele TanStack.** Kolumny muszą mieć stałą tożsamość (`useMemo` po rzeczy, które się nie zmieniają), a dane zależne od stanu przekazuj przez `table.options.meta`. Inaczej `flexRender` remontuje komórki przy każdej zmianie, a wartość akcesora jest cache'owana w wierszu.
- **Wybór widoku portfeli.** Przełącznik `PortfolioSwitcher` w górnym pasku (slot `actions` w `MainLayout`) wybiera „Wszystkie portfele” (`/portfolio`, `aggregatePath()`) albo Portfel (`/pockets/:slug`); sidebar nie ma listy portfeli, tylko Dashboard, Wykresy i dwie pozycje zależne od widoku („Przegląd i walory”, „Historia operacji”). Widok wynika z URL (`viewFromPathname` przez `matchRoutes`, nazwa dekodowana raz); poza trasami portfela pokazywany jest ostatni wybór z `localStorage` (klucz z `user.id`), a zapisany Portfel, którego już nie ma, daje „Wszystkie portfele”.
- **Waluta konta.** `user.base_currency_id` (Ustawienia › Moje konto, `PATCH /auth/me`; brak = PLN). `useAccountCurrency` daje jej kod, `useUpdateAccountCurrency` zapisuje i unieważnia dane portfela. Waluta obowiązuje w widoku zbiorczym, na wykresach konta i na Dashboardzie (`computeDashboardTotals` dostaje ją jako argument).
- **Klucz `account-positions`** jest w `PORTFOLIO_DATA_KEYS`, ale nie w zbiorze zapisywanym w `localStorage`; błąd `RATE_MISSING` całego widoku pokazuje komunikat zamiast kart i tabeli ([ADR-0026](../adr/0026-agregacja-pozycji-konta-i-waluta-konta.md)).
- **Ikony** importuj per ikona (`@mui/icons-material/Delete`), nie z głównego pakietu (ładuje ~10 tys. plików).
- **Strona wykresów `/charts`.** Dwie zakładki. „Wykresy”: lista „Widok” z dokładnie jedną pozycją (całe konto albo jeden portfel; benchmarki tylko dla portfela). „Porównanie”: 1–4 portfele (checkboxy) i do 3 benchmarków; bez wybranego portfela jest komunikat zamiast wykresów. Każda zakładka ma własny wybór i własny zakres dat (`useChartRange`); odwiedzona zakładka zostaje zamontowana, więc przełączanie niczego nie zeruje. Stan jest lokalny, bez parametrów w URL; domyślny start zakresu liczy `lib/chartRange.ts` i przelicza się po zmianie wyboru, dopóki użytkownik nie ustawi startu ręcznie. Operacje są dostępne tylko per portfel (`/pockets/:slug/history`).
- **Klucze danych wykresów** to identyfikatory (`pocket-<id>`), nie nazwy użytkownika; nazwa jest tylko etykietą w legendzie (`labels` w `LineChartCard`).

## Fakty istotne dla backendu

- Tokeny JWT (`access`, `refresh`) są trzymane w `localStorage` (`lib/tokenStorage.ts`) — [ADR-0012](../adr/0012-jwt-odstepstwa-od-checklisty.md).
- Frontend nazywa portfel `Pocket` (`pocketService`, `PocketsList`); backend `Portfolio` — [`CONTEXT.md`](../../business/CONTEXT.md#sprzeczności-i-niejasności).
- Kontrakt błędów (`detail` + `code`, [ADR-0007](../adr/0007-kontrakt-bledow-z-code.md)) jest docelowy; dziś część endpointów zwraca same `detail`.
- `Currency.exchange_rate` to wartość jednostki waluty w USD (walucie systemowej); przeliczenie kwoty z waluty A na B to `kwota · kurs(A) / kurs(B)` (`lib/dashboard.ts`).
- Zmiana kontraktu API wymaga równoległej zmiany w `services/` i `types/api.ts`.

## Znane luki

- Formularze kupna i sprzedaży to nadal kontrolowane pola `useState`; docelowy `OperationFormDialog` z React Hook Form opisuje [analiza końcowa](../../research/00_analiza_koncowa.md) (nie zainstalowano biblioteki, bo nic jej dziś nie używa).
- Brak mapowania `snake_case` → `camelCase` na granicy API (`types/api.ts` odzwierciedla JSON).
- `tsconfig.app.json` nie ma jeszcze `noUncheckedIndexedAccess`, `noImplicitOverride` i `exactOptionalPropertyTypes`, które wymaga reguła `typescript-coding-standards`.
- Brak testów `BuyAssetDialog`, `ImportDialog` i `PositionsTable`.
