import { useMemo, useState } from 'react';
import { Box, Card, CardContent, ToggleButton, ToggleButtonGroup, Tooltip as MuiTooltip, Typography, useTheme } from '@mui/material';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis, LabelList } from 'recharts';
import {
  ACCOUNT_SERIES, BENCHMARKS, DAYS, PORTFOLIOS, PORTFOLIO_SERIES, POSITIONS, assetDailyReturns, correlation, dailyReturns, mean, sliceByRange, stdev, thin,
} from '../mock/data';
import { fmtDate, useFmt } from '../LabsContext';
import { Grid2, IdeaNote, Kpi, PageHeader, Panel } from '../ui';

const RF = 0.05;

function stats(idx: number[], bench?: number[]) {
  const s = idx.map((v) => ({ index: v }));
  const r = dailyReturns(s);
  const vol = stdev(r) * Math.sqrt(252);
  const ann = Math.pow(idx[idx.length - 1] / idx[0], 252 / r.length) - 1;
  const down = r.filter((x) => x < 0);
  const dd = Math.sqrt(down.reduce((a, x) => a + x * x, 0) / r.length) * Math.sqrt(252);
  const sorted = [...r].sort((a, b) => a - b);
  let beta = NaN;
  if (bench) {
    const rb = dailyReturns(bench.map((v) => ({ index: v })));
    const mb = mean(rb);
    const mr = mean(r);
    let cov = 0;
    let vb = 0;
    for (let i = 0; i < r.length; i++) {
      cov += (r[i] - mr) * (rb[i] - mb);
      vb += (rb[i] - mb) ** 2;
    }
    beta = cov / vb;
  }
  return { vol: vol * 100, ann: ann * 100, sharpe: (ann - RF) / vol, sortino: (ann - RF) / dd, var95: sorted[Math.floor(sorted.length * 0.05)] * 100, beta };
}

