---
id: adr-0027-opening-balance-and-portfolio-start-date
status: Proposed
type: decision
scope: portfolios/portfolios, portfolios/operations, portfolios/import
last_reviewed: 2026-12-02
---

# Data startu Portfela i saldo otwarcia przy imporcie

Portfel może mieć opcjonalną `start_date`. Historia sprzed niej nie jest zapisywana: import zastępuje ją jednym saldem otwarcia (wpłata i zakup na każdą otwartą partię FIFO), a operacje ręczne sprzed daty są odrzucane.

Uzupełnia [ADR-0018](0018-architektura-importu.md) (import) i [ADR-0020](0020-plaski-model-operacji.md) (płaski model operacji); opiera się na [ADR-0005](0005-warstwa-domeny.md), [ADR-0007](0007-kontrakt-bledow-z-code.md), [ADR-0010](0010-decimal-i-precyzja-pieniedzy.md), [ADR-0016](0016-snapshoty-dzienne-i-przebudowa.md) i [ADR-0019](0019-migracje-danych-i-kolumny-dat.md).

## Kontekst

- Raport brokera często sięga lat wstecz, a użytkownik chce śledzić Portfel dopiero od wybranego dnia, z zachowaniem tego, co wtedy posiadał.
- Księga ([ADR-0020](0020-plaski-model-operacji.md)) zna tylko operacje, więc „stan na dzień” musi być zapisany jako operacje.
- Import jest idempotentny po `external_ref` ([ADR-0018](0018-architektura-importu.md)); drugi plik rozszerzający pierwszy nie może dopisać drugiego salda otwarcia.

## Decyzja

**1. `portfolios_portfolio.start_date` (`Date`, nullable).** `null` oznacza zachowanie dotychczasowe: brak salda otwarcia i brak odrzucania. Kolumna powstaje wyłącznie przez `alembic revision --autogenerate` ([ADR-0019](0019-migracje-danych-i-kolumny-dat.md)); istniejące Portfele zostają z `null`. Datę ustawia się w `POST` i `PATCH`/`PUT /portfolios`; zmiana na inną wartość przy Portfelu mającym operacje to 409 `PORTFOLIO_START_DATE_LOCKED` (ta sama wartość jest bez skutku). `null` w `PATCH` znaczy „bez zmian”, więc daty nie da się skasować. Sprawdzenie bierze blokadę wiersza Portfela, by zapis operacji nie wyprzedził go.

**2. Granica `B` to północ `start_date` w Europe/Warsaw.** `start_boundary(start_date)` w `domain/opening.py` zwraca tę chwilę w UTC (22:00Z latem, 23:00Z zimą dnia poprzedniego). Operacja z chwilą `< B` jest „sprzed startu”; chwila równa `B` jest zwykłą operacją. Porównuje się chwile, nie dni, także dla operacji ręcznych. Granica wynika z [ADR-0019](0019-migracje-danych-i-kolumny-dat.md) §2 (dzień w Europe/Warsaw); `operation_day` w kodzie jest nadal w UTC (odstępstwo kodu od ADR-0019, poza zakresem tej zmiany).

**3. Operacje ręczne i zapis.** `OperationService` odrzuca operację z chwilą `< B` błędem 400 `OPERATION_BEFORE_START_DATE` w `record` (przed utworzeniem waloru), w `update` (tylko nowa data) i, w głąb, w `record_many_core` (`ImportCommitRejectedError` z numerem wiersza). Usuwanie nie sprawdza daty.

**4. Saldo otwarcia przy imporcie.** `ImportPreparer.prepare` przyjmuje `start_date` Portfela. Wszystkie wiersze pliku z chwilą `< B` dostają status `skip`, `payload.skip_reason = "before_start_date"` i komunikat „Before the portfolio start date; was: …”. Wiersze `ok` spośród nich są odtwarzane w pamięci samodzielnie (`OperationService.replay_state`), a stan księgi zamieniany na `OpeningBalance` (czysta funkcja `opening_balance`): jedna wpłata (gotówka plus koszt buyów, do centów) i po jednym zakupie na otwartą partię FIFO (ilość pozostała, cena jednostkowa do 9 miejsc, kurs partii, opłata 0). Wiersze mają ujemne `row_number` (wpłata pierwsza, potem zakupy, do `-1`), `operation_date` = `B`, stabilne `external_ref` (`opening:<start_date>:cash`, `opening:<start_date>:<ticker>:<n>`) i trafiają do zwykłego commitu (`record_many_core`), więc dalej działają przebudowa i `dirty_from` ([ADR-0016](0016-snapshoty-dzienne-i-przebudowa.md)).

