import { useMemo, useState } from 'react';
import { Box, Chip, FormControlLabel, Slider, Switch, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography, useTheme } from '@mui/material';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useFmt } from '../LabsContext';
import { Grid2, IdeaNote, Kpi, PageHeader, Panel } from '../ui';

// Illustrative holdings and parameters — presentation only, not an offer.
const HOLD = [
  { series: 'EDO0433', type: 'EDO', bought: '2023-03-15', amount: 20000, maturity: 2033, rate: 6.95 },
  { series: 'EDO0434', type: 'EDO', bought: '2024-04-02', amount: 16000, maturity: 2034, rate: 7.25 },
  { series: 'COI0527', type: 'COI', bought: '2023-05-10', amount: 10000, maturity: 2027, rate: 6.5 },
  { series: 'COI0928', type: 'COI', bought: '2024-09-05', amount: 12000, maturity: 2028, rate: 6.55 },
  { series: 'ROS0230', type: 'ROS', bought: '2024-02-12', amount: 8000, maturity: 2030, rate: 6.75 },
  { series: 'TOS0827', type: 'TOS', bought: '2024-08-01', amount: 6000, maturity: 2027, rate: 6.6 },
];
const TYPES = [
  { id: 'OTS', label: 'OTS 3 mies.', years: 0.25, first: 3.0, margin: null as number | null, cap: true, fixed: true },
  { id: 'TOS', label: 'TOS 3 lata, stałe', years: 3, first: 5.95, margin: null, cap: true, fixed: true },
  { id: 'COI', label: 'COI 4 lata, inflacja + marża', years: 4, first: 6.3, margin: 1.5, cap: false, fixed: false },
  { id: 'EDO', label: 'EDO 10 lat, inflacja + marża', years: 10, first: 6.55, margin: 2.0, cap: true, fixed: false },
];

