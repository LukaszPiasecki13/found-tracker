export interface MockupEntry {
  path: string;
  title: string;
  short: string;
  category: string;
  problem: string;
  effort: 'S' | 'M' | 'L';
  value: 1 | 2 | 3;
}

export const CATEGORIES = [
  'Kokpit i wizualizacje',
  'Zrozumienie wyniku',
  'Planowanie',
  'Dochód i podatki',
  'Codzienna praca',
  'Dzielenie się i motywacja',
];

export const MOCKUPS: MockupEntry[] = [
  { path: 'dashboard', title: 'Kokpit 2.0', short: 'Wartość netto, zakresy dat, alokacja, top ruchy, świeżość danych i nadchodzące zdarzenia na jednym ekranie.', category: 'Kokpit i wizualizacje', problem: 'Dzisiejszy dashboard to 4 liczby i karty portfeli — brak wykresu, brak kontekstu „co się zmieniło dziś".', effort: 'M', value: 3 },
  { path: 'heatmap', title: 'Mapa portfela', short: 'Treemap pozycji: wielkość = udział, kolor = zmiana w wybranym okresie.', category: 'Kokpit i wizualizacje', problem: 'Tabela pozycji nie pokazuje koncentracji ani tego, co „ciągnie" wynik.', effort: 'S', value: 2 },
  { path: 'monthly', title: 'Kalendarz stóp zwrotu', short: 'Siatka rok × miesiąc z TWR, wynik roczny i porównanie z benchmarkiem.', category: 'Kokpit i wizualizacje', problem: 'Brak heatmapy w Recharts — analiza z sekcji 6.4 przewiduje własny HeatmapGrid.', effort: 'S', value: 2 },
  { path: 'allocation', title: 'Ekspozycja i prześwietlenie ETF', short: 'Klasy, waluty, kraje, sektory — także „przez" ETF-y (look-through).', category: 'Kokpit i wizualizacje', problem: 'Luka G22: brak alokacji wg klasy/sektora/waluty/kraju.', effort: 'M', value: 3 },
  { path: 'mobile', title: 'Widok mobilny (PWA)', short: 'Kompaktowy ekran startowy na telefon: gesty, karta szybkiego podglądu, dolna nawigacja.', category: 'Kokpit i wizualizacje', problem: 'Najczęstsza skarga na myfund: aplikacja mobilna „wygląda jak port z PC".', effort: 'L', value: 2 },
  { path: 'breakdown', title: 'Skąd mój wynik?', short: 'Wodospad: wpłaty → zmiana cen → efekt walutowy → dywidendy → prowizje → wartość.', category: 'Zrozumienie wyniku', problem: 'Wątki „Skąd różnice w podsumowaniu" i „Wkład vs Wartość" na forum myfund.', effort: 'M', value: 3 },
  { path: 'methodology', title: 'Jak liczymy — piaskownica TWR/XIRR', short: 'Interaktywny przykład: przesuń wpłatę i zobacz, dlaczego TWR ≠ XIRR ≠ prosty zwrot.', category: 'Zrozumienie wyniku', problem: 'Zasada „metodologia opisana i testowana liczbami, nie czarna skrzynka".', effort: 'S', value: 3 },
  { path: 'risk', title: 'Ryzyko i statystyki', short: 'Zmienność, Sharpe, Sortino, beta, wykres „pod wodą", macierz korelacji pozycji.', category: 'Zrozumienie wyniku', problem: 'Dziś widać tylko drawdown; brak miar ryzyka do porównania portfeli.', effort: 'M', value: 2 },
  { path: 'whatif', title: 'Wehikuł czasu („co jeśli")', short: 'Twoje wpłaty w benchmarku zamiast w portfelu, wartość realna po inflacji, DCA vs jednorazowo.', category: 'Zrozumienie wyniku', problem: 'Benchmark porównuje TWR, ale nie odpowiada na pytanie „czy warto było wybierać spółki?".', effort: 'M', value: 3 },
  { path: 'insights', title: 'Insighty (asystent)', short: 'Automatyczne obserwacje: koncentracja, leżąca gotówka, odchylenie od celu, pozycje bez ruchu.', category: 'Zrozumienie wyniku', problem: 'Użytkownik musi sam wyczytać wnioski z tabel; reguły można policzyć z księgi.', effort: 'M', value: 2 },
  { path: 'rebalance', title: 'Rebalansing i plan wpłat', short: 'Docelowe wagi suwakami → lista zleceń; tryb „tylko dokupuj za nową wpłatę".', category: 'Planowanie', problem: 'Portfel DCA wymaga co miesiąc ręcznego liczenia, co dokupić.', effort: 'M', value: 3 },
  { path: 'projection', title: 'Projekcja i FIRE (Monte Carlo)', short: 'Wachlarz scenariuszy, prawdopodobieństwo osiągnięcia celu, wiek niezależności finansowej.', category: 'Planowanie', problem: 'Aplikacja patrzy tylko wstecz; brak odpowiedzi „ile będę miał za 15 lat?".', effort: 'M', value: 2 },
  { path: 'goals', title: 'Cele inwestycyjne', short: 'Cele z terminem i kwotą, przypisane portfele, tempo vs plan.', category: 'Planowanie', problem: 'Portfele bez celu — trudno ocenić, czy wynik jest „wystarczający".', effort: 'S', value: 2 },
  { path: 'bonds', title: 'Drabinka obligacji skarbowych', short: 'Zapadalności w czasie, odsetki do kapitalizacji, kalkulator EDO/COI/ROS vs inflacja.', category: 'Planowanie', problem: 'Aplikacja już obsługuje obligacje skarbowe — brakuje widoku przepływów w przyszłości.', effort: 'M', value: 2 },
  { path: 'dividends', title: 'Kalendarz i prognoza dywidend', short: 'Otrzymane vs prognozowane, YoC, stopa TTM, kalendarz 12 miesięcy.', category: 'Dochód i podatki', problem: 'Analiza §4.9 opisuje wzory i prognozę — brak ekranu „Dochód".', effort: 'M', value: 3 },
  { path: 'tax', title: 'Partie FIFO i podatek Belki', short: 'Partie zakupu, symulator sprzedaży (które partie, ile podatku), szkic PIT-38, harvesting strat.', category: 'Dochód i podatki', problem: 'FIFO jest w ADR biz. 0002, ale użytkownik nie widzi partii ani skutku podatkowego.', effort: 'L', value: 3 },
  { path: 'quick-add', title: 'Szybkie dodawanie operacji', short: 'Wpisz „kup 10 CDR po 120 w mBank" — parser, podgląd przed → po, skróty klawiszowe.', category: 'Codzienna praca', problem: 'Formularze myfund: „klawiatura zasłania przyciski"; ręczne wpisy są żmudne.', effort: 'M', value: 2 },
  { path: 'journal', title: 'Dziennik inwestora', short: 'Oś czasu operacji z notatkami, tezami i oceną decyzji po czasie.', category: 'Codzienna praca', problem: 'Zasada „komentarz na każdej Operacji we wszystkich widokach".', effort: 'S', value: 2 },
  { path: 'alerts', title: 'Alerty i powiadomienia', short: 'Kreator reguł: cena, udział w portfelu, drawdown, dywidenda; skrzynka powiadomień.', category: 'Codzienna praca', problem: 'Użytkownik musi wchodzić do aplikacji, żeby zauważyć zmianę.', effort: 'M', value: 2 },
  { path: 'watchlist', title: 'Lista obserwowanych', short: 'Walory spoza portfela z mini-wykresem, ceną docelową i notatką.', category: 'Codzienna praca', problem: 'Brak miejsca na „kandydatów" przed zakupem.', effort: 'S', value: 1 },
  { path: 'data-quality', title: 'Centrum jakości danych', short: 'Świeżość cen, brak kursów, ceny syntetyczne, luki — z akcją naprawy.', category: 'Codzienna praca', problem: 'Zasada „jawna jakość danych" i 2 223 tematy w „Usterki, błędy" na myfund.', effort: 'M', value: 3 },
  { path: 'wrapped', title: 'Podsumowanie roku', short: 'Slajdy w stylu „Wrapped": najlepsza spółka, dywidendy, liczba operacji, seria wpłat.', category: 'Dzielenie się i motywacja', problem: 'Motywacja do regularnego inwestowania i powód, by wracać do aplikacji.', effort: 'S', value: 1 },
  { path: 'share', title: 'Udostępnianie bez kwot', short: 'Publiczny link / karta obrazkowa tylko z procentami, z wyborem, co pokazać.', category: 'Dzielenie się i motywacja', problem: 'Chęć pochwalenia się wynikiem bez ujawniania majątku.', effort: 'M', value: 1 },
];
