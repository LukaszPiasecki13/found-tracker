---
id: adr-0025-chart-series-in-daily-snapshots
status: Proposed
type: decision
scope: portfolios/snapshots, portfolios/metrics, assets/price-changes
last_reviewed: 2026-12-01
---

# Serie wykresów w snapshotach dziennych: wykres czyta zapis, nie liczy przy każdym otwarciu

Cztery sumy narastające, z których składają się wykresy Portfela, trafiają do `portfolios_daily`; `portfolio-vectors` i `account-vectors` czytają je z bazy, gdy wiersze są aktualne, a liczą w locie (`VectorCalculator`) tylko wtedy, gdy nie mogą inaczej.

Rozszerza zakres [ADR-0016](0016-snapshoty-dzienne-i-przebudowa.md) (tabele pochodne, `dirty_from`, przebudowa per Portfel) o dodatkowe serie i odczyt wykresów z zapisu; realizuje jego pkt 4 (korekty cen i kursów).

## Kontekst

- `portfolios_daily` (wartość z gotówką, gotówka, przepływy, `r_day`, `twr_index`) czytała tylko karta Portfela (TWR). Wykresy liczył w locie `VectorCalculator` (numpy) z `assets_price` i `assets_fx_rate` przy każdym żądaniu: wartość na dzień = ilość × zamknięcie × dzienny kurs, dla każdego waloru i dnia.
- Dane dni zamkniętych nie zmieniają się, dopóki nie zmieni się księga albo historia cen i kursów. Tak samo wynika z ADR-0016: „nowy dzień nie unieważnia”, dzisiaj nie jest zapisywany.
- Definicja „zysku” na wykresie to wartość walorów − koszt transakcji + dywidendy (bez gotówki, z opłatami), inna niż `portfolios_daily.value` (z gotówką); zapis musi ją zachować, nie zastąpić.
- ADR-0016 pkt 4 przewidział korekty cen i kursów (`assets_price_change`, `portfolios_market_cursor`), ale ich nie wdrożono; ręczna cena wstecz nie unieważniała niczego.

## Decyzja

**1. Cztery serie w `portfolios_daily`** (kolumny `Numeric(24,12)`, nullable): `holdings_value` (wartość walorów bez gotówki), `net_deposits`, `transaction_cost`, `dividend_income` — w walucie bazowej Portfela, narastająco. Z nich wynikają pozostałe wektory: wolna gotówka, zysk, wartość Portfela; `twr_index_vector`, `drawdown_vector` i `xirr_vector` liczy odczyt tymi samymi funkcjami `performance.py` co kalkulator (wektor jest względny wobec początku zakresu i wyceniany dziennym kursem, więc nie jest zapisywany — `portfolios_daily.twr_index` zostaje dla karty). Poza zapisem zostają `assets`, `asset_classes`, `benchmarks` (struktura per walor, klasa, benchmarki zależne od zakresu) oraz podział walut.

**2. Reguły szeregów = reguły wektorów, nie księgi** (`domain/series.py`, `DailySeriesBuilder`, `Decimal`): wpłata, wypłata, split i kupon obligacji wnoszą do kosztu tylko opłatę; kupon (`bond_interest`) nie zwiększa dywidend ani gotówki. Rozbieżność wykresu z księgą dla obligacji jest znana i poza zakresem (wykres ma wyglądać jak dotąd). Test parytetu obejmuje wszystkie dziewięć typów operacji.

**3. Wersja serii.** `portfolios_portfolio.series_version` (`SmallInteger`, `server_default 0`; nowy Portfel startuje od `SERIES_VERSION`). Migracja zostawia istniejące Portfele na 0 — „do przeliczenia”; istniejący mechanizm dnia (pierwsze żądanie dnia → `refresh_snapshots`) przebudowuje je w tle od pierwszego dnia (`SnapshotService._rebuild(full=True)`), co zastępuje migrację danych (ADR-0019: migracje tylko `autogenerate`). Wersję podbija tylko przebudowa, po której wszystkie dni mają komplet serii.

**4. Brak danych = `NULL`, nie błąd.** Gdy posiadany walor nie ma zamknięcia (albo, w obcej walucie, dziennego kursu) danego dnia, `holdings_value` tego dnia jest `NULL`; wiersz karty (TWR) zapisuje się mimo to. Wejścia są wypełniane jak w kalkulatorze (weekendy i święta w przód, początkowe luki wstecz), więc `NULL` oznacza brak danych w ogóle. Wersja nie jest wtedy podbita (ustawiona na 0), a Portfel zapamiętany w pamięci procesu (`_SERIES_GAPS`) do końca dnia, żeby kolejne odświeżenia nie powtarzały pełnej przebudowy i wywołań dostawcy. Kurs dla serii zapisujemy kursem wyceny dnia z `assets_fx_rate` (nie kursem brokera z operacji); brakujące kursy pary są dociągane w tle (`backfill_fx_history`) przed blokadą wiersza.

**5. Odczyt.** Dla zapytania z `portfolioName` i dla konta czytelnik (`StoredSeriesReader`) uznaje Portfel za świeży, gdy: wersja serii jest aktualna, `dirty_from` nie sięga wczoraj, wiersze sięgają wczoraj, brak nieprzetworzonych korekt cen i brak `NULL` w zakresie. Wtedy wektory powstają z wierszy, a **dzisiaj** (niezapisywane) to jeden dzień zbudowany z ostatnich zapisanych notowań i kursów, bez względu na ich wiek — bez wywołania dostawcy w żądaniu HTTP ([ADR-0024](0024-dane-rynkowe-poza-zadaniem-nbp-batch-cache.md)). W przeciwnym razie odpowiada `VectorCalculator`, jak dotąd; przebudowa jest planowana w tle tylko dla przyczyn naprawialnych (`stale_rows`) i gdy rebuild nie zawiódł już dziś (`_UNFILLABLE`). Kształt odpowiedzi, nazwy wektorów i `GET /portfolios/positions` bez zmian; `portfolio-vectors` bez nazwy zostaje na kalkulatorze.

