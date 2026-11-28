import { useMemo } from 'react';
import { Box, Chip, Stack, Table, TableBody, TableCell, TableHead, TableRow, Tooltip as MuiTooltip, Typography, useTheme } from '@mui/material';
import { Bar, BarChart, CartesianGrid, Cell, Legend, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { DAYS, FX, OPERATIONS, POSITIONS, assetByTicker, dayIndex, fxNow } from '../mock/data';
import { MONTHS_PL, useFmt } from '../LabsContext';
import { Grid2, IdeaNote, Kpi, PageHeader, Panel } from '../ui';

export default function DividendsPage() {
  const t = useTheme();
  const f = useFmt();

  const d = useMemo(() => {
    const received = OPERATIONS.filter((o) => o.type === 'dividend').map((o) => ({ ...o, pln: o.amount * FX[o.ccy][dayIndex[o.date]] }));
    const byMonth = new Map<string, number>();
    for (const r of received) byMonth.set(r.date.slice(0, 7), (byMonth.get(r.date.slice(0, 7)) ?? 0) + r.pln);
    const ttmFrom = '2025-11-28';
    const ttm = received.filter((r) => r.date >= ttmFrom).reduce((s, r) => s + r.pln, 0);
    // forecast next 12 months: last regular DPS × frequency × current shares
    const forecast: { month: string; ticker: string; pln: number }[] = [];
    for (let i = 0; i < 12; i++) {
      const y = 2026 + Math.floor((10 + i + 1) / 12);
      const m = ((10 + i + 1) % 12) + 1;
      const key = `${y}-${String(m).padStart(2, '0')}`;
      for (const p of POSITIONS) {
        const a = assetByTicker[p.ticker];
        if (!a.dps || !a.divMonths?.includes(m)) continue;
        forecast.push({ month: key, ticker: p.ticker, pln: ((p.qty * a.dps) / a.divMonths.length) * 0.81 * fxNow(a.ccy) * (1 + 0.04) });
      }
    }
    const months: { key: string; label: string; received?: number; forecast?: number }[] = [];
    for (let i = 23; i >= 0; i--) {
      const dt = new Date(Date.UTC(2026, 10 - i, 1));
      const key = dt.toISOString().slice(0, 7);
      months.push({ key, label: `${MONTHS_PL[dt.getUTCMonth()]} ${String(dt.getUTCFullYear()).slice(2)}`, received: byMonth.get(key) ?? 0 });
    }
    const fByMonth = new Map<string, number>();
    for (const x of forecast) fByMonth.set(x.month, (fByMonth.get(x.month) ?? 0) + x.pln);
    for (const [key, v] of [...fByMonth.entries()].sort()) {
      const [y, m] = key.split('-').map(Number);
      months.push({ key, label: `${MONTHS_PL[m - 1]} ${String(y).slice(2)}`, forecast: v });
    }
    for (let i = 0; i < 12; i++) {
      const y = 2026 + Math.floor((11 + i) / 12);
      const m = ((10 + i + 1) % 12) + 1;
      const key = `${y}-${String(m).padStart(2, '0')}`;
      if (!months.find((x) => x.key === key)) months.push({ key, label: `${MONTHS_PL[m - 1]} ${String(y).slice(2)}`, forecast: 0 });
    }
    months.sort((a, b) => a.key.localeCompare(b.key));
    const yearly = [2023, 2024, 2025, 2026].map((y) => ({ y: String(y), v: received.filter((r) => r.date.startsWith(String(y))).reduce((s, r) => s + r.pln, 0) }));
    const n = DAYS.length - 1;
    const rows = POSITIONS.filter((p) => assetByTicker[p.ticker].dps).map((p) => {
      const a = assetByTicker[p.ticker];
      const yieldTtm = (a.dps! / p.price) * 100;
      const yoc = (a.dps! / p.avgCost) * 100;
      const next = forecast.find((x) => x.ticker === p.ticker);
      return { p, yieldTtm, yoc, next, annual: p.qty * a.dps! * 0.81 * FX[a.ccy][n] };
    }).sort((a, b) => b.annual - a.annual);
    return { months, ttm, forecastSum: forecast.reduce((s, x) => s + x.pln, 0), forecast, yearly, rows };
  }, []);

  const cost = POSITIONS.reduce((s, p) => s + p.costPLN, 0);

  return (
    <Box>
      <PageHeader title="Dywidendy: kalendarz i prognoza" subtitle="Co wpłynęło, co wpłynie i ile realnie dają Twoje spółki — z jawnym oznaczeniem „szacunek”." tags={['Dochód', 'analiza §4.9']} />
      <IdeaNote>
        Analiza końcowa (§4.9) ma gotowe wzory: DPS TTM, stopa TTM, YoC i 3-poziomową prognozę. Brakuje tylko ekranu. Inwestorzy dywidendowi to duża grupa użytkowników,
        a myfund trzyma „dywidendy w czasie” w płatnym planie Pro — <b>tu może być za darmo</b>.
      </IdeaNote>
      <Grid2 cols={{ xs: 2, md: 4 }}>
        <Kpi label="Ostatnie 12 mies. (netto)" value={f.money(d.ttm)} />
        <Kpi label="Prognoza 12 mies." value={f.money(d.forecastSum)} delta={(d.forecastSum / d.ttm - 1) * 100} deltaLabel="vs TTM · szacunek" />
        <Kpi label="Średnio miesięcznie" value={f.money(d.forecastSum / 12)} deltaLabel="„pensja” z dywidend" />
        <Kpi label="Stopa od kosztu (YoC)" value={`${((d.forecastSum / cost) * 100).toFixed(2).replace('.', ',')}%`} />
      </Grid2>
      <Box sx={{ mt: 2 }}>
        <Panel title="Dywidendy miesięcznie" subtitle="24 mies. wstecz + 12 mies. prognozy (jaśniejsze słupki)">
          <Box sx={{ height: 300 }}>
            <ResponsiveContainer>
              <BarChart data={d.months}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={t.palette.divider} />
                <XAxis dataKey="label" fontSize={11} stroke={t.palette.text.secondary} interval={2} />
                <YAxis tickFormatter={(v: number) => f.compact(v)} width={50} fontSize={12} stroke={t.palette.text.secondary} />
                <Tooltip formatter={(v, n) => [f.money(Number(v)), String(n)]} />
                <Legend />
                <ReferenceLine x="lis 26" stroke={t.palette.text.secondary} strokeDasharray="3 3" label={{ value: 'dziś', fontSize: 11, fill: t.palette.text.secondary }} />
                <Bar dataKey="received" name="Otrzymane" fill={t.palette.success.main} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="forecast" name="Prognoza (szacunek)" fill={t.palette.success.main} fillOpacity={0.35} stroke={t.palette.success.main} strokeDasharray="3 2" radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </Box>
        </Panel>
      </Box>
      <Box sx={{ mt: 2 }}>
        <Grid2 cols={{ xs: 1, lg: 3 }}>
          <Box sx={{ gridColumn: { lg: 'span 2' } }}>
            <Panel title="Kalendarz na 12 miesięcy" subtitle="Kto i kiedy zapłaci (daty = zeszłoroczne + 1 rok)">
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, 1fr)', sm: 'repeat(3, 1fr)', md: 'repeat(4, 1fr)' }, gap: 1 }}>
                {Array.from({ length: 12 }, (_, i) => {
                    const y = 2026 + Math.floor((11 + i) / 12);
                    const m = ((10 + i + 1) % 12) + 1;
                    const key = `${y}-${String(m).padStart(2, '0')}`;
                    const items = d.forecast.filter((x) => x.month === key);
                    const sum = items.reduce((s, x) => s + x.pln, 0);
                    return (
                      <Box key={key} sx={{ p: 1.5, borderRadius: 2, border: 1, borderColor: 'divider', minHeight: 96 }}>
                        <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                          <Typography variant="caption" sx={{ fontWeight: 700, textTransform: 'uppercase' }}>{MONTHS_PL[m - 1]} {y}</Typography>
                          <Typography variant="caption" color="success.main" sx={{ fontWeight: 700 }}>{sum ? f.money(sum) : ''}</Typography>
                        </Box>
                        <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 0.5, mt: 1 }}>
                          {items.map((x) => (
                            <MuiTooltip key={x.ticker} title={`${assetByTicker[x.ticker].name}: ~${f.money(x.pln)} netto`}>
                              <Chip size="small" label={x.ticker} color="success" variant="outlined" />
                            </MuiTooltip>
                          ))}
                        </Stack>
                      </Box>
                    );
                  })}
              </Box>
            </Panel>
          </Box>
          <Panel title="Dochód roczny">
            <Box sx={{ height: 260 }}>
              <ResponsiveContainer>
                <BarChart data={d.yearly}>
                  <XAxis dataKey="y" fontSize={12} stroke={t.palette.text.secondary} />
                  <YAxis hide />
                  <Tooltip formatter={(v) => f.money(Number(v))} />
                  <Bar dataKey="v" radius={[6, 6, 0, 0]} isAnimationActive={false} label={{ position: 'top', fontSize: 11, formatter: (v: unknown) => f.compact(Number(v)) }}>
                    {d.yearly.map((_, i) => <Cell key={i} fill={t.palette.success.main} fillOpacity={0.4 + i * 0.2} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </Box>
          </Panel>
        </Grid2>
      </Box>
      <Box sx={{ mt: 2 }}>
        <Panel title="Spółki dywidendowe" subtitle="Stopa TTM = DPS / cena · YoC = DPS / średni koszt (rośnie z ceną — to nie miara zwrotu)">
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead><TableRow><TableCell>Walor</TableCell><TableCell align="right">Stopa TTM</TableCell><TableCell align="right">YoC</TableCell><TableCell align="right">Roczny dochód netto</TableCell><TableCell align="right">Otrzymane łącznie</TableCell><TableCell>Następna wypłata</TableCell></TableRow></TableHead>
              <TableBody>
                {d.rows.map((r) => (
                  <TableRow key={r.p.portfolioId + r.p.ticker}>
                    <TableCell><b>{r.p.ticker}</b> <Typography component="span" variant="caption" color="text.secondary">{r.p.name}</Typography></TableCell>
                    <TableCell align="right">{r.yieldTtm.toFixed(2).replace('.', ',')}%</TableCell>
                    <TableCell align="right">{r.yoc.toFixed(2).replace('.', ',')}%</TableCell>
                    <TableCell align="right">{f.money(r.annual)}</TableCell>
                    <TableCell align="right">{f.money(r.p.dividendsPLN)}</TableCell>
                    <TableCell>{r.next ? <Chip size="small" label={`${r.next.month.split('-').reverse().join('.')} · ~${f.money(r.next.pln)}`} /> : '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        </Panel>
      </Box>
    </Box>
  );
}
