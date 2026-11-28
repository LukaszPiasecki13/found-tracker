import { Link as RouterLink } from 'react-router-dom';
import { Box, Card, CardActionArea, CardContent, Chip, Stack, Tooltip, Typography, alpha, useTheme } from '@mui/material';
import { CheckCircle, ErrorOutline, Flag, KeyboardCommandKey, Science } from '@mui/icons-material';
import { CATEGORIES, MOCKUPS } from '../registry';
import { Grid2, Panel } from '../ui';
import { SUMMARY, PORTFOLIOS, OPERATIONS, POSITIONS } from '../mock/data';
import { useFmt } from '../LabsContext';

const HAS = [
  'Księga zdarzeń: kupno, sprzedaż, wpłata, wypłata, dywidenda, odsetki, opłata, split, odsetki obligacji — stan przeliczany od zera po każdej edycji',
  'Metryki: TWR, XIRR, drawdown, wpłaty netto, koszty, dywidendy, wolna gotówka jako wektory dzienne',
  'Benchmarki (S&P 500, Nasdaq-100, WIG20 TR) jako walory typu index',
  'Obligacje skarbowe, import XTB / DM BOŚ z podglądem i cofnięciem paczki',
  'Wycena wielowalutowa z jawnym rate_missing i podziałem zysku na cenę i walutę',
  'Solidny backend: warstwy, Decimal, ~900 testów, mypy strict, ADR-y',
];
const GOALS = [
  '„Jak myfund, tylko lepiej": poprawność przed funkcjami, historia jako fakty, jawna jakość danych',
  'Wyniki odtwarzalne i wytłumaczalne — „Jak liczymy" zamiast czarnej skrzynki',
  'Mniej tabel, sensowne widoki domyślne, progresywne odsłanianie, dobry mobile',
  'Polska nisza: XTB, obligacje skarbowe, podatek Belki, WIG — czego nie ma u konkurencji',
];
const GAPS = [
  'Dashboard: 4 liczby i karty portfeli, bez wykresu, alokacji i kontekstu dnia',
  'Brak ekranu dochodu (dywidendy, prognoza) i widoku partii FIFO / skutku podatkowego',
  'Brak alokacji wg klasy / sektora / waluty / kraju (luka G22)',
  'Brak ekranu „Jak liczymy" i rozbicia wyniku („Skąd różnice?")',
  'Jakość danych zapisana w backendzie, ale słabo widoczna w UI',
  'Brak narzędzi „do przodu": cele, rebalansing, projekcja, alerty',
];