export default function RiskPage() {
  const t = useTheme();
  const f = useFmt();
  const dark = t.palette.mode === 'dark';
  const [range, setRange] = useState('1Y');

  const acc = useMemo(() => {
    const s = sliceByRange(ACCOUNT_SERIES, range);
    const i0 = DAYS.indexOf(s[0].date);
    const bench = BENCHMARKS[0].series.slice(i0);
    let peak = 0;
    const under = s.map((p) => {
      peak = Math.max(peak, p.index);
      return { date: p.date, dd: (p.index / peak - 1) * 100 };
    });
    return { st: stats(s.map((p) => p.index), bench), under: thin(under), maxDd: Math.min(...under.map((u) => u.dd)) };
  }, [range]);

  const scatter = useMemo(() => {
    const n = range === 'MAX' ? DAYS.length : range === '3Y' ? 756 : 252;
    const pts = PORTFOLIOS.map((p) => {
      const st = stats(PORTFOLIO_SERIES[p.id].slice(-n).map((x) => x.index));
      return { name: p.name.split('—')[1]?.trim() ?? p.name, x: st.vol, y: st.ann, kind: 'Portfel' };
    });
    const b = BENCHMARKS.map((b) => {
      const st = stats(b.series.slice(-n));
      return { name: b.name, x: st.vol, y: st.ann, kind: 'Benchmark' };
    });
    const a = stats(ACCOUNT_SERIES.slice(-n).map((x) => x.index));
    return { pts, b, acc: [{ name: 'Całe konto', x: a.vol, y: a.ann }] };
  }, [range]);

  const tickers = useMemo(() => [...new Set(POSITIONS.filter((p) => p.cls !== 'Obligacje').map((p) => p.ticker))].slice(0, 12), []);
  const corr = useMemo(() => {
    const r = Object.fromEntries(tickers.map((tk) => [tk, assetDailyReturns(tk, 252)]));
    return tickers.map((a) => tickers.map((b) => correlation(r[a], r[b])));
  }, [tickers]);

  return (
    <Box>
      <PageHeader
        title="Ryzyko i statystyki"
        subtitle="Zmienność, Sharpe, Sortino, beta, VaR — i wykres „pod wodą”, który pokazuje, jak długo trwało odrabianie strat."
        tags={['Analityka']}
        actions={
          <ToggleButtonGroup size="small" exclusive value={range} onChange={(_, v) => v && setRange(v)}>
            {['1Y', '3Y', 'MAX'].map((r) => <ToggleButton key={r} value={r}>{r}</ToggleButton>)}
          </ToggleButtonGroup>
        }
      />
      <IdeaNote>
        Sama stopa zwrotu nie mówi, <b>jakim kosztem</b> ją osiągnięto. Mapa ryzyko/zwrot od razu pokazuje, czy portfel akcji USA „zasłużył” na swoją zmienność, a macierz korelacji — czy dywersyfikacja jest prawdziwa. Liczone z dziennych snapshotów, które backend już ma.
      </IdeaNote>
      <Grid2 cols={{ xs: 2, md: 3, xl: 6 }}>
        <Kpi label="Zmienność roczna" value={`${acc.st.vol.toFixed(1)}%`} />
        <Kpi label="Wskaźnik Sharpe’a" value={acc.st.sharpe.toFixed(2)} deltaLabel={`rf = ${RF * 100}%`} />
        <Kpi label="Wskaźnik Sortino" value={acc.st.sortino.toFixed(2)} />
        <Kpi label="Beta vs WIG20 TR" value={acc.st.beta.toFixed(2)} />
        <Kpi label="Max drawdown" value={f.pct(acc.maxDd, 1)} />
        <Kpi label="VaR 95% (1 dzień)" value={f.pct(acc.st.var95)} deltaLabel="historyczny" />
      </Grid2>
      <Box sx={{ mt: 2 }}>
        <Grid2 cols={{ xs: 1, lg: 2 }}>
          <Panel title="Wykres „pod wodą”" subtitle="Odległość od poprzedniego szczytu (TWR)">
            <Box sx={{ height: 280 }}>
              <ResponsiveContainer>
                <AreaChart data={acc.under}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={t.palette.divider} />
                  <XAxis dataKey="date" tickFormatter={(d: string) => d.slice(2, 7)} minTickGap={40} fontSize={12} stroke={t.palette.text.secondary} />
                  <YAxis tickFormatter={(v: number) => `${v.toFixed(0)}%`} fontSize={12} stroke={t.palette.text.secondary} width={45} />
                  <Tooltip labelFormatter={(d) => fmtDate(String(d))} formatter={(v) => f.pct(Number(v))} />
                  <Area dataKey="dd" name="Drawdown" stroke={t.palette.error.main} fill={t.palette.error.main} fillOpacity={0.25} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </Box>
          </Panel>
          <Panel title="Mapa ryzyko / zwrot" subtitle="Oś X: zmienność roczna · oś Y: zwrot roczny">
            <Box sx={{ height: 280 }}>
              <ResponsiveContainer>
                <ScatterChart margin={{ top: 10, right: 30, bottom: 10 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={t.palette.divider} />
                  <XAxis type="number" dataKey="x" unit="%" fontSize={12} stroke={t.palette.text.secondary} domain={[0, 'auto']} />
                  <YAxis type="number" dataKey="y" unit="%" fontSize={12} stroke={t.palette.text.secondary} width={45} />
                  <ZAxis range={[120, 120]} />
                  <Tooltip formatter={(v) => `${Number(v).toFixed(1)}%`} />
                  <Scatter name="Portfele" data={scatter.pts} fill={t.palette.primary.main}><LabelList dataKey="name" position="top" fontSize={11} /></Scatter>
                  <Scatter name="Benchmarki" data={scatter.b} fill={t.palette.secondary.main} shape="diamond"><LabelList dataKey="name" position="bottom" fontSize={11} /></Scatter>
                  <Scatter name="Konto" data={scatter.acc} fill={t.palette.warning.main} shape="star"><LabelList dataKey="name" position="right" fontSize={11} /></Scatter>
                </ScatterChart>
              </ResponsiveContainer>
            </Box>
          </Panel>
        </Grid2>
      </Box>
      <Card sx={{ mt: 2 }}>
        <CardContent sx={{ overflowX: 'auto' }}>
          <Typography variant="h6">Macierz korelacji pozycji (12 mies.)</Typography>
          <Typography variant="caption" color="text.secondary">Wysoka korelacja = pozycje ruszają się razem → mniejsza realna dywersyfikacja.</Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: `60px repeat(${tickers.length}, minmax(44px, 1fr))`, gap: 0.5, mt: 2, minWidth: 700 }}>
            <Box />
            {tickers.map((tk) => <Typography key={tk} variant="caption" sx={{ textAlign: 'center', fontWeight: 700 }}>{tk}</Typography>)}
            {tickers.map((a, i) => (
              <Box key={a} sx={{ display: 'contents' }}>
                <Typography variant="caption" sx={{ fontWeight: 700, alignSelf: 'center' }}>{a}</Typography>
                {tickers.map((b, j) => {
                  const c = corr[i][j];
                  const alpha = Math.abs(c);
                  const bg = c >= 0 ? `rgba(${dark ? '45,212,191' : '10,122,111'}, ${alpha * 0.85})` : `rgba(220,38,38, ${alpha * 0.85})`;
                  return (
                    <MuiTooltip key={b} title={`${a} × ${b}: ${c.toFixed(2)}`}>
                      <Box sx={{ height: 36, borderRadius: 1, bgcolor: bg, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, color: alpha > 0.55 ? '#fff' : 'text.primary' }}>{c.toFixed(2)}</Box>
                    </MuiTooltip>
                  );
                })}
              </Box>
            ))}
          </Box>
        </CardContent>
      </Card>
    </Box>
  );
}