export default function BondsPage() {
  const t = useTheme();
  const f = useFmt();
  const [amount, setAmount] = useState(20000);
  const [infl, setInfl] = useState(3.5);
  const [horizon, setHorizon] = useState(10);
  const [ike, setIke] = useState(false);

  const ladder = useMemo(() => {
    const years = Array.from({ length: 12 }, (_, i) => 2026 + i);
    return years.map((y) => {
      const row: Record<string, number | string> = { year: String(y) };
      for (const h of HOLD) {
        if (h.maturity === y) {
          const n = y - Number(h.bought.slice(0, 4));
          row[h.type] = ((row[h.type] as number) ?? 0) + (h.type === 'COI' ? h.amount : h.amount * Math.pow(1 + h.rate / 100, n));
        }
      }
      if (y > 2026) {
        for (const h of HOLD.filter((x) => x.type === 'COI' && x.maturity >= y)) row['Odsetki COI'] = ((row['Odsetki COI'] as number) ?? 0) + h.amount * (h.rate / 100) * 0.81;
      }
      return row;
    });
  }, []);

  const calc = useMemo(() => {
    const tax = ike ? 0 : 0.19;
    const rows: ((typeof TYPES)[number] & { final: number; real: number; pts: { y: number; v: number }[] })[] = [];
    for (const ty of TYPES) {
      let v = amount;
      let cash = 0;
      const pts = [{ y: 0, v: amount }];
      for (let y = 1; y <= horizon; y++) {
        const r = (y === 1 || ty.fixed ? ty.first : infl + (ty.margin ?? 0)) / 100;
        const interest = v * r;
        if (ty.cap) v += interest;
        else cash += interest * (1 - tax);
        // roll over at maturity (simplified)
        pts.push({ y, v: v + cash - (ty.cap ? (v - amount) * tax : 0) });
      }
      const final = ty.cap ? amount + (v - amount) * (1 - tax) : amount + cash;
      const real = final / Math.pow(1 + infl / 100, horizon);
      rows.push({ ...ty, final, real, pts });
    }
    const chart = Array.from({ length: horizon + 1 }, (_, y) => Object.fromEntries([['y', y], ...rows.map((r) => [r.id, r.pts[y].v])]));
    return { rows, chart };
  }, [amount, infl, horizon, ike]);

  const total = HOLD.reduce((s, h) => s + h.amount, 0);
  const colors: Record<string, string> = { EDO: t.palette.primary.main, COI: t.palette.secondary.main, ROS: '#ca8a04', TOS: '#0891b2', OTS: '#db2777', 'Odsetki COI': t.palette.success.main };

  return (
    <Box>
      <PageHeader title="Drabinka obligacji skarbowych" subtitle="Kiedy pieniądze wracają, ile odsetek wpłynie i która seria najlepiej broni się przed inflacją." tags={['Polska nisza', 'obligacje już w backendzie']} />
      <IdeaNote>
        FundTracker już obsługuje serie obligacji i odsetki — czego nie ma żaden zagraniczny tracker. Brakuje widoku <b>przyszłych przepływów</b>: drabinki zapadalności, terminów
        wypłat odsetek COI i kalkulatora „która seria przy jakiej inflacji”. Parametry poniżej są <b>przykładowe</b>; w produkcji pochodzą z feedu serii (jak dziś).
      </IdeaNote>
      <Grid2 cols={{ xs: 2, md: 4 }}>
        <Kpi label="Nominał w obligacjach" value={f.money(total)} />
        <Kpi label="Najbliższy wykup" value="TOS0827" deltaLabel="08.2027 · ~7 200 zł" />
        <Kpi label="Odsetki COI / rok (netto)" value={f.money(HOLD.filter((h) => h.type === 'COI').reduce((s, h) => s + h.amount * h.rate / 100 * 0.81, 0))} />
        <Kpi label="Średnie oprocentowanie" value={`${(HOLD.reduce((s, h) => s + h.rate * h.amount, 0) / total).toFixed(2).replace('.', ',')}%`} />
      </Grid2>
      <Box sx={{ mt: 2 }}>
        <Grid2 cols={{ xs: 1, lg: 2 }}>
          <Panel title="Drabinka zapadalności" subtitle="Kwoty wykupu (z kapitalizacją) i wypłaty odsetek w latach">
            <Box sx={{ height: 300 }}>
              <ResponsiveContainer>
                <BarChart data={ladder}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={t.palette.divider} />
                  <XAxis dataKey="year" fontSize={12} stroke={t.palette.text.secondary} />
                  <YAxis tickFormatter={(v: number) => f.compact(v)} width={55} fontSize={12} stroke={t.palette.text.secondary} />
                  <Tooltip formatter={(v) => f.money(Number(v))} />
                  <Legend />
                  {['EDO', 'COI', 'ROS', 'TOS', 'Odsetki COI'].map((k) => <Bar key={k} dataKey={k} stackId="a" fill={colors[k]} isAnimationActive={false} />)}
                </BarChart>
              </ResponsiveContainer>
            </Box>
          </Panel>
          <Panel title="Posiadane serie">
            <Table size="small">
              <TableHead><TableRow><TableCell>Seria</TableCell><TableCell>Zakup</TableCell><TableCell align="right">Nominał</TableCell><TableCell align="right">Oproc.</TableCell><TableCell>Wykup</TableCell></TableRow></TableHead>
              <TableBody>
                {HOLD.map((h) => (
                  <TableRow key={h.series}>
                    <TableCell><Chip size="small" label={h.series} sx={{ bgcolor: colors[h.type], color: '#fff', fontWeight: 700 }} /></TableCell>
                    <TableCell>{h.bought.split('-').reverse().join('.')}</TableCell>
                    <TableCell align="right">{f.money(h.amount)}</TableCell>
                    <TableCell align="right">{h.rate.toFixed(2).replace('.', ',')}%</TableCell>
                    <TableCell>{h.maturity}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Panel>
        </Grid2>
      </Box>
      <Box sx={{ mt: 2 }}>
        <Panel title="Kalkulator: która seria przy jakiej inflacji?" subtitle="Uproszczenie: OTS/TOS rolowane po wykupie, brak opłat za wcześniejszy wykup">
          <Grid2 cols={{ xs: 1, lg: 3 }}>
            <Box>
              <TextField size="small" label="Kwota (zł)" type="number" value={amount} onChange={(e) => setAmount(Number(e.target.value) || 0)} fullWidth sx={{ mb: 2 }} />
              <Typography variant="body2">Średnia inflacja: {infl.toFixed(1)}%</Typography>
              <Slider size="small" value={infl} min={0} max={12} step={0.5} onChange={(_, v) => setInfl(v as number)} />
              <Typography variant="body2">Horyzont: {horizon} lat</Typography>
              <Slider size="small" value={horizon} min={1} max={10} onChange={(_, v) => setHorizon(v as number)} />
              <FormControlLabel control={<Switch checked={ike} onChange={(e) => setIke(e.target.checked)} />} label="W ramach IKE (bez podatku Belki)" />
            </Box>
            <Box sx={{ gridColumn: { lg: 'span 2' } }}>
              <Box sx={{ height: 220 }}>
                <ResponsiveContainer>
                  <LineChart data={calc.chart}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={t.palette.divider} />
                    <XAxis dataKey="y" fontSize={12} stroke={t.palette.text.secondary} tickFormatter={(v: number) => `${v} r.`} />
                    <YAxis tickFormatter={(v: number) => f.compact(v)} width={55} fontSize={12} stroke={t.palette.text.secondary} domain={['auto', 'auto']} />
                    <Tooltip formatter={(v) => f.money(Number(v), { raw: true })} />
                    <Legend />
                    {TYPES.map((ty) => <Line key={ty.id} dataKey={ty.id} stroke={colors[ty.id]} dot={false} strokeWidth={2} isAnimationActive={false} />)}
                  </LineChart>
                </ResponsiveContainer>
              </Box>
              <Table size="small">
                <TableHead><TableRow><TableCell>Seria</TableCell><TableCell align="right">Na koniec (netto)</TableCell><TableCell align="right">Realnie (dzisiejsze zł)</TableCell></TableRow></TableHead>
                <TableBody>
                  {[...calc.rows].sort((a, b) => b.final - a.final).map((r, i) => (
                    <TableRow key={r.id}>
                      <TableCell>{i === 0 && '🥇 '}{r.label}</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 700 }}>{f.money(r.final, { raw: true })}</TableCell>
                      <TableCell align="right" sx={{ color: r.real >= amount ? 'success.main' : 'error.main' }}>{f.money(r.real, { raw: true })}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          </Grid2>
        </Panel>
      </Box>
    </Box>
  );
}
