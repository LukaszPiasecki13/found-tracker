---
id: be-portfolios-module
status: current
last_reviewed: 2026-12-02
type: mixed
scope: backend/portfolios
applies_to:
  - backend/app/modules/portfolios/**
---

# Moduł `portfolios`

Serce aplikacji: portfele, pozycje, operacje (kupno, sprzedaż, wpłata, wypłata, dywidenda, odsetki, opłata) oraz metryki i wektory portfela do wykresów. Słownik: [`CONTEXT.md`](../../business/CONTEXT.md). Logika biznesowa pochodzi z dawnej aplikacji Django, usuniętej w R-13 (ADR-0009, usunięty); jej zachowanie chronią testy parytetu. Jedyny moduł z warstwą `domain/` ([ADR-0005](../adr/0005-warstwa-domeny.md)).

## 1. Model danych

| Tabela | Encja | Kluczowe pola |
|---|---|---|
| `portfolios_portfolio` | `Portfolio` | `owner_id`, `name` (unikalna per właściciel), `base_currency_id`, `cash_balance` `(18,3)`, `total_deposited` `(18,3)`, `dirty_from?` (data, od której wiersze `portfolios_daily` są nieaktualne), `start_date?` (data; od niej Portfel śledzi historię, wcześniejsze zastępuje saldo otwarcia z importu, [ADR-0027](../adr/0027-saldo-otwarcia-i-data-startu-portfela.md)), `series_version` (`SmallInteger`, wersja zapisanych serii wykresów; 0 = do przeliczenia, [ADR-0025](../adr/0025-serie-wykresow-w-snapshotach-dziennych.md)), `is_active` |
| `portfolios_daily` | `PortfolioDaily` | pochodna Operacji i cen ([ADR-0016](../adr/0016-snapshoty-dzienne-i-przebudowa.md)): PK `(portfolio_id, day)`, `value`, `cash`, `inflow`, `outflow` `(18,3)`, `r_day`, `twr_index` `(24,12)`; serie wykresów (nullable, `(24,12)`, w walucie Portfela, narastająco): `holdings_value` (wartość walorów bez gotówki), `net_deposits`, `transaction_cost`, `dividend_income` — [§6.1](#61-zwrot-portfela-twr-i-snapshoty-dzienne) |
| `portfolios_market_cursor` | `MarketCursor` | jeden wiersz (`id = 1`): `last_change_id` — dokąd Portfele przeczytały dziennik korekt `assets_price_change` ([`04_assets_module.md`](./04_assets_module.md)) |
| `portfolios_position` | `Position` | `portfolio_id`, `asset_id` (unikalna para), `quantity` `(18,9)`, `average_buy_price` `(18,9)` i `average_fx_rate` `(18,9)` (średnie ruchome, tylko informacyjnie), `cost_basis` i `cost_basis_in_portfolio` `(24,9)` (koszt pozostały w partiach: w walucie waloru i portfela; `NULL` w wierszu sprzed partii), `total_fees` `(18,2)`, `total_dividends` `(18,2)`, `opened_at` |
| `portfolios_lot` | `Lot` | pochodna ([ADR biz. 0002](../../business/adr/0002-koszt-nabycia-partie-fifo.md)): partia = zakup; `open_operation_id` (unikalny, `ON DELETE CASCADE`), `quantity_open`, `quantity_remaining`, `unit_cost` (cena + prowizja zakupu na sztukę, w walucie waloru), `fx_rate` (kurs brokera z dnia zakupu) |
| `portfolios_lot_consumption` | `LotConsumption` | pochodna: wycinek partii zużyty przez sprzedaż (`lot_id`, `close_operation_id`, `quantity`, koszt i wpływ w walucie waloru i portfela) — z niego zysk zrealizowany |
| `portfolios_operation` | `Operation` | `portfolio_id`, `asset_id?`, `operation_type` (wartość `OperationType`), `quantity`, `price`, `amount?` `(18,2)`, `fee` `(18,2)`, `fx_rate`, `notes?`, `operation_date`, `external_ref?` (id w źródle importu; częściowo unikalny z `portfolio_id`), `import_batch_id?`, `edited_at?` (ustawiane przy ręcznej zmianie pola) |
| `portfolios_import_batch` | `ImportBatch` | paczka importu: `owner_id`, `portfolio_id`, `parser_id`, `filename`, `sha256` (unikalny per właściciel), `file`, `status`, `payload` — [`07_import.md`](./07_import.md) |
| `portfolios_import_row` | `ImportRow` | wiersz paczki: `row_number`, `row_status`, `payload`, `dedup_key`, `asset_id?`, `operation_id?` |

Modele w stylu `Mapped[...]`/`mapped_column`; kwoty i ilości to `Numeric` ↔ `Decimal` ([ADR-0010](../adr/0010-decimal-i-precyzja-pieniedzy.md)). **Pozycja i saldo są pochodnymi Operacji** — edycja lub usunięcie operacji odtwarza je z historii. Kolumny `Numeric` zaokrąglają przy zapisie: to jedyna granica zaokrąglenia stanu (domena liczy bez zaokrągleń).

## 2. Endpointy

Wszystkie wymagają zalogowanego użytkownika (`get_current_user`) i działają wyłącznie na jego danych; cudzy portfel lub operacja → 404, nigdy 403 (nie ujawniamy istnienia). Parametry ścieżki mają konwerter `:int`, więc `/portfolios/positions`, `/portfolios/operations` i `/portfolios/portfolio-vectors` nigdy nie trafiają do `/{id}`; to samo dotyczy `/portfolios/account-positions`.

| Metoda i ścieżka | Odpowiedź |
|---|---|
| `GET /portfolios/?name=` | `PortfolioSummaryResponse[]` — portfel z polami wyliczonymi (`positions_value`, `total_value`, `total_profit_loss`, `total_return_pct` (TWR), `return_method`, `total_fees`) |
| `POST /portfolios/` | 201, `PortfolioResponse` (encja, bez pól wyliczonych) |
| `GET /portfolios/{id}` | `PortfolioDetailResponse` — podsumowanie + `positions` (wycenione, z `portfolio_weight_pct`) + `updated_at` |
| `PUT`/`PATCH /portfolios/{id}` | `PortfolioResponse`; jawny `null` = „bez zmian”. `start_date` (też w `POST`) można ustawić lub zmienić tylko w pustym Portfelu (409 `PORTFOLIO_START_DATE_LOCKED`); operacja z chwilą przed północą `start_date` w Europe/Warsaw to 400 `OPERATION_BEFORE_START_DATE` ([ADR-0027](../adr/0027-saldo-otwarcia-i-data-startu-portfela.md)) |
| `DELETE /portfolios/{id}` | 204; usuwa też pozycje i operacje |
| `GET /portfolios/fx-rate?from_currency=&to_currency=` | `FxRateResponse` — kurs krzyżowy (`rate`, `via`: `identity/direct/inverse/cross`) składany z kursów `assets`; `CURRENCY_NOT_FOUND`, `RATE_MISSING` (oba 404); podpowiedź kursu w dialogach kupna/sprzedaży |
| `GET /portfolios/positions?portfolio_name=` | `PositionResponse[]` — wycena po zapisanych cenach, bez efektów ubocznych |
| `POST /portfolios/positions/refresh?portfolio_name=` | `PositionResponse[]` — najpierw odświeża kursy walut i ceny walorów pozycji (best-effort, [`04_assets_module.md` §3](./04_assets_module.md#3-reguły-biznesowe)), potem wycenia |
| `GET /portfolios/operations?portfolio_name=` | `OperationResponse[]`, od najnowszej (`operation_date`, `created_at`) |
| `POST /portfolios/operations` | 201, `OperationResponse` |
| `PUT`/`PATCH /portfolios/operations/{id}` | `OperationResponse`; zmienia `quantity`, `price`, `amount`, `fee`, `fx_rate`, `notes`, `operation_date` (typ i walor są stałe; jawny `null` = „bez zmian”, poza `notes`) |
| `DELETE /portfolios/operations/{id}` | 204 |
| `GET /portfolios/portfolio-vectors?portfolioName=&startDate=&endDate=&interval=&vectors=` | `PortfolioVectorsResponse` (§6); nazwa, która nie jest portfelem użytkownika (też cudzym) → 404 `PORTFOLIO_NOT_FOUND`; istniejący portfel bez operacji → `{}`; bez nazwy — wszystkie portfele, jak dotąd |
| `GET /portfolios/account-vectors?startDate=&endDate=&interval=&vectors=` | `PortfolioVectorsResponse` — portfele zsumowane w walucie konta (§6) |
| `GET /portfolios/account-positions` | `AccountPositionsResponse` — wszystkie portfele użytkownika w walucie konta: sumy (gotówka, wartość pozycji i całkowita, wpłaty, zysk, zrealizowany zysk) i pozycje scalone po walorze z podziałem na portfele (`holdings`); kurs bieżący, bez blokad; samo żądanie nie woła dostawcy (pierwsze żądanie dnia startuje odświeżenie w tle, jak pozostałe odczyty); portfel lub pozycja bez kursu → 404 `RATE_MISSING` dla całego widoku ([ADR-0026](../adr/0026-agregacja-pozycji-konta-i-waluta-konta.md)) |

Kwoty w JSON są liczbami (`core.schemas.DecimalNumber`). Schematy żądań mają `extra="forbid"` i sprawdzają tylko kształt (typy, długości, pojemność kolumn `Numeric`); znaki i relacje pól sprawdza domena — w jednym miejscu.

## 3. Reguły biznesowe

Wszystkie reguły liczbowe są w `PortfolioLedger` (§4); router i schematy ich nie powtarzają.

- **Kupno:** walor, `quantity > 0`, `price > 0`, `fee ≥ 0`, `fx_rate > 0`; koszt `(ilość × cena + opłata) × fx_rate` musi się mieścić w saldzie; zakup może zejść do 0,50 poniżej zera ([ADR-0021](../adr/0021-tolerancja-ujemnego-salda-przy-zakupie.md)). Średnia cena (w walucie waloru, z opłatą) `(q₀·śr₀ + q·cena + opłata) / (q₀ + q)`; średni kurs ważony ilością `(q₀·fx₀ + q·fx) / (q₀ + q)`; `total_fees += opłata`.
- **Sprzedaż:** walor, te same znaki co kupno; pozycja musi istnieć i mieć dość ilości; wpływ `(ilość × cena − opłata) × fx_rate`; sprzedaż zużywa najstarsze partie (**FIFO** w obrębie portfela i waloru, bez wskazywania partii; opłata sprzedaży rozkładana na wycinki proporcjonalnie do ilości), każdy wycinek to `LotConsumption` z zyskiem zrealizowanym; `average_buy_price` zostaje średnią ruchomą tylko do wyświetlenia; `total_fees += opłata`; pozycja o ilości 0 jest usuwana (partie zużyte w całości zostają w tabeli, żeby zużycia miały do czego się odnosić). **Split** skaluje partie (ilość × `ratio`, koszt jednostkowy ÷ `ratio`), koszt łączny bez zmian. Koszt pozycji w wycenie to suma kosztu pozostałego w partiach (`Position.cost_basis*`); niezrealizowany wynik = wartość rynkowa − ten koszt; `realized_pnl` w odpowiedzi portfela to suma zysku z wycinków (waluta portfela). Partie powstają wyłącznie z przebudowy całej historii (`OperationService._rebuild`), więc edycja i usunięcie operacji wstecz przeliczają je same. Po migracji dodającej partie uruchom jednorazowo `python -m app.modules.portfolios.entrypoints` (przebudowa wszystkich portfeli; do tego czasu wiersze z `NULL` są wyceniane po średniej).
- **Wpłata / wypłata:** bez waloru, `amount > 0`, `fee ≥ 0`. Wpłata: saldo `+= amount − fee`, `total_deposited += amount`. Wypłata: `amount + fee` musi się mieścić w saldzie; saldo `-= amount + fee`, `total_deposited -= amount`.
- **Odsetki / opłata** (`interest`, `fee`): bez waloru, `amount > 0`, `fee ≥ 0`; **nie ruszają `total_deposited`**. Odsetki: saldo `+= amount − fee`. Opłata (np. podatek od odsetek): `amount + fee` musi się mieścić w saldzie; saldo `-= amount + fee`. W metrykach odsetki są ujemnym kosztem, opłata kosztem — `free_cash` zgadza się z saldem księgi. Pochodzą z importu ([`07_import.md`](./07_import.md)); frontend jeszcze ich nie zna.
- **Dywidenda:** walor z otwartą pozycją, `amount > 0`, `fee ≥ 0`, `fx_rate > 0`; `total_dividends += amount`, saldo `+= (amount − fee) × fx_rate`.
- **Split:** walor z otwartą pozycją, `ratio > 0` (kolumna `portfolios_operation.ratio`, [ADR-0020](../adr/0020-plaski-model-operacji.md)); ilość `×= ratio`, średnia cena `÷= ratio`, więc koszt łączny, opłaty i dywidendy zostają, a gotówka się nie zmienia. Wykresy w czasie (`MetricsService`) liczą ilość w jednostkach danego dnia (split mnoży ją od swojego dnia), a ceny z dostawcy też są w jednostkach dnia ([`04_assets_module.md` §3](./04_assets_module.md#3-reguły-biznesowe)).
- **`amount` przy kupnie i sprzedaży** jest informacyjny (frontend wysyła `ilość × cena ± opłata`) — zapisywany, nieczytany przez księgę.
- **Rejestracja operacji** (`POST`): księga stosuje operację do **bieżącego** stanu (salda i pozycji z bazy), niezależnie od `operation_date`.
- **Edycja / usunięcie operacji:** przebudowa salda i pozycji z całej historii w kolejności `(operation_date, created_at, id)`. Wiersze pozycji walorów, które nadal są w portfelu, są aktualizowane w miejscu (zachowują `id` i `opened_at`); zamknięte — usuwane; nowe — tworzone. Historia, która łamie regułę (np. usunięcie wpłaty, z której opłacono kupno) → 400 z `code`, nic się nie zmienia.
- **Walor operacji:** `asset_id` (musi istnieć), albo `ticker` — istniejący walor (ticker normalizowany jak w `assets`), a gdy go nie ma i podano `asset_class`, nowy walor w tej klasie i w walucie bazowej portfela (rdzeń bez commitu `AssetService.get_or_create_by_ticker`, [ADR-0008](../adr/0008-rdzenie-bez-commitu-w-operacjach-wielomodulowych.md)). Odrzucona operacja nie zostawia nowego waloru ani klasy.
- **Atomowość:** każdy zapis to jedna `transaction()` serwisu ([ADR-0001](../adr/0001-jedna-sesja-na-request.md)).

### Kody błędów

| Status | `code` | Kiedy |
|---|---|---|
| 404 | `PORTFOLIO_NOT_FOUND` | portfel nie istnieje lub nie należy do użytkownika (także `portfolio_id` w treści operacji i `portfolio_name` pozycji) |
| 404 | `OPERATION_NOT_FOUND` | operacja nie istnieje lub nie należy do użytkownika |
| 409 | `PORTFOLIO_ALREADY_EXISTS` | nazwa zajęta u tego właściciela (tworzenie i zmiana nazwy) |
| 409 | `PORTFOLIO_START_DATE_LOCKED` | zmiana `start_date` w portfelu, który ma operacje |
| 409 | `ASSET_ARCHIVED` | nowa operacja na zarchiwizowanym walorze (po `asset_id` albo `ticker`); odwołaj archiwizację w `assets`, by go użyć |
| 409 | `CONCURRENT_CHANGE` | wyścig na unikalnym kluczu przy rejestracji operacji (ten sam nowy ticker/klasa/waluta jednocześnie); ponowienie żądania się powiedzie |
| 400 | `CURRENCY_NOT_FOUND` | nieznana `base_currency_id` |
| 400 | `OPERATION_BEFORE_START_DATE` | operacja (nowa lub nowa data) sprzed północy `start_date` w Europe/Warsaw; w imporcie wiersz kończy się `IMPORT_COMMIT_REJECTED` |
| 400 | `ASSET_NOT_FOUND` | nieznany `asset_id`; nieznany `ticker` bez `asset_class` |
| 400 | `INVALID_OPERATION` | znak/relacja pola (komunikat nazywa pole), nieznany typ w zapisanej historii |
| 400 | `OPERATION_REQUIRES_ASSET` / `OPERATION_FORBIDS_ASSET` | kupno/sprzedaż/dywidenda bez waloru; wpłata/wypłata z walorem |
| 400 | `INSUFFICIENT_CASH` / `INSUFFICIENT_QUANTITY` | brak środków; sprzedaż ponad posiadaną ilość |
| 400 | `POSITION_NOT_FOUND` | sprzedaż lub dywidenda bez otwartej pozycji |
| 400 | `INVALID_VECTORS`, `INVALID_DATE`, `INVALID_DATE_RANGE`, `UNSUPPORTED_INTERVAL` | parametry wektorów (§6) |
| 422 | — | kształt żądania (np. nieznany `operation_type`, nadmiarowe pole, liczba poza pojemnością kolumny) |

## 4. Warstwa `domain/`

Reguły z §3 i wycena to czysta arytmetyka na `Decimal` — `portfolios/domain/` według [ADR-0005](../adr/0005-warstwa-domeny.md): tylko biblioteka standardowa, bez zegara i I/O, wartości niemutowalne (`@dataclass(frozen=True, slots=True)`), bez zaokrągleń (poza `opening.py`, który zaokrągla do skali kolumn, by podgląd równał się zapisowi). Warstwy DOM-9:

| Poziom | Plik | Zawartość |
|---|---|---|
| 0 — słownik | `enums.py` | `OperationType` (`StrEnum`: buy, sell, deposit, withdrawal, dividend, interest, fee), `ImportStatus`, `ImportRowStatus`; `ASSET_OPERATIONS`, `CASH_OPERATIONS`, `INCOME_COST_OPERATIONS`, `TRADE_OPERATIONS` |
| 0 — słownik | `errors.py` | `PortfolioDomainError(ValueError)` z klasowym `code`; podklasy `InvalidOperationError` (z `field`), `AssetRequiredError`, `AssetNotAllowedError`, `InsufficientCashError`, `InsufficientQuantityError`, `PositionNotFoundError` |
| 1 — granica ORM | `protocols.py` | `Protocol`y (DOM-8): `OperationLike`, `PositionLike`, `PortfolioBalanceLike`, `HoldingLike`, `QuotedAssetLike`, `ValuedPortfolioLike` — wiersze ORM spełniają je strukturalnie |
| 2 — komponent | `ledger.py` | `PortfolioLedger`: `validate(op)`, `apply(state, op) -> LedgerState`, `rebuild(ops) -> LedgerState`; wartości `OperationInput`, `PositionState`, `LedgerState` (`LedgerState.of(portfolio, positions)`, `OperationInput.from_operation(row)`) |
| 2 — komponent | `opening.py` | `start_boundary(start_date)` i `precedes_start(moment, start_date)` (granica daty startu: północ Europe/Warsaw w UTC); `opening_balance(state) -> OpeningBalance` (wpłata i zakup na otwartą partię FIFO) — [ADR-0027](../adr/0027-saldo-otwarcia-i-data-startu-portfela.md) |
| 2 — komponent | `valuation.py` | `PortfolioValuator.value(portfolio, holdings, fx_rates: FxMap) -> PortfolioValuation` (z `PositionValuation` per pozycja) |

Publiczne API wyłącznie przez `domain/__init__.py` (`__all__`, DOM-11). Komponenty buduje `wiring.py` (`build_portfolio_ledger`, `build_portfolio_valuator`) i wstrzykuje przez konstruktor (DOM-10). Serwis tłumaczy każdy `PortfolioDomainError` w jednym miejscu (`_ledger_errors_rejected` w `services/operations.py`) na `OperationRejectedError` (400) z `code` domeny. Czystość, warstwy i import tylko przez `__init__` sprawdza `tests/unit/test_domain_purity.py`.

**Wariant (a) ADR-0005 jest zastosowany w kodzie:** `numpy` nie wchodzi do `domain/`, wektory metryk są w `services/vectors.py` (§6). ADR ma nadal status `Proposed` — wariant musi zaakceptować właściciel.

## 5. Wycena (modele odczytowe)

`PortfolioValuator` liczy dokładnie (na `Decimal`): koszt nabycia `ilość × średnia cena` (waluta waloru) i `× średni kurs` (waluta portfela); wartość rynkowa `ilość × cena bieżąca`, a gdy waluta waloru ≠ waluta bazowa portfela — `× kurs krzyżowy` z mapy `FxMap` (`(id waluty waloru, id waluty bazowej) -> rate[waloru]/rate[bazowej]`, kursy `assets` są „USD za jednostkę”; buduje ją `services/fx.py::FxMapBuilder`, domena dostaje gotową mapę); niezrealizowany wynik, zwrot % pozycji; dla portfela: wartość pozycji, wartość całkowita (z gotówką), wynik względem `total_deposited`, suma `total_fees` pozycji (zwrot portfela to TWR z [§6.1](#61-zwrot-portfela-twr-i-snapshoty-dzienne), nie ze stosunku do wpłat); udział pozycji względem wartości całkowitej. Dzielenie przez zero daje 0. **Brak kursu** (waluta bez żadnego kursu do USD w historii `assets_fx_rate`, `assets.FxRateService.quoted_currency_ids`; jej `exchange_rate` to wartość domyślna kolumny, nie kurs — kurs zapisany w historii, także równy dokładnie 1, jest kursem) → pola wyceny pozycji `null` + `rate_missing=true`; sumy portfela (`positions_value`, `total_value`, `total_profit_loss`) są `null`, gdy brakuje kursu którejkolwiek pozycji (bez sum częściowych); koszty i `total_fees` nie wymagają kursu. Zaokrąglenie dopiero w schemacie odpowiedzi (typy `RoundedValue`/`RoundedPercent`/`RoundedFees` w `schemas/positions.py`): wartości 3 miejsca, procenty 4, opłaty 2, `ROUND_HALF_EVEN` (jak `round` Pythona).

**Widok w walucie waloru** (bez kursu, też przy `rate_missing`): `market_value_asset_currency` = ilość × cena, `unrealized_pnl_asset_currency` = ilość × (cena − średnia cena), `price_change_pct` = zmiana ceny waloru względem średniej (`null` przy cenie lub średniej `0`). Cena `0` oznacza brak notowania, więc pola w walucie waloru są wtedy `null`. **Rozbicie zysku w PLN**: `price_effect` = ilość × (cena − średnia) × kurs; `fx_effect` = ilość × średnia cena × (kurs − średni kurs zakupu); suma = `unrealized_pnl`. W walucie bazowej `fx_effect` = 0. `fx_rate_applied` (kurs zastosowany, 6 miejsc, `RoundedPositionRate`) jest `null` przy braku kursu. Źródło: `domain/valuation.py`; pola są dodatkowe w `PositionResponse`, istniejące bez zmian.

Serwisy odczytowe zwracają DTO (`PortfolioSummaryResponse`, `PortfolioDetailResponse`, `PositionResponse` — [ADR-0003](../adr/0003-serwisy-zwracaja-encje-orm.md)); repozytoria ładują pozycje → walor → waluta/klasa zapytaniami `selectinload`/`joinedload` (bez N+1) z `populate_existing`, więc odczyt w tej samej sesji po zapisie widzi świeży stan.

## 6. Metryki (wektory)

`MetricsService.portfolio_vectors(owner_id, query)` w `services/metrics.py` (wariant (a) ADR-0005: `numpy` w serwisie) zwraca `VectorsOutcome(response, needs_rebuild)`.

**Skąd liczby ([ADR-0025](../adr/0025-serie-wykresow-w-snapshotach-dziennych.md)).** Dla portfela podanego z nazwy i dla konta klucze, które da się złożyć z zapisanych serii (`stored_vectors.STORED_VECTOR_KEYS`: `net_deposits_vector`, `transaction_cost_vector`, `profit_vector`, `dividend_income_vector`, `free_cash_vector`, `pocket_value_vector`/`portfolio_value_vector`, `twr_index_vector`, `drawdown_vector`, `xirr_vector`), czyta się z `portfolios_daily` (`StoredSeriesReader` → `StoredVectors`, bez numpy-arytmetyki cen i bez dostawcy), jeśli wiersze są aktualne; dzisiejszy dzień to jeden dzień zbudowany z ostatnich zapisanych notowań i kursów. Reszta (`assets`, `asset_classes`, `benchmarks`) i każde żądanie, któremu wiersze nie wystarczą (nieaktualne, luka w danych, brak kursu), idzie do `VectorCalculator` jak dotąd. Gdy przyczyną są nieaktualne wiersze (`StoredSeriesUnavailable.reason == "stale_rows"`), `api/metrics.py` planuje w tle `refresh_snapshots` jak `GET /portfolios`. Świeżość: wersja serii aktualna, `dirty_from` brak lub dziś, wiersze do wczoraj, brak nieprzetworzonych korekt cen, brak `NULL` w serii. Arytmetyka jest rozdzielona: `vectors.py` (`VectorCalculator`, rejestr `VECTORS`), `operation_flows.py` (co jedna operacja zmienia w sumach narastających), `vector_requests.py` (parsowanie żądania i serializacja), `series.py` (typ wektora, wypełnianie luk), `stored_vectors.py`/`stored_series.py`/`stored_rates.py` (odczyt z zapisu), `account_parts.py` (wektory Portfela w walucie konta i sumowanie), `benchmarks.py` (wektory indeksów, ADR-0023; nazwy → tickery w `assets.constants.BENCHMARK_KEYS`). Pierwsze żądanie dnia (UTC) `GET /portfolios`, `portfolio-vectors`, `account-vectors`, `account-positions` i `GET /portfolios/positions` startuje dzienne odświeżanie rynku i przebudowę snapshotów w tle (`portfolios.dependencies.start_daily_refresh` → `portfolios.entrypoints.daily_refresh`). Zapisana historia kursów pary wykresu, która nie sięga początku zakresu, jest dociągana i zapisywana (`MarketDataService.backfill_fx_history`), a nie czytana z dostawcy przy każdym żądaniu ([ADR-0024](../adr/0024-dane-rynkowe-poza-zadaniem-nbp-batch-cache.md)). Historia cen przez port `PriceHistoryProvider` (`close_history(ticker, start, end)` z `end` wyłącznym, `current_price(ticker)`), zdefiniowany w tym pliku; `assets.MarketDataService` spełnia go strukturalnie (składa `wiring.py`). Kwoty sumowane jako `Decimal`, na `float` zamieniane przy wpisie do wektora (ADR-0010).

- **Odczyty na żądanie.** `services/market_reads.py` opakowuje serwisy `assets` w cache na czas jednego wywołania: `CachedPrices` (serie cen, `find_close`, `prefetch` przez `PriceService.series_many`, `prefetch_quotes` przez `latest_quotes`), `CachedFxRates` (historia i kurs pary), `CachedMarketData` (backfill i bieżąca cena/kurs; po backfillu unieważnia wpisy dotkniętych aktywów i par). `VectorCalculator` i `benchmarks.py` zależą od protokołów `PriceReads`/`FxReads`/`MarketCalls`, nie od klas `assets`. `AccountMetricsService.account_vectors` tworzy nakładki lokalnie, raz na wywołanie, i ładuje serie wszystkich handlowanych aktywów jednym zapytaniem w oknie z `series.closes_window` (to samo okno czyta `VectorCalculator._read_closes`), więc ticker i para walut trzymane w kilku portfelach są odczytane raz, a liczba zapytań nie rośnie z liczbą portfeli. Nakładki powstają w metodach serwisów, nie w `wiring.py` (nie mają zależności z zewnątrz i nie mogą przeżyć żądania). `PriceService.series(fill="forward")` czyta tylko wiersze od ostatniego dnia nie późniejszego niż `from_date` (`PriceRepository.list_for_assets`), nie całą historię.
- Parametry (nazwy z frontendu): `portfolioName` (brak = wszystkie portfele użytkownika), `startDate`/`endDate` (`YYYY-MM-DD`), `interval` (tylko `1d`), `vectors` (lista JSON nazw; pusta = wszystkie). Bez operacji → `{}` (przed walidacją parametrów). Kolejność kontroli: `vectors` → daty → zakres → interwał.
- Wektory: `date` (każdy dzień od `start` do `end` włącznie, `YYYY-MM-DDT00:00:00`), `assets` (`{ticker: wartości}`), `asset_classes` (`{klasa: wartości}`), `net_deposits_vector`, `transaction_cost_vector`, `profit_vector` (wartość walorów − koszt transakcji), `free_cash_vector` (wpłaty netto − koszt transakcji), `portfolio_value_vector` i jego alias `pocket_value_vector` (wolna gotówka + wartość walorów). Nieznane nazwy są pomijane.
- Operacja trafia na dzień `max(0, ⌊(operation_date UTC − start) / 1 dzień⌋)` i ustawia sumę narastającą od tego dnia; operacje po `end` nie są widoczne. Koszt transakcji: kupno `+ilość·cena+opłata`, sprzedaż `−(ilość·cena−opłata)`, pozostałe `+opłata`.
- Cena dzienna: zamknięcia z portu rozłożone na pełny kalendarz; ostatni dzień — cena bieżąca, gdy `end` to dzień roboczy; luki wypełniane w przód, potem początkowe wstecz. Ticker bez żadnej ceny psuje swój wektor.
- Wektor, którego nie da się policzyć (np. awaria dostawcy), jest logowany i zwracany jako zera; pozostałe są liczone.

Odpowiedź `PortfolioVectorsResponse` to `RootModel[dict[str, list[datetime] | list[float] | dict[str, list[float]]]]` — ten sam JSON co przed migracją (`PocketVectorsResponse` we frontendzie).

### 6.1. Zwrot portfela (TWR) i snapshoty dzienne

`total_return_pct` portfela to **skumulowany zwrot ważony czasem** od pierwszej operacji ([ADR-0004](../../business/adr/0004-metodologia-stop-zwrotu.md), konwencja Portfolio Performance), `return_method` = `daily_pp_v1`. Dla dnia: `1 + r = (wartość końcowa + wypłata) / (wartość początkowa + wpłata)`; wpłata liczy się od początku dnia, wypłata od końca, przepływy jednego dnia są netowane, mianownik 0 daje `r = 0` (restart); dywidendy, odsetki i opłaty są wartością, nie przepływem. `twr_index` to iloczyn `(1 + r)`, wynik = `(twr_index − 1) × 100`. Ta sama konwencja jest w wektorze `twr_index_vector` wykresów (`services/performance.py::twr_index`, `float`/numpy; przepływ dnia = zmiana wpłat netto), więc karta portfela i wykres pokazują ten sam zwrot. Rachunek karty jest w `domain/snapshots.py` (`DailySnapshotBuilder`, `Decimal`, odtwarza stan przez `PortfolioLedger`); zamknięcia i ilości z księgi są w jednostkach danego dnia (adapter cofa korektę splitów Yahoo, zarejestrowany `split` mnoży ilość), więc wycena nie zależy od tego, czy split trafił do historii portfela, gdy waloru w dniu splitu nie było.

Dane dzienne trzyma `portfolios_daily` — pochodna Operacji i cen, nie źródło prawdy ([ADR-0016](../adr/0016-snapshoty-dzienne-i-przebudowa.md)). `SnapshotService` (`services/snapshots.py`) utrzymuje je **w tle** ([ADR-0024](../adr/0024-dane-rynkowe-poza-zadaniem-nbp-batch-cache.md)); odczyt (`get_detail`, `list_summaries`) czyta tylko bazę:

- zapis operacji (`OperationService._rebuild`) tylko ustawia `portfolios_portfolio.dirty_from = min(dirty_from, data operacji)` w tej samej transakcji (dodanie, edycja — mniejsza z dat starej i nowej, usunięcie, import, cofnięcie importu);
- `SnapshotService.refresh` / `refresh_stale` (uruchamiane przez `portfolios/entrypoints.py`: pierwsze żądanie dnia, zapis operacji lub importu, odczyt z `return_pending`), gdy `dirty_from` jest ustawione albo brakuje dni do wczoraj: dociągają zamknięcia dostawcy dla budowanych dni (`MarketDataService.backfill_closes` → `assets_price`, bez korekty o dywidendy, [ADR-0015](../adr/0015-historia-cen-i-kursow.md)), potem w transakcji z blokadą wiersza portfela kasują wiersze od pierwszego nieaktualnego dnia i dopisują nowe do wczoraj; **dzisiaj nie jest zapisywany** — dolicza go bieżąca wycena i dzisiejsze przepływy;
- `twr_many` (używane przez `list_summaries`) liczy zwrot wielu portfeli z danymi załadowanymi zbiorczo: operacje (`OperationRepository.list_by_portfolios`), notowania (`latest_quotes`), ostatnie wiersze dzienne (`DailyRepository.last_rows`, `DISTINCT ON`) i ceny dla dnia dzisiejszego; wynik każdego portfela jest równy wynikowi `twr`. Przy błędzie bazy przy ładowaniu zbiorczym sesja jest cofana i każdy portfel liczony jest osobno. Dla wierszy dziennych w stanie ustalonym liczba zapytań listy nie zależy od liczby portfeli; portfel z nieaktualnymi wierszami (`dirty_from` lub wiersze starsze niż wczoraj) dolicza dni w pamięci i kosztuje około jednego dodatkowego zapytania;
- `twr` (odczyt) nie woła dostawcy i niczego nie zapisuje: brakujące dni składa w pamięci z zapisanych cen; gdy historia ceny posiadanego waloru nie sięga budowanych dni, zwraca `TWR_PENDING` — API: `total_return_pct = null`, `return_pending = true` (UI: „w obliczaniu…”, odczyt ponawiany).

Walor, którego dostawca w ogóle nie zna (ticker z importu bez notowań w Yahoo), jest wyceniany po **cenie ostatniej transakcji** (w jednostkach danego dnia, splity ją dzielą) — to przybliżenie, więc `return_method` = `daily_pp_v1+last_trade`. Gdy taki walor jest nadal w portfelu, zwrotu nie podajemy (dzisiejsza wartość nie zgadzałaby się z wyceną po ostatniej transakcji).

Gdy zwrotu nie da się podać, pole jest `null` (UI: „—”), a nic się nie zapisuje: brak operacji lub bieżącej wyceny, walor w innej walucie niż bazowa portfela (brak historycznych kursów FX), luka w zamknięciach waloru, który ma notowania, awaria dostawcy. Poza zakresem (ADR-0016): `portfolios_position_daily`, `stale`.

**Serie wykresów w snapshotach.** Ta sama przebudowa (`SnapshotService._rebuild`) zapisuje obok wierszy karty cztery serie (`DailySeriesWriter` w `services/daily_series.py`, reguły w `domain/series.py`): wejścia (zamknięcia, dzienne kursy) są wypełniane jak w `VectorCalculator`; brak ceny lub kursu waloru = `NULL` wartości walorów tego dnia, wiersz karty zapisuje się mimo to, wersja serii zostaje 0, a Portfel jest zapamiętany w `_SERIES_GAPS` do końca dnia. Portfel z `series_version` niższą niż `SERIES_VERSION` jest przebudowywany w całości (`_rebuild(full=True)`) — tak migracja `portfolio_series` „przelicza” istniejące Portfele leniwie, przy pierwszym wejściu dnia.

**Korekty cen i kursów.** `PriceService.set_manual_price`/`delete_manual_price` i `FxRateService.set_manual_rate` zapisują wiersz do `assets_price_change` w swojej transakcji; `MarketChangeService.rebuild_dirty` (wołany na początku `refresh_snapshots`) czyta je przez `PriceChangeService`, ustawia `dirty_from = min(dirty_from, changed_from)` Portfelom z walorem (cena) albo z walutą bazową pary i walorem w drugiej walucie (kurs) i przesuwa kursor (`portfolios_market_cursor`, zmiany młodsze niż 3 s czekają). Korekta historii dostawcy (późne zamknięcia, poprawki Yahoo) nie unieważnia zapisu.

## 7. Serwisy (API publiczne)

| Serwis | Metody |
|---|---|
| `PortfolioService(portfolio_repo, currency_service, valuator, fx_map_builder, snapshot_service)` | `list_summaries(owner_id, name=None)`, `get_detail(portfolio_id, owner_id)`, `get_owned(portfolio_id, owner_id)`, `get_owned_by_name(owner_id, name)`, `create(data, owner_id)`, `update(portfolio_id, data, owner_id)`, `delete(portfolio_id, owner_id)` |
| `PositionService(portfolio_service, position_repo, market_data, valuator, fx_map_builder)` | `list_valued(owner_id, portfolio_name)` |
| `OperationService(portfolio_repo, position_repo, operation_repo, asset_service, ledger)` | `list_operations(owner_id, portfolio_name=None)`, `record(data, owner_id)`, `update(operation_id, data, owner_id)`, `delete(operation_id, owner_id)` — orkiestrator operacji wielomodułowej; dla importu rdzenie bez commitu `record_many_core`, `revert_import_batch_core` oraz `preview_state`, `replay_state`, `opening_operations`, `existing_external_refs` |
| `ImportService(import_repo, operation_service, asset_service, portfolio_service, parsers)` | `list_batches`, `get_detail`, `upload`, `confirm`, `revert` — [`07_import.md`](./07_import.md) |
| `MetricsService(operation_repo, market_data, prices, fx_rates, asset_service, portfolio_repo, reader)` | `portfolio_vectors(owner_id, query) -> VectorsOutcome` |
| `AccountPositionService(portfolio_repo, lots, valuator, fx_map_builder, currencies)` | `account_positions(owner_id, base_currency_id) -> AccountPositionsResponse` — pozycje wszystkich portfeli właściciela scalone po walorze w walucie konta ([ADR-0026](../adr/0026-agregacja-pozycji-konta-i-waluta-konta.md)) |
| `AccountMetricsService(operation_repo, currencies, market_data, prices, fx_rates, portfolio_repo, reader)` | `account_vectors(owner_id, query, base_currency_id) -> VectorsOutcome` |
| `StoredSeriesReader(daily_repo, operation_repo, prices, fx_rates, changes)` | `read(portfolios, start, end)` — wektory z zapisu albo `StoredSeriesUnavailable(reason)` |
| `MarketChangeService(cursor_repo, portfolio_repo, operation_repo, changes)` | `rebuild_dirty(batch_size)`, `has_pending()` |
| `DailySeriesWriter(daily_repo, operation_repo, rows, market_data)` | `prepare(portfolio, start, end)` (przed blokadą), `store_rows(...)`, `settle(...)` |
| `SnapshotService(portfolio_repo, daily_repo, operation_repo, price_service, market_data, builder, series)` | `twr(portfolio, current_value)` — zwrot TWR z bazy; `refresh(portfolio)`, `refresh_stale(owner_id)` — przebudowa `portfolios_daily` w tle ([§6.1](#61-zwrot-portfela-twr-i-snapshoty-dzienne)) |

Zależności zewnętrzne: `assets` (`CurrencyService`, `AssetService`, `MarketDataService`) wyłącznie przez serwisy składane `assets_wiring.build_*` ([ADR-0006](../adr/0006-cross-module-wylacznie-przez-serwisy.md)); `core_data` tylko przez `get_current_user`.

## 8. Układ

```text
portfolios/
├─ api/{portfolios,positions,account_positions,operations,metrics,fx_rates}.py   # __init__.py: wspólny `router` dla main.py
├─ services/{portfolios,positions,account_positions,operations,metrics,account_metrics,account_parts,vectors,operation_flows,vector_requests,series,benchmarks,market_reads,fx,snapshots,daily_series,portfolio_history,market_changes,stored_vectors,stored_series,stored_rates}.py
│          {imports,import_preparation,import_mapping,import_opening,import_reconciliation}.py
├─ domain/{enums,errors,protocols,ledger,opening,valuation,snapshots,series}.py # + __init__.py z __all__
├─ repositories/{portfolios,positions,operations,lots,daily,market_cursor}.py
├─ schemas/{portfolios,positions,account_positions,operations,metrics,fx_rates}.py
├─ models/{portfolio,position,operation,portfolio_daily,market_cursor}.py
├─ exceptions.py  dependencies.py  wiring.py
└─ tests/unit/        # domena (w tym parytet z Django), serwisy, API, wiring, czystość domain/
   tests/integration/ # pełny przepływ HTTP + baza, repozytoria na PostgreSQL
```

Testy parytetu (`tests/unit/test_ledger_parity.py`) odtwarzają scenariusze testów widoków z dawnego Django (`test_views.py`, usuniętego) (losowe kupna i sprzedaże ze stałym ziarnem, wpłaty, wypłaty, błędne dane, usuwanie wpłat/wypłat) na księdze. Świadome różnice wobec Django: `total_fees` portfela to suma opłat pozycji (Django: wszystkich operacji); usuwanie kupna/sprzedaży działa (w Django niezaimplementowane).

## 9. Zmiany kontraktu HTTP przy R-07/R-08

| Było | Jest |
|---|---|
| duplikat nazwy przy tworzeniu portfela → 400 | 409 `PORTFOLIO_ALREADY_EXISTS` (jak przy zmianie nazwy) |
| `POST/PUT/PATCH /portfolios/…` zwracały też pola wyliczone ustawione na 0 | `PortfolioResponse` bez pól wyliczonych (wartości: `GET`) |
| `PortfolioCreate` bez ograniczeń i bez `extra="forbid"` | `name` 1–100, `base_currency_id > 0`, nadmiarowe pola → 422 |
| nieznany `operation_type` → 400 | 422 (schemat, `OperationType`) |
| znaki pól przy edycji operacji (`ge=0`, `gt=0`) → 422 | 400 `INVALID_OPERATION` (domena) |
| `ticker: ""` ignorowany, `asset_class` > 20 znaków → 500 | 422 |
| nieznany `asset_id` przy wpłacie/wypłacie ignorowany | 400 `ASSET_NOT_FOUND` |
| `/portfolios/operations/{id}` z nie-liczbą → 422 | 404 (konwerter `:int`) |
| wektory: `start > end` lub `interval ≠ 1d` → 500 | 400 `INVALID_DATE_RANGE` / `UNSUPPORTED_INTERVAL`; `vectors` nie-lista → 400 `INVALID_VECTORS` (było 500 lub cicho ignorowane) |
| wektory: brak `currentPrice` u dostawcy wpisywał 0 w ostatni dzień | cena bieżąca portu (`currentPrice` → `regularMarketPrice` → `previousClose`), a gdy brak — ostatnie zamknięcie |
| wektory: sumy narastające na `float` | sumy na `Decimal`, `float` dopiero w wektorze (różnice tylko w szumie ostatnich cyfr) |
| pola wyliczone na `float`, `positions_value` = suma już zaokrąglonych wartości pozycji, udziały z wartości zaokrąglonych | `Decimal`, zaokrąglenie raz na granicy schematu (dla wielu pozycji różnica ≤ 0,001 w trzecim miejscu) |
| błędy 400 bez `code` | `{"detail", "code"}` ([ADR-0007](../adr/0007-kontrakt-bledow-z-code.md)) |

## 10. Stan vs cel

| Element | Stan | Cel | Krok |
|---|---|---|---|
| Struktura, wiring, błędy z `code`, `transaction()`, `find_`/`get_`, testy `unit/` + `integration/` | zgodne z celem | — | R-07 (domknięty) |
| `domain/` (księga, wycena), typowane argumenty, `Decimal` do granicy schematu, port cen, testy parytetu | zgodne z celem; wariant (a) ADR-0005 czeka na akceptację | — | R-08 (domknięty) |
| Rejestracja operacji z datą wcześniejszą niż istniejące | stosowana do bieżącego stanu; późniejsza przebudowa (edycja/usunięcie) układa historię wg dat i może ją odrzucić | decyzja właściciela: walidować `POST` przebudową całej historii albo zostawić | — (otwarte) |
| Kurs waluty = heurystyka (`exchange_rate` ≠ 1 lub USD), kursy bez historii; kurs jest zawsze „USD za jednostkę” — `FxMapBuilder` ignoruje `Currency.base_currency_id`, więc ręczny kurs względem innej bazy zepsuje wycenę do następnego odświeżenia; `CURRENCY_NOT_FOUND` ma tu dwa statusy (400 w ciele operacji, 404 w `GET /portfolios/fx-rate`) | tabela kursów z historią i źródłem ([ADR-0015](../adr/0015-historia-cen-i-kursow.md)) | E1.1 |
| Odświeżanie kursów/cen | synchronicznie w `POST /portfolios/positions/refresh` | entrypoint + harmonogram ([`04_assets_module.md`](./04_assets_module.md)) | — (poza planem) |
| Backfill historii cen i kursów w ścieżce żądania wykresu (`vectors.py`, `benchmarks.py`) | zostaje; żądanie może czekać na dostawcę ([ADR-0024](../adr/0024-dane-rynkowe-poza-zadaniem-nbp-batch-cache.md)) | historia dociągana poza żądaniem | — (otwarte) |
| Wykresy i konto z `portfolios_daily` ([ADR-0025](../adr/0025-serie-wykresow-w-snapshotach-dziennych.md)) | wdrożone: zapisane serie, odczyt ze ścieżką zapasową `VectorCalculator`, korekty cen i kursów | — | — (ADR `Proposed`) |
| Gęstość próbek wykresów (downsampling) | pełna dzienna siatka | decyzja po ponownym pomiarze czasów żądań | — (otwarte) |
| `mypy` | nieuruchamiany | `mypy app` zielone | R-10 |

## 11. Analiza: co jeszcze upraszcza zapisany snapshot dzienny

Mechanizm (dane dni zamkniętych liczone raz, zapisane w `portfolios_daily`, odczyt bez liczenia — [ADR-0025](../adr/0025-serie-wykresow-w-snapshotach-dziennych.md)) wobec innych analiz i wykresów aplikacji:

| # | Analiza / wykres | Stan | Uwagi |
|---|---|---|---|
| 1 | `portfolio-vectors`: wartość, wpłaty netto, wolna gotówka, zysk/strata, saldo kosztów, dywidendy | **objęte** (częściowo) | z zapisu; `assets`, `asset_classes` (stosy po walorze i klasie) nadal z kalkulatora — wymagałyby `portfolios_position_daily` |
| 2 | „Aktywa — stos”, „Klasy aktywów — stos” | nieobjęte | najcięższe (ilość × cena × kurs per walor i dzień); osobne zadanie z tabelą pozycji dziennych |
| 3 | `account-vectors` | **objęte** | suma zapisanych serii po kursie konta z zapisanej historii; `asset_classes` z kalkulatora |
| 4 | Porównanie Portfeli (`ComparisonChartsView`, N żądań `portfolio-vectors`) | **objęte** | każde żądanie z nazwą Portfela czyta zapis |
| 5 | `twr_index_vector`, `drawdown_vector`, `xirr_vector` | **objęte** | liczone z zapisanych serii tymi samymi funkcjami `performance.py`; nie zapisywane (zależą od początku zakresu) |
| 6 | `GET /portfolios/positions`, „Alokacja aktywów” (pie z pozycji) | bez zmian | tabela pozycji jest już czystym odczytem bazy (`asset.current_price` z odświeżania w tle); okno Portfela pokazuje strukturę z tych samych danych |
| 7 | `GET /portfolios/currency-split` | nieobjęte | bieżący stan; zysk z cache dziennego niewielki |
| 8 | `GET /portfolios`, Dashboard | bez zmian | TWR już z bazy (karta); wartość z bieżącej wyceny pozycji |
| 9 | Benchmarki ([ADR-0023](../adr/0023-benchmark-jako-asset-index.md)) | nieobjęte | zależne od zakresu (normalizacja do 1.0); seria indeksu jest już w `assets_price` |
| 10 | Front: `usePositions` → unieważnianie `pocket-vectors`, `queryPersistence` | bez zmian | cykl zostaje; odpowiedzi wykresów nadal trzymane w `localStorage` ≤ 24 h |

Poza tym: rozbieżność wykresu z księgą dla kuponów obligacji (wektor nie dolicza ich do gotówki i zysku) pozostaje otwarta, a zakładka wykresów żąda wszystkich wektorów jednym zapytaniem, więc `assets`/`asset_classes`/`benchmarks` nadal liczy kalkulator.