**6. Konto.** Wykres konta sumuje zapisane serie Portfeli po przeliczeniu kursem konta z zapisanej historii (kurs konta zmienia się w czasie; przepływy zachowują kurs dnia, stany wycenia się kursem dnia). Gdy brakuje obserwowanego kursu pary — odpowiada kalkulator, który go dociąga. `asset_classes` (jeśli poproszone) liczy kalkulator.

**7. 404 zamiast `{}`.** `portfolio-vectors` dla nieistniejącego lub cudzego Portfela zwraca 404 `PORTFOLIO_NOT_FOUND` (dotąd `{}`); istniejący Portfel bez operacji nadal daje `{}`. Zapisane dane innego właściciela nie są odczytywane: wszystkie zapytania mają filtr `owner_id`.

**8. Korekty cen i kursów (ADR-0016 pkt 4).** `assets` zapisuje każdą ręczną cenę (zapis i usunięcie) i ręczny kurs do `assets_price_change` w tej samej transakcji co korekta; `portfolios` trzyma kursor (`portfolios_market_cursor`, jeden wiersz) i w `MarketChangeService.rebuild_dirty` oznacza `dirty_from = min(dirty_from, changed_from)` Portfele z walorem (cena) albo z walutą bazową pary i walorem w drugiej walucie (kurs). Czyta je przez serwis `assets` ([ADR-0006](0006-cross-module-wylacznie-przez-serwisy.md), [ADR-0013](0013-kierunki-zaleznosci-nowych-modulow.md); w `assets` brak importu `portfolios`). Wywołuje to `refresh_snapshots` przed przebudową; błąd jest logowany i przebudowa jedzie dalej.

## Odstępstwa i ograniczenia

- **Pkt 4 ADR-0016: przebudowa osobno.** ADR-0016 zakłada jedną transakcję: odczyt zmian, `dirty_from`, przebudowa, przesunięcie kursora. Tu `rebuild_dirty` tylko oznacza Portfele i przesuwa kursor, a przebudowa dzieje się w `refresh_stale` (blokada wiersza Portfela, dociąganie dostawcy przed blokadą) — dociągania nie da się wykonać w transakcji kursora.
- **Zmiana odczytywana dopiero po 3 s.** Identyfikatory zmian rosną przed commitem, więc zmiana zatwierdzona później z niższym `id` mogłaby zostać za kursorem. Zamiast nakładki czasowej (która oznaczałaby Portfele w kółko) czytamy tylko zmiany starsze niż `_GRACE` (3 s) i zatrzymujemy się na pierwszej młodszej; do tego czasu odczyt traktuje nieprzetworzone zmiany jako `stale_rows`.
- **Korekta historii dostawcy nie unieważnia** (późne zamknięcia, poprawki Yahoo): zapisane serie mogą się różnić od liczonych od nowa, dopóki Portfel nie zostanie przebudowany z innego powodu. Zostaje jak w ADR-0016.
- **Dzień UTC.** Dzień operacji i „pierwsze żądanie dnia” liczą się wg UTC jak dotąd (kolumny `operation_day` w strefie Europe/Warsaw model `Operation` nie ma); odstępstwo od [ADR-0019](0019-migracje-danych-i-kolumny-dat.md) i business ADR-0005 bez zmian. Między 00:00 a 02:00 czasu polskiego dzień graniczny może się rozjechać.
- **Pełna przebudowa po wdrożeniu.** Każdy istniejący Portfel jest przebudowany w całości przy pierwszym wejściu po wdrożeniu — w tle, poza progiem sync/async z ADR-0016 pkt 5.
- **Trwała luka danych.** Portfel, w którym posiadany walor nie ma ceny ani kursu, jest przebudowywany w całości raz dziennie (po wygaśnięciu `_SERIES_GAPS`), a jego wykresy liczy kalkulator.
- **Stan w pamięci procesu.** `_SERIES_GAPS` i `_UNFILLABLE` nie są dzielone między procesy; po restarcie próba jest ponawiana.

## Alternatywy

- **Zapisać wektory TWR, drawdown, XIRR** — odrzucone: zależą od początku zakresu; zapis dałby inne liczby niż dziś.
- **Osobna tabela `portfolios_position_daily`** (ADR-0016) — poza zakresem: struktura per walor w czasie (stos) nie jest potrzebna oknu Portfela.
- **Port `MarketCorrectionListener` w `core/`** — odrzucone: rejestr w pamięci procesu zamiast zapisu w bazie, sprzeczne z ADR-0016 pkt 4.
- **Przeliczanie przy każdym otwarciu** — stan dotychczasowy, odrzucony.

## Konsekwencje

- (+) Otwarcie okna Portfela i wykresów nie liczy numpy ani nie woła dostawcy; liczba zapytań nie zależy od liczby walorów i Portfeli.
- (+) Ręczna cena i kurs wstecz zmieniają wykresy.
- (−) `portfolios_daily` rośnie o cztery kolumny; kalkulator pozostaje drugą ścieżką, którą utrzymuje test parytetu.
- (−) Dopóki ADR jest `Proposed`, nie przepisujemy istniejącego kodu „przy okazji”.