**5. Brak drugiego salda otwarcia.** Gdy Portfel ma już operacje `opening:`, żaden wiersz otwarcia nie jest `ok`: ref już zapisany to `duplicate`, niezapisany to `skip`. Gdy zapisane wartości lub zestaw refów różnią się od wyliczonych, komunikat pierwszego wiersza otwarcia mówi „Opening balance differs from the stored one”; nic nie jest nadpisywane. Scenariusz zmiany: cofnij paczki, ustaw datę, zaimportuj ponownie.

**6. Kontrakt.** `PortfolioResponse.start_date`; nowe kody `PORTFOLIO_START_DATE_LOCKED` (409) i `OPERATION_BEFORE_START_DATE` (400); wiersz importu może mieć `skip_reason`. Podsumowanie liczb w oknie importu liczy frontend z wierszy, bez nowego pola odpowiedzi.

## Rozpatrywane alternatywy

- **Granica w UTC zamiast Warszawy.** Prostsza i zgodna z `operation_day`, ale dzień operacji na polskim rynku to dzień warszawski ([ADR-0019](0019-migracje-danych-i-kolumny-dat.md) §2); odrzucona.
- **Ujednolicenie `operation_day` do Warszawy.** Usunęłoby rozjazd z serią, ale przesunęłoby dni serii istniejących Portfeli; poza zakresem.
- **Jedno zbiorcze saldo na walor (średni koszt).** Gubi FIFO ([business ADR-0002](../../business/adr/0002-koszt-nabycia-partie-fifo.md)) przy późniejszych sprzedażach; wybrano zakup na każdą partię.
- **Zmiana daty w Portfelu z operacjami.** Wymagałaby przeliczania salda i historii; wybrano blokadę i scenariusz „cofnij paczki, ustaw datę, zaimportuj”.

## Konsekwencje

- Portfel z datą startu ma w historii wiersze `opening:` obok operacji z pliku; cofnięcie paczki, która je zapisała, usuwa także je.
- Każda ścieżka zapisu operacji sprawdza datę, więc nowa ścieżka wymaga tego samego sprawdzenia.
- `start_date` przyjmuje daty od 1900-01-01; wcześniejsze odrzuca walidacja (422).

## Odstępstwa i ograniczenia

- **Dzień serii jest w UTC, granica w Warszawie.** `operation_day`, serie i snapshoty liczą dzień w UTC. Saldo otwarcia ma chwilę `B`, więc jego dzień UTC to `start_date − 1`; seria wykresów i pierwszy dzień snapshotów zaczynają się dzień wcześniej niż `start_date`. Ujednolicenie `operation_day` do Warszawy zmieniłoby serie istniejących Portfeli i jest osobną zmianą.
- **Wiersz nieczytelny dla parsera blokuje commit.** Wiersze z `ParseIssue` nie mają daty, więc nie podlegają klasyfikacji „przed startem” i zostają `unrecognized`.
- **Wiersz nierozpoznany sprzed startu nie wchodzi do salda.** Jest pomijany (`skip`), więc saldo może być niedoszacowane; raport zgodności to pokaże.
- **Zysk zrealizowany sprzed startu znika z Portfela.** `total_deposited` równa się saldu otwarcia plus późniejsze wpłaty, a opłaty sprzed startu nie trafiają do `total_fees`. `closed_profit` z pliku pozostaje informacyjny.
- **Dzień 0 serii.** Saldo otwarcia jest pierwszym przepływem zewnętrznym, więc indeks TWR zaczyna się od niego, a nie od wcześniejszej historii.
- **Błąd historii sprzed startu to 400, nie `ledger_error`.** Gdy księga odrzuca historię sprzed daty (np. plik zaczyna się od sprzedaży), podgląd i zatwierdzenie kończą się 400 z numerem wiersza, bo salda nie da się wyliczyć.
- **Zakres daty.** `start_date` może być w przyszłości albo przed pierwszym wierszem pliku (otwarcie jest wtedy puste); wcześniejsza niż 1900-01-01 jest odrzucana.
- **Saldo, które się zeruje.** Gdy plik ma wiersze sprzed startu, ale nic z nich nie zostaje do otwarcia, a Portfel ma już zapisane otwarcie, ostrzeżenie o różnicy się nie pojawia.
