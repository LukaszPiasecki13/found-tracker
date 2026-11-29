---
id: adr-0024-market-data-off-request
status: Proposed
type: decision
scope: backend/market-data
last_reviewed: 2026-11-29
---

# Żądanie HTTP nigdy nie czeka na dostawcę danych rynkowych: przebudowa snapshotów i backfill w tle, kursy walut z NBP, zbiorcze pobieranie i cache w adapterze

Otwarcie aplikacji było wolne, bo odczyt portfeli, wykresów i pozycji wołał Yahoo Finance synchronicznie i po kolei (osobne zapytanie na walor i na parę walut). Decyzja: żądanie czyta wyłącznie bazę; wszystko, co wymaga dostawcy, robi zadanie w tle.

## Kontekst

- `SnapshotService.twr()` ([ADR-0016](0016-snapshoty-dzienne-i-przebudowa.md)) przebudowywał `portfolios_daily` przy odczycie i przy tym wołał `MarketDataService.backfill_closes()` — jedno zapytanie Yahoo na walor każdego portfela, w trakcie `GET /portfolios`. Pierwsze otwarcie dnia i każda edycja operacji uruchamiały to na nowo.
- `VectorCalculator._stored_rates()` (DEC-13 w `vectors.py`) przy każdym żądaniu wykresu pytał Yahoo o historię kursów pary, bo dzienny refresh zapisuje tylko dzisiejszy kurs; wyniku nie zapisywał.
- `_stored_closes()` dociągał historię, gdy pierwszy zapisany close był późniejszy niż pierwszy dzień posiadania — pierwszy dzień w weekend lub święto wywoływał to przy każdym żądaniu.
- Adapter używał `Ticker.info` (najcięższy endpoint) dla cen i nie miał żadnego cache'u ani zbiorczych pobrań. Pomiar: 8 historii sekwencyjnie 1,6 s, jedno `yf.download` 0,46 s.
- Darmowe, oficjalne źródło kursów do PLN istnieje: NBP, tabela A (`api.nbp.pl`, bez klucza, ≤ 93 dni na zapytanie). Stooq wymaga teraz klucza z CAPTCHA, więc odpada.

## Decyzja

**1. Odczyt nie woła dostawcy.** `SnapshotService.twr()` składa brakujące dni w pamięci z zapisanych cen i niczego nie zapisuje. Gdy historia ceny posiadanego waloru wycenianego przez dostawcę (źródło `yahoo`) nie sięga dni do zbudowania (`find_close` brak lub starszy niż `_LOOKBACK`), zwraca `TWR_PENDING`: API oddaje `total_return_pct = null` i `return_pending = true`. Walor wyceniany ręcznie lub z danych obligacji nie ma historii u dostawcy, więc nie jest „pending”. Gdy tło nie potrafi uzupełnić luki (`PortfolioDomainError`), portfel trafia do pamięci procesu na resztę dnia (`_UNFILLABLE`) i zwrot jest `null`, nie „pending” — czekanie nie ma sensu. Walor bez żadnej ceny nadal wyceniany po cenie ostatniej transakcji (`last_trade`, [ADR-0022](0022-tickery-i-wycena-bez-notowan.md)) i nie jest „pending”.

**2. Zapis w tle.** `SnapshotService.refresh()` / `refresh_stale()` robią to, co robił odczyt (backfill cen, przebudowa od `dirty_from`, blokada wiersza portfela). Uruchamiają je wyłącznie `portfolios/entrypoints.py` ([ADR-0017](0017-zadania-w-tle-i-cli.md) pkt 4):
- pierwsze żądanie dnia: `daily_refresh` = odświeżenie rynku (`assets.daily_refresh`), potem przebudowa wszystkich portfeli;
- zapisy operacji i importu (`schedule_snapshot_refresh`) oraz odczyt zwracający `return_pending`: przebudowa portfeli właściciela;
- jeden przebieg na właściciela w procesie; żądanie przychodzące w trakcie przebiegu nie jest gubione — przebieg robi jeszcze jedno okrążenie (`_again`).
`start_daily_refresh` przeniesiono z `assets` do `portfolios/dependencies.py` (woła entrypoint `portfolios`, który woła `assets`; kierunek zależności bez zmian, [ADR-0006](0006-cross-module-wylacznie-przez-serwisy.md)).

