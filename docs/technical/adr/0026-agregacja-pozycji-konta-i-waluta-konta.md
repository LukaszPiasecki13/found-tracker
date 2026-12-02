---
id: adr-0026-account-positions-and-account-currency
status: Proposed
type: decision
scope: portfolios/account-positions, core_data/users, security/users
last_reviewed: 2026-12-02
---

# Pozycje całego konta liczy backend; waluta konta to ustawienie użytkownika

Widok „Wszystkie portfele” czyta jeden odczyt `GET /portfolios/account-positions`, który scala pozycje wszystkich Portfeli użytkownika po walorze i przelicza je na walutę konta. Walutę konta ustawia użytkownik (`PATCH /auth/me`), a istnienie waluty sprawdza klucz obcy.

Uzupełnia [ADR-0025](0025-serie-wykresow-w-snapshotach-dziennych.md) (konto sumuje wykresy) o pozycje; opiera się na [ADR-0006](0006-cross-module-wylacznie-przez-serwisy.md), [ADR-0010](0010-decimal-i-precyzja-pieniedzy.md), [ADR-0013](0013-kierunki-zaleznosci-nowych-modulow.md) i [ADR-0015](0015-historia-cen-i-kursow.md).

## Kontekst

- Pozycje istniały tylko per Portfel (`GET /portfolios/positions?portfolio_name=`); suma konta istniała dla wykresów (`account-vectors`) i podziału walut (`currency-split`). Dashboard liczył sumy po stronie frontu, na sztywno w PLN.
- Ten sam walor w dwóch Portfelach to dwie osobne pozycje (FIFO per Portfel, [business ADR-0002](../../business/adr/0002-koszt-nabycia-partie-fifo.md)); widok zbiorczy ma pokazać jeden wiersz na walor bez tworzenia wspólnej kolejki.
- Waluta konta to `users.base_currency_id` (kolumna z kluczem obcym do `assets_currency`, dotąd bez sposobu ustawienia; brak wartości = PLN).

## Decyzja

**1. Odczyt zbiorczy w `portfolios`.** `AccountPositionService` (`services/account_positions.py`) czyta Portfele właściciela jednym zapytaniem z pozycjami (`PortfolioRepository.list_by_owner`, filtr `owner_id`), wycenia każdy tym samym `PortfolioValuator` i mapą kursów co `PositionService`, przelicza kwoty z waluty Portfela na walutę konta bieżącym kursem i scala pozycje po `asset_id`. Odpowiedź niesie sumy konta (gotówka, wartość pozycji, wartość całkowita, wpłaty, zysk, zrealizowany zysk) i dla każdego waloru podział na Portfele (`holdings`). Wszystko na `Decimal`, kwoty jako liczby JSON. Odczyt nie bierze blokad zapisu i nie dotyka `portfolios_daily`; liczba zapytań nie zależy od liczby Portfeli ani walorów (test budżetu zapytań). Pierwsze żądanie dnia startuje odświeżenie rynku jak pozostałe odczyty.

**2. Wiersz zbiorczy jest sumą, nie nową pozycją.** Wartość, koszt i zysk walor w wierszu to suma wartości wyliczonych per Portfel (każdy ze swoim FIFO), po przeliczeniu kursem bieżącym. Nie powstaje wspólna kolejka partii ani średnia cena zakupu.

**3. Brak kursu = błąd całego widoku.** Portfel lub pozycja bez kursu do waluty konta kończy odczyt `RATE_MISSING` (404), bez wartości częściowych — tak jak `account-vectors` i `currency-split`. Dotyczy też pustego Portfela w walucie bez kursu. Dashboard zachowuje pomijanie takiego Portfela (liczy na froncie), ale w walucie konta.

**4. Źródła liczb na ekranie.** Karty sum i tabela pochodzą z `account-positions` (kurs bieżący). TWR i XIRR czyta front z ostatniego punktu `account-vectors`, liczonego z zsumowanej wartości i wpłat ([business ADR-0004](../../business/adr/0004-metodologia-stop-zwrotu.md)), nie jako średnią ważoną. Zysk z karty i zysk z wykresu mogą się więc nieznacznie różnić: pierwszy używa kursu bieżącego, drugi kursu z dnia ([ADR-0025](0025-serie-wykresow-w-snapshotach-dziennych.md) pkt 6); ekran opisuje to przy karcie zysku. Dashboard zachowuje przybliżenie TWR jako średnią ważoną wartością.

