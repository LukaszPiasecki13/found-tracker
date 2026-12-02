---
id: adr-0009-all-portfolios-view
status: Proposed
type: decision
scope: business/portfolio-aggregation
last_reviewed: 2026-12-02
---

# Widok „Wszystkie portfele” — wbudowany widok zbiorczy, nie Grupa portfeli

Użytkownik widzi wszystkie swoje Portfele naraz w widoku „Wszystkie portfele”: łączna wartość, jeden wiersz na walor i wykresy konta, tylko do odczytu. To wbudowany widok, nie byt „Grupa portfeli”.

Doprecyzowuje [ADR-0001](0001-portfel-jest-rachunkiem.md), nie zmienia go i nie zastępuje.

## Kontekst

- ADR-0001 (`Accepted`) mówi, że Portfel to jeden rachunek, a sumowanie rachunków w jeden widok robi byt „Grupa portfeli”: członkostwo, własna waluta bazowa, brak własnych Operacji, przeliczenie wg kursów wyceny, brak wspólnej kolejki FIFO. Grupa nie jest zaimplementowana.
- Użytkownik chce jednego miejsca z całością inwestycji, przełączanego z poziomu górnego paska, oraz wspólnej waluty prezentacji.
- Ten sam walor w dwóch Portfelach to dwie pozycje ([ADR-0002](0002-koszt-nabycia-partie-fifo.md)); gotówka jest per (Portfel, Waluta) ([ADR-0003](0003-gotowka-wielowalutowa.md)); zwroty wg [ADR-0004](0004-metodologia-stop-zwrotu.md).

## Decyzja

1. **„Wszystkie portfele” to widok, nie encja.** Obejmuje wszystkie Portfele użytkownika, bez członkostwa, bez własnych Operacji i bez własnej waluty bazowej. Waluta widoku to waluta konta, ustawienie użytkownika (Ustawienia › Moje konto; domyślnie PLN).
2. **Tylko odczyt.** Brak kupna, sprzedaży, gotówki, importu i edycji; te akcje należą do widoku konkretnego Portfela. Historia zbiorcza pokazuje Operacje wszystkich Portfeli z kolumną Portfel.
3. **Jeden wiersz na walor.** Lista walorów jest scalona po walorze: suma ilości, wartość, koszt i zysk w walucie konta, z podziałem na Portfele. Wartości per Portfel pochodzą z FIFO tego Portfela (ADR-0002); nie powstaje wspólna kolejka partii.
4. **Zwroty wg ADR-0004.** TWR i XIRR całego konta liczone z zsumowanej wartości i wpłat, nie jako średnia ważona.
5. **Brak kursu waluty któregoś Portfela** unieważnia cały widok zbiorczy z czytelnym komunikatem; nie pokazujemy sum częściowych.
6. **Nawigacja.** Widok wybiera się przełącznikiem w górnym pasku (`/portfolio` albo `/pockets/:slug`); trasa zbiorcza leży poza `/pockets`, więc żadna nazwa Portfela jej nie przesłania.

## Rozpatrywane alternatywy

- **Zaimplementować Grupę portfeli z ADR-0001 i uczynić z niej „Wszystkie portfele”** — większy zakres: encja, członkostwo, własna waluta, ekran zarządzania. Do rozważenia, gdy pojawi się potrzeba podzbiorów Portfeli.
- **Tylko wykresy konta (stan dotychczasowy, `/charts`)** — bez listy walorów i sum, więc nie odpowiada na potrzebę.
- **Lista pozycji z kolumną Portfel, bez scalania** — zachowuje FIFO bez dodatkowych reguł, ale ten sam walor wymieniony dwa razy utrudnia ocenę zaangażowania.

## Konsekwencje

- (+) Pełny obraz konta bez nowego bytu w modelu danych i bez migracji.
- (+) Reguły księgi (FIFO per Portfel, gotówka per waluta) pozostają bez zmian.
- (−) Do rozstrzygnięcia przez właściciela: czy wbudowany widok bez encji wystarcza, czy „Wszystkie portfele” ma stać się specjalną Grupą (wtedy ADR-0001 wymaga zmiany).
- (−) Nazewnictwo: w interfejsie „konto” oznacza ustawienia użytkownika i widok zbiorczy, nie synonim Portfela ([`CONTEXT.md`](../CONTEXT.md)).