export default function LabsHome() {
  const t = useTheme();
  const f = useFmt();
  const quad = (m: (typeof MOCKUPS)[number]) => {
    const effort = { S: 0, M: 1, L: 2 }[m.effort];
    return { x: effort, y: 3 - m.value };
  };

  return (
    <Box>
      <Box
        sx={{
          p: { xs: 3, md: 5 }, mb: 4, borderRadius: 4, color: '#fff',
          background: `linear-gradient(135deg, #085d57 0%, #0a7a6f 45%, #7c3aed 120%)`,
          position: 'relative', overflow: 'hidden',
        }}
      >
        <Science sx={{ position: 'absolute', right: -30, bottom: -40, fontSize: 260, opacity: 0.08 }} />
        <Chip label="FundTracker Labs · propozycje do prezentacji" sx={{ bgcolor: 'rgba(255,255,255,0.18)', color: '#fff', mb: 2 }} />
        <Typography variant="h3" sx={{ fontWeight: 800, fontSize: { xs: '1.8rem', md: '2.6rem' }, maxWidth: 900 }}>
          {MOCKUPS.length} działających mockupów, które pokazują, dokąd może pójść FundTracker
        </Typography>
        <Typography sx={{ mt: 2, opacity: 0.9, maxWidth: 820 }}>
          Każdy ekran działa na spójnym zestawie danych demonstracyjnych ({PORTFOLIOS.length} portfele, {POSITIONS.length} pozycji, {OPERATIONS.length} operacji od 2023 r.) —
          bez backendu i bez logowania. Liczby są fikcyjne, mechaniki prawdziwe.
        </Typography>
        <Stack direction="row" spacing={1} sx={{ mt: 3, flexWrap: 'wrap', rowGap: 1 }}>
          {['Ctrl/⌘+K — paleta poleceń', 'Shift+P — tryb prywatny', 'Przełącznik waluty wyświetlania', 'Ciemny motyw'].map((label, i) => (
            <Chip key={label} icon={i === 0 ? <KeyboardCommandKey fontSize="small" /> : undefined} label={label} sx={{ bgcolor: 'rgba(255,255,255,0.12)', color: '#fff', '& .MuiChip-icon': { color: '#fff' } }} />
          ))}
        </Stack>
      </Box>

      <Typography variant="h5" sx={{ mb: 2 }}>1. Analiza: czym jest FundTracker i czego potrzebuje</Typography>
      <Grid2 cols={{ xs: 1, md: 3 }}>
        <Panel title="Co aplikacja ma dziś">
          <Stack spacing={1}>
            {HAS.map((h) => (
              <Box key={h} sx={{ display: 'flex', gap: 1 }}><CheckCircle color="success" fontSize="small" sx={{ mt: 0.2 }} /><Typography variant="body2">{h}</Typography></Box>
            ))}
          </Stack>
        </Panel>
        <Panel title="Czego chce właściciel">
          <Stack spacing={1}>
            {GOALS.map((h) => (
              <Box key={h} sx={{ display: 'flex', gap: 1 }}><Flag color="primary" fontSize="small" sx={{ mt: 0.2 }} /><Typography variant="body2">{h}</Typography></Box>
            ))}
          </Stack>
        </Panel>
        <Panel title="Luki widoczne dla użytkownika">
          <Stack spacing={1}>
            {GAPS.map((h) => (
              <Box key={h} sx={{ display: 'flex', gap: 1 }}><ErrorOutline color="warning" fontSize="small" sx={{ mt: 0.2 }} /><Typography variant="body2">{h}</Typography></Box>
            ))}
          </Stack>
        </Panel>
      </Grid2>

      <Card sx={{ mt: 2, mb: 5 }}>
        <CardContent>
          <Typography variant="body2" color="text.secondary">
            <b>Wniosek.</b> Backend już liczy to, czego konkurencja nie umie (poprawny TWR, FIFO, wielowalutowość, polski import). Frontend pokazuje z tego ułamek.
            Największy zwrot dadzą ekrany, które <b>tłumaczą wynik</b> (rozbicie, „Jak liczymy", jakość danych) i <b>planują przyszłość</b> (rebalansing, dywidendy, podatek).
            Demo-konto: wartość {f.money(SUMMARY.value)}, TWR {f.pct(SUMMARY.twr)}, XIRR {f.pct(SUMMARY.xirr)} rocznie.
          </Typography>
        </CardContent>
      </Card>

      <Typography variant="h5" sx={{ mb: 1 }}>2. Priorytety: wartość vs nakład</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>Najedź na punkt, kliknij, aby otworzyć mockup. Lewy górny róg = najpierw.</Typography>
      <Card sx={{ mb: 5 }}>
        <CardContent>
          <Box sx={{ display: 'grid', gridTemplateColumns: '40px repeat(3, 1fr)', gridTemplateRows: 'repeat(3, minmax(110px, auto)) 30px', gap: 1 }}>
            {['Wysoka', 'Średnia', 'Niska'].map((lbl, row) => (
              <Box key={lbl} sx={{ gridColumn: 1, gridRow: row + 1, writingMode: 'vertical-rl', transform: 'rotate(180deg)', textAlign: 'center', fontSize: 12, color: 'text.secondary' }}>{lbl} wartość</Box>
            ))}
            {[0, 1, 2].map((row) =>
              [0, 1, 2].map((col) => {
                const items = MOCKUPS.filter((m) => quad(m).x === col && quad(m).y === row);
                const good = row === 0 && col < 2;
                return (
                  <Box key={`${row}-${col}`} sx={{ gridColumn: col + 2, gridRow: row + 1, borderRadius: 2, p: 1, bgcolor: good ? alpha(t.palette.success.main, 0.1) : alpha(t.palette.text.primary, 0.03), display: 'flex', flexWrap: 'wrap', gap: 0.5, alignContent: 'flex-start' }}>
                    {items.map((m) => (
                      <Tooltip key={m.path} title={m.short}>
                        <Chip component={RouterLink} to={`/labs/${m.path}`} clickable label={m.title} size="small" color={good ? 'success' : 'default'} variant={good ? 'filled' : 'outlined'} />
                      </Tooltip>
                    ))}
                  </Box>
                );
              })
            )}
            {['Mały nakład', 'Średni nakład', 'Duży nakład'].map((lbl, i) => (
              <Box key={lbl} sx={{ gridColumn: i + 2, gridRow: 4, textAlign: 'center', fontSize: 12, color: 'text.secondary' }}>{lbl}</Box>
            ))}
          </Box>
        </CardContent>
      </Card>

      <Typography variant="h5" sx={{ mb: 2 }}>3. Galeria mockupów</Typography>
      {CATEGORIES.map((c) => (
        <Box key={c} sx={{ mb: 4 }}>
          <Typography variant="overline" color="text.secondary">{c}</Typography>
          <Grid2 cols={{ xs: 1, sm: 2, xl: 3 }}>
            {MOCKUPS.filter((m) => m.category === c).map((m) => (
              <Card key={m.path} sx={{ height: '100%' }}>
                <CardActionArea component={RouterLink} to={`/labs/${m.path}`} sx={{ height: '100%', alignItems: 'flex-start' }}>
                  <CardContent>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
                      <Typography variant="h6">{m.title}</Typography>
                      <Stack direction="row" spacing={0.5}>
                        <Chip size="small" label={'★'.repeat(m.value)} title="Wartość dla użytkownika" />
                        <Chip size="small" variant="outlined" label={m.effort} title="Nakład (S/M/L)" />
                      </Stack>
                    </Box>
                    <Typography variant="body2" sx={{ mt: 1 }}>{m.short}</Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>
                      <b>Problem:</b> {m.problem}
                    </Typography>
                  </CardContent>
                </CardActionArea>
              </Card>
            ))}
          </Grid2>
        </Box>
      ))}
    </Box>
  );
}