**3. Historia kursów w bazie** (zastępuje „brak backfillu FX” z DEC-13). Gdy zapisana historia pary nie sięga początku zakresu, `MarketDataService.backfill_fx_history()` zapisuje kursy zakresu (`FxRateService.record_rates`, jeden `INSERT … ON CONFLICT`) i wykres czyta je z bazy; następne żądanie nie pyta dostawcy. Zapis idzie w osobnej transakcji, jak `backfill_closes` ([ADR-0015](0015-historia-cen-i-kursow.md)).

**4. Pierwszy dzień na weekend/święto.** Historia „sięga” początku zakresu wg `reaches()` (`series.py`): zapisane wpisy niesyntetyczne (nie dzisiejsza cena/kurs z dziennego odświeżenia) muszą zaczynać się nie później niż pierwszy dzień albo najwyżej `REACH_DAYS` później z wcześniejszym wpisem do przeniesienia. Odczyt sięga `LOOKBACK_DAYS` przed początek zakresu, a dociąganie startuje od tej daty, więc po pierwszym pobraniu zapisany jest też ostatni close sprzed weekendu i kolejne żądania nie pytają dostawcy ponownie.

**5. Źródła kursów w kolejności** (`MarketDataService(fx_sources=…)`, składane w `assets/wiring.py`): `nbp`, potem `yahoo`. Para trafia do pierwszego źródła, które ją notuje; awaria źródła przekazuje parę dalej; `MarketDataUnavailableError` tylko gdy żadne źródło nie odpowiedziało. NBP podaje kurs „bieżący” wyłącznie z tabeli z dzisiejszą datą (przed publikacją, w weekend i święto odpowiada następne źródło), historię zawsze pod prawdziwą datą tabeli. Kurs NBP to średni z dnia roboczego (nie notowanie ciągłe); zapisywany ze `source="nbp"`, a przy równych dniach źródła rozstrzyga nazwa ([ADR-0015](0015-historia-cen-i-kursow.md): `manual` wygrywa zawsze). Port `FxRateProvider` wydzielono z `MarketDataProvider`.

**6. Adapter Yahoo.** `fetch_prices` / `fetch_fx_rates` — jedno `yf.download` na wiele tickerów (ostatni close, bez `Ticker.info`); `fetch_close_histories` — historie równolegle (do 6 wątków; pierwsza awaria przerywa zapis, żeby nie zapisać historii z cicho brakującym walorem); `TtlCache` w procesie: notowania i ceny 5 min, historie 6 h; błędy nie są cache'owane, brak ceny też nie, o ile Yahoo nie odpowiedział za ten ticker (pusta lub częściowa odpowiedź to zwykle limit zapytań). `fetch_quote` (opis instrumentu) zostaje dla wyszukiwania i dodawania waloru.

**7. Frontend.** Odpowiedzi `pockets`, `positions`, wykresów i podziału walutowego trafiają do `localStorage` (`lib/queryPersistence.ts`, bez nowej zależności; `dehydrate`/`hydrate` z TanStack Query) na ≤ 24 h; start pokazuje je od razu i odświeża w tle. Zapis jest kasowany razem z tokenami (`tokenStorage.clear()`, każda ścieżka końca sesji) i nie zawiera tokenów. `return_pending` odpytywane co 3 s, maks. 10 razy.

## Rozpatrywane alternatywy

- Płatne API (Twelve Data, Alpha Vantage, Polygon) — poza zakresem, limity i koszt.
- Stooq — klucz z CAPTCHA i dzienny limit.
- Przebudowa w bazie cronem/`pg_cron` — projekt usypia się ([ADR-0017](0017-zadania-w-tle-i-cli.md)), pierwsze żądanie dnia i tak musi nadrobić.
- `react-query-persist-client` — nowa zależność dla ~80 linii.
- Cache w Redis — jedna instancja, brak brokera ([ADR-0017](0017-zadania-w-tle-i-cli.md)).

## Konsekwencje

- (+) `GET /portfolios`, `/positions`, wykresy czytają bazę; Yahoo i NBP nie leżą na ścieżce odpowiedzi.
- (+) Wykres walutowy dociąga historię raz; ceny w jednym wywołaniu zamiast N.
- (−) Pierwszy odczyt portfela z nową/niepełną historią pokazuje TWR jako „w obliczaniu”, dopóki zadanie w tle nie skończy (zwykle sekundy).
- (−) Kurs NBP jest średnim dnia roboczego; w weekend i przed południem bieżący kurs pochodzi z Yahoo.
- (−) Cache w pamięci procesu: restart go czyści, a kilka procesów nie dzieli.
- Wymaga akceptacji człowieka (status `Proposed`); do tego czasu nie przepisuj istniejącego kodu „przy okazji”.