**5. Waluta konta zapisywana przez `PATCH /auth/me`.** Schemat `UserUpdateRequest`: `base_currency_id` (ścisła liczba całkowita `> 0` i `<= 2**63 - 1`, bez `null`), `extra="forbid"`. `UserService.update_base_currency` zapisuje w `repo.transaction()`. Odpowiedź `UserResponse` zawiera `base_currency_id`. Endpoint leży w `security` (jak odczyt `GET /auth/me`) i ma limit żądań (`ACCOUNT_UPDATE_RATE_LIMIT`, `10/minute` na klienta); alias `/auth/users/me/` pozostaje tylko dla odczytu.

**6. Istnienie waluty sprawdza klucz obcy.** `core_data` nie może zależeć od `assets` ([ADR-0013](0013-kierunki-zaleznosci-nowych-modulow.md) pkt 1; test cykli obejmuje też `api/`), więc serwis nie pyta `assets` o walutę. Nieistniejące id kończy się naruszeniem klucza obcego `users.base_currency_id` przy flushu i jest tłumaczone na `BadRequestError` z kodem `CURRENCY_NOT_FOUND` (400), tak jak rejestracja tłumaczy `IntegrityError` na konflikt e-maila. Migracji nie ma: kolumna i klucz obcy już istnieją.

## Odstępstwa i ograniczenia

- **Odstępstwo od ADR-0013 pkt 5 (zastępuje go dla waluty konta).** Punkt 5 przewiduje walutę wyświetlania jako `display_currency_code` bez klucza obcego i błąd `CURRENCY_NOT_FOUND` dopiero przy wycenie. Tu waluta to istniejąca kolumna z kluczem obcym, a błąd pojawia się przy zapisie; kontrakt dla klienta ten sam kod. Do ponownej oceny, gdy `core_data` zyska legalną drogę do walidacji walut (np. port w `core/`) albo gdy waluta wyświetlania przestanie być kluczem obcym.
- **Trzecia kopia `_account_currency`.** Reguła „waluta konta albo PLN” jest powtórzona w `account_metrics.py`, `currency_split.py` i `account_positions.py`. Wyciągnięcie do wspólnego pomocnika to osobna zmiana.
- **Kurs bieżący a kurs dnia.** Sumy z `account-positions` i z Dashboardu używają kursu bieżącego, wykresy konta kursu dnia dla przepływów (pkt 4).
- **Brak odświeżania cen na żądanie.** Odczyt zbiorczy czyta zapisane ceny i kursy bez `requestRefresh` i pollingu; wejście na Portfel dalej odświeża ceny tego Portfela, więc ceny na widoku zbiorczym mogą być o jedno wejście starsze.
- **Limit `PATCH /auth/me`** to limit na klienta, nie na użytkownika.

## Alternatywy

- **Scalanie na froncie z `usePositions` per Portfel** — odrzucone: N żądań i odświeżeń, przeliczenie walut w przeglądarce, trzecia ścieżka liczenia obok Dashboardu i wykresów.
- **`portfolio_name` opcjonalne w `GET /portfolios/positions`** — odrzucone: odpowiedź ma inny kształt (kwoty w walucie konta, podział na Portfele), więc to inny kontrakt.
- **Waluta konta jako `display_currency_code` bez klucza obcego** (ADR-0013 pkt 5) — odrzucone: wymaga migracji i nie daje walidacji przy zapisie.
- **Walidacja waluty w `portfolios`** — odrzucone: konto należy do `security`/`core_data`.
- **Pominięcie Portfela bez kursu z ostrzeżeniem** — odrzucone dla widoku zbiorczego: suma byłaby zaniżona bez wyraźnego sygnału.

## Konsekwencje

- (+) Jedno źródło liczb dla widoku zbiorczego, bez przeliczania walut we froncie; stała liczba zapytań.
- (+) Użytkownik wybiera walutę konta; ta sama waluta obowiązuje w widoku zbiorczym, na wykresach konta i na Dashboardzie.
- (−) Przy braku kursu któregoś Portfela cały widok zbiorczy jest niedostępny (świadomie).
- (−) Dwa kursy w jednym ekranie (bieżący i z dnia) mogą dać rozbieżność kart i wykresów.
- (−) Błąd nieistniejącej waluty wychodzi po flushu, nie przed zapisem.
