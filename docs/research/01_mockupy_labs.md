---
id: research-labs-mockups
status: draft
type: reference
scope: research/labs
last_reviewed: 2026-11-28
---

# FundTracker Labs — mockupy funkcji do prezentacji

> **Materiał prezentacyjny, nienormatywny.** Propozycje z tego dokumentu obowiązują dopiero przez ADR i wpis w planie. Kod mockupów (`frontend/src/labs/`) działa wyłącznie na danych demonstracyjnych i nie jest częścią produktu.

## Jak uruchomić

```bash
cd frontend && npm install && npm run dev   # http://localhost:5173/labs
```

Trasa `/labs` jest publiczna i nie woła backendu: liczby pochodzą z deterministycznego generatora `frontend/src/labs/mock/data.ts` (notowania → operacje → partie FIFO → dywidendy → dzienna wycena → TWR). Wejście: przycisk na stronie logowania albo pozycja „Labs (mockupy)” w menu bocznym.

## Analiza: czym jest FundTracker i czego brakuje

Źródło celu: [analiza końcowa](./00_analiza_koncowa.md) (§1, §2.4, §2.7, §5.4, §6.4).

- **Cel:** „jak myfund, tylko lepiej” — poprawność przed funkcjami, historia jako fakty, jawna jakość danych, wyniki odtwarzalne i wytłumaczalne.
- **Mocna strona:** backend już liczy to, czego konkurencja nie umie (TWR dzienny, XIRR, partie FIFO, wielowalutowość z podziałem cena/waluta, obligacje skarbowe, import XTB / DM BOŚ).
- **Luka:** frontend pokazuje z tego ułamek — dashboard to 4 liczby i karty portfeli; brak alokacji (G22), ekranu dochodu, widoku partii i podatku, „Jak liczymy”, rozbicia wyniku, widocznej jakości danych i narzędzi „do przodu” (cele, rebalans, alerty).

## Mockupy

| Ekran (`/labs/…`) | Problem, który rozwiązuje | Nakład |
|---|---|---|
| `dashboard` Kokpit 2.0 | brak wykresu, kontekstu dnia i nadchodzących zdarzeń | M |
| `heatmap` Mapa portfela | tabela nie pokazuje koncentracji | S |
| `monthly` Kalendarz stóp zwrotu | brak heatmapy miesięcznej (§6.4 `HeatmapGrid`) | S |
| `allocation` Ekspozycja i prześwietlenie ETF | luka G22; ETF w EUR to w praktyce USD | M |
| `mobile` Widok mobilny (PWA) | skargi na mobilny myfund (§2.4) | L |
| `breakdown` Skąd mój wynik? | wątki „Skąd różnice”, „Wkład vs Wartość” | M |
| `methodology` Jak liczymy (TWR/XIRR) | zasada „metodologia opisana i testowana liczbami” | S |
| `risk` Ryzyko i statystyki | brak miar ryzyka poza drawdownem | M |
| `whatif` Wehikuł czasu | „czy stock-picking się opłaca?” w złotówkach | M |
| `insights` Insighty | wnioski trzeba wyczytać samemu z tabel | M |
| `rebalance` Rebalansing i plan DCA | comiesięczne ręczne liczenie zakupów | M |
| `projection` Projekcja i FIRE | aplikacja patrzy tylko wstecz | M |
| `goals` Cele inwestycyjne | wynik bez kontekstu celu | S |
| `bonds` Drabinka obligacji | brak widoku przyszłych przepływów z obligacji | M |
| `dividends` Kalendarz i prognoza dywidend | wzory z §4.9 bez ekranu | M |
| `tax` Partie FIFO i podatek Belki | FIFO (ADR biz. 0002) niewidoczne dla użytkownika; szkic PIT-38 | L |
| `quick-add` Szybkie dodawanie operacji | uciążliwe formularze | M |
| `journal` Dziennik inwestora | „komentarz na każdej Operacji” (§2.7) | S |
| `alerts` Alerty i powiadomienia | użytkownik musi sam zaglądać | M |
| `watchlist` Lista obserwowanych | brak miejsca na kandydatów | S |
| `data-quality` Centrum jakości danych | zasada „jawna jakość danych” | M |
| `wrapped` Podsumowanie roku | motywacja do regularności | S |
| `share` Udostępnianie bez kwot | chęć pochwalenia się bez ujawniania majątku | M |

Mechaniki globalne w Labs: paleta poleceń (Ctrl/⌘+K), tryb prywatny ukrywający kwoty (Shift+P), przełącznik waluty wyświetlania (PLN/EUR/USD, luka G21), ciemny motyw.

## Rekomendowana kolejność

> **[HIPOTEZA]** Kolejność wg stosunku wartości do nakładu; do potwierdzenia przez właściciela. Podstawa: macierz na stronie `/labs`.

1. **Szybkie wygrane (S/M, wysoka wartość):** „Jak liczymy”, „Skąd mój wynik?”, Kokpit 2.0, dywidendy, jakość danych, rebalans — korzystają z danych, które backend już liczy.
2. **Wyróżniki na polskim rynku:** partie FIFO + szkic PIT-38, drabinka obligacji, prześwietlenie ETF.
3. **Retencja:** alerty, cele, insighty, dziennik, podsumowanie roku, PWA.

Parametry obligacji, skład ETF-ów, CPI i limit IKE w mockupach są **przykładowe** i wymagają źródeł przed wdrożeniem.
