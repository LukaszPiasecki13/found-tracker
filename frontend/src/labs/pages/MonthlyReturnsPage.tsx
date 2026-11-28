import { useMemo, useState } from 'react';
import { Box, Card, CardContent, MenuItem, Select, Table, TableBody, TableCell, TableHead, TableRow, Tooltip, Typography, useTheme } from '@mui/material';
import { ACCOUNT_SERIES, BENCHMARKS, DAYS, PORTFOLIOS, PORTFOLIO_SERIES, monthlyReturns } from '../mock/data';
import { MONTHS_PL, useFmt } from '../LabsContext';
import { Grid2, IdeaNote, Kpi, PageHeader, heatColor } from '../ui';

export default function MonthlyReturnsPage() {
  const t = useTheme();
  const f = useFmt();
  const dark = t.palette.mode === 'dark';
  const [scope, setScope] = useState('all');
  const [bench, setBench] = useState('wig20tr');

  const { grid, years, stats, benchYear } = useMemo(() => {
    const series = scope === 'all' ? ACCOUNT_SERIES : PORTFOLIO_SERIES[scope];
    const mr = monthlyReturns(series);
    const b = BENCHMARKS.find((x) => x.id === bench)!;
    const bs = b.series.map((v, i) => ({ date: DAYS[i], index: v, value: 0, netDeposits: 0, profit: 0, twr: 0, drawdown: 0 }));
    const bmr = monthlyReturns(bs);
    const years = [...new Set(mr.map((m) => m.year))];
    const grid: Record<number, Record<number, number>> = {};
    for (const m of mr) (grid[m.year] ??= {})[m.month] = m.ret;
    const benchYear: Record<number, number> = {};
    for (const y of years) benchYear[y] = (bmr.filter((m) => m.year === y).reduce((p, m) => p * (1 + m.ret / 100), 1) - 1) * 100;
    const sorted = [...mr].sort((a, b) => a.ret - b.ret);
    let streak = 0;
    let best = 0;
    for (const m of mr) {
      streak = m.ret > 0 ? streak + 1 : 0;
      best = Math.max(best, streak);
    }
    return {
      grid, years, benchYear,
      stats: {
        best: sorted[sorted.length - 1], worst: sorted[0],
        positive: (mr.filter((m) => m.ret > 0).length / mr.length) * 100, streak: best,
      },
    };
  }, [scope, bench]);

  const yearRet = (y: number) => (Object.values(grid[y]).reduce((p, r) => p * (1 + r / 100), 1) - 1) * 100;

  return (
    <Box>
      <PageHeader
        title="Kalendarz stóp zwrotu"
        subtitle="Miesięczny TWR jako mapa ciepła, z wynikiem rocznym i porównaniem do benchmarku."
        tags={['Wizualizacja', 'HeatmapGrid z analizy §6.4']}
        actions={
          <>
            <Select size="small" value={scope} onChange={(e) => setScope(e.target.value)}>
              <MenuItem value="all">Całe konto</MenuItem>
              {PORTFOLIOS.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
            </Select>
            <Select size="small" value={bench} onChange={(e) => setBench(e.target.value)}>
              {BENCHMARKS.map((b) => <MenuItem key={b.id} value={b.id}>vs {b.name}</MenuItem>)}
            </Select>
          </>
        }
      />
      <IdeaNote>
        Klasyczny widok z raportów funduszy, którego brakuje w polskich trackerach. Pokazuje sezonowość, serie strat i to, czy portfel bije benchmark <b>w każdym roku</b>,
        a nie tylko łącznie. Recharts nie ma heatmapy, więc to zwykła siatka — tani w implementacji komponent.
      </IdeaNote>
      <Grid2 cols={{ xs: 2, md: 4 }}>
        <Kpi label="Najlepszy miesiąc" value={f.pct(stats.best.ret)} deltaLabel={`${MONTHS_PL[stats.best.month - 1]} ${stats.best.year}`} />
        <Kpi label="Najgorszy miesiąc" value={f.pct(stats.worst.ret)} deltaLabel={`${MONTHS_PL[stats.worst.month - 1]} ${stats.worst.year}`} />
        <Kpi label="Miesiące na plus" value={`${stats.positive.toFixed(0)}%`} />
        <Kpi label="Najdłuższa seria wzrostów" value={`${stats.streak} mies.`} />
      </Grid2>
      <Card sx={{ mt: 2 }}>
        <CardContent sx={{ overflowX: 'auto' }}>
          <Table size="small" sx={{ minWidth: 900, '& td, & th': { border: 0, p: 0.5, textAlign: 'center' } }}>
            <TableHead>
              <TableRow>
                <TableCell />
                {MONTHS_PL.map((m) => <TableCell key={m}><Typography variant="caption" color="text.secondary">{m}</Typography></TableCell>)}
                <TableCell><Typography variant="caption" sx={{ fontWeight: 700 }}>Rok</Typography></TableCell>
                <TableCell><Typography variant="caption" color="text.secondary">Benchmark</Typography></TableCell>
                <TableCell><Typography variant="caption" color="text.secondary">Różnica</Typography></TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {years.map((y) => {
                const yr = yearRet(y);
                const diff = yr - benchYear[y];
                return (
                  <TableRow key={y}>
                    <TableCell><Typography sx={{ fontWeight: 700 }}>{y}</Typography></TableCell>
                    {MONTHS_PL.map((_, mi) => {
                      const v = grid[y][mi + 1];
                      return (
                        <TableCell key={mi}>
                          {v == null ? (
                            <Box sx={{ height: 44, borderRadius: 1.5, border: 1, borderColor: 'divider', borderStyle: 'dashed' }} />
                          ) : (
                            <Tooltip title={`${MONTHS_PL[mi]} ${y}: ${f.pct(v)}`}>
                              <Box sx={{ height: 44, borderRadius: 1.5, bgcolor: heatColor(v, 6, dark), display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                                {v.toFixed(1).replace('.', ',')}
                              </Box>
                            </Tooltip>
                          )}
                        </TableCell>
                      );
                    })}
                    <TableCell>
                      <Box sx={{ height: 44, borderRadius: 1.5, bgcolor: heatColor(yr, 25, dark), display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, px: 1 }}>{f.pct(yr, 1)}</Box>
                    </TableCell>
                    <TableCell><Typography variant="body2" color="text.secondary">{f.pct(benchYear[y], 1)}</Typography></TableCell>
                    <TableCell><Typography variant="body2" sx={{ fontWeight: 700, color: diff >= 0 ? 'success.main' : 'error.main' }}>{diff >= 0 ? '▲' : '▼'} {f.pct(diff, 1)}</Typography></TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </Box>
  );
}
