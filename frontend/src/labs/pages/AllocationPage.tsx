import { useMemo, useState } from 'react';
import { Box, FormControlLabel, LinearProgress, Stack, Switch, Tab, Tabs, Typography, useTheme } from '@mui/material';
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { PALETTE, PORTFOLIOS, POSITIONS, SUMMARY } from '../mock/data';
import { useFmt } from '../LabsContext';
import { Grid2, IdeaNote, PageHeader, Panel } from '../ui';

type Dim = 'cls' | 'ccy' | 'country' | 'sector' | 'broker';
const DIMS: [Dim, string][] = [['cls', 'Klasa'], ['ccy', 'Waluta'], ['country', 'Kraj'], ['sector', 'Sektor'], ['broker', 'Broker']];

// Mock ETF composition (approximate, presentation only).
const ETF_LOOK: Record<string, { country: Record<string, number>; sector: Record<string, number>; ccy: Record<string, number>; top: Record<string, number> }> = {
  VWCE: {
    country: { USA: 0.62, Japonia: 0.06, 'Wielka Brytania': 0.04, Chiny: 0.03, Kanada: 0.03, Francja: 0.03, Inne: 0.19 },
    sector: { Technologia: 0.26, Finanse: 0.16, 'Dobra cykliczne': 0.11, Przemysł: 0.11, 'Ochrona zdrowia': 0.1, Inne: 0.26 },
    ccy: { USD: 0.64, JPY: 0.06, EUR: 0.08, GBP: 0.04, Inne: 0.18 },
    top: { AAPL: 0.042, MSFT: 0.039, NVDA: 0.045 },
  },
  EUNL: {
    country: { USA: 0.71, Japonia: 0.06, 'Wielka Brytania': 0.04, Kanada: 0.03, Francja: 0.03, Inne: 0.13 },
    sector: { Technologia: 0.27, Finanse: 0.15, 'Ochrona zdrowia': 0.1, Przemysł: 0.11, 'Dobra cykliczne': 0.1, Inne: 0.27 },
    ccy: { USD: 0.72, EUR: 0.08, JPY: 0.06, GBP: 0.04, Inne: 0.1 },
    top: { AAPL: 0.048, MSFT: 0.044, NVDA: 0.05 },
  },
  SXR8: {
    country: { USA: 1 },
    sector: { Technologia: 0.32, Finanse: 0.13, 'Ochrona zdrowia': 0.1, 'Dobra cykliczne': 0.1, Inne: 0.35 },
    ccy: { USD: 1 },
    top: { AAPL: 0.068, MSFT: 0.064, NVDA: 0.07 },
  },
  IS3N: {
    country: { Chiny: 0.25, Indie: 0.2, Tajwan: 0.18, 'Korea Płd.': 0.11, Brazylia: 0.05, Inne: 0.21 },
    sector: { Technologia: 0.24, Finanse: 0.22, 'Dobra cykliczne': 0.12, Surowce: 0.08, Inne: 0.34 },
    ccy: { CNY: 0.25, INR: 0.2, TWD: 0.18, KRW: 0.11, Inne: 0.26 },
    top: {},
  },
};

export default function AllocationPage() {
  const t = useTheme();
  const f = useFmt();
  const [dim, setDim] = useState<Dim>('country');
  const [look, setLook] = useState(true);

  const rows = useMemo(() => {
    const m = new Map<string, number>();
    const add = (k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);
    for (const p of POSITIONS) {
      const lt = ETF_LOOK[p.ticker];
      if (look && lt && (dim === 'country' || dim === 'sector' || dim === 'ccy')) {
        for (const [k, w] of Object.entries(lt[dim])) add(k, p.valuePLN * w);
        continue;
      }
      const key = dim === 'cls' ? p.cls : dim === 'ccy' ? p.ccy : dim === 'country' ? p.country : dim === 'sector' ? p.sector : PORTFOLIOS.find((x) => x.id === p.portfolioId)!.broker;
      add(key, p.valuePLN);
    }
    add(dim === 'ccy' ? 'PLN' : 'Gotówka', Math.max(SUMMARY.cash, 0));
    const total = [...m.values()].reduce((s, v) => s + v, 0);
    return [...m.entries()].map(([name, v]) => ({ name, v, pct: (v / total) * 100 })).sort((a, b) => b.v - a.v);
  }, [dim, look]);

  const effective = useMemo(() => {
    const out: { ticker: string; direct: number; viaEtf: number }[] = [];
    for (const tk of ['AAPL', 'MSFT', 'NVDA']) {
      const direct = POSITIONS.filter((p) => p.ticker === tk).reduce((s, p) => s + p.valuePLN, 0);
      let via = 0;
      for (const p of POSITIONS) via += p.valuePLN * (ETF_LOOK[p.ticker]?.top[tk] ?? 0);
      out.push({ ticker: tk, direct, viaEtf: via });
    }
    return out;
  }, []);
  const total = SUMMARY.value;

  return (
    <Box>
      <PageHeader title="Ekspozycja i prześwietlenie ETF" subtitle="Gdzie naprawdę są Twoje pieniądze — po klasie, walucie, kraju, sektorze i brokerze; opcjonalnie „przez” skład ETF-ów." tags={['Analityka', 'luka G22']} />
      <IdeaNote>
        ETF w EUR to w 64% dolar amerykański, a „polski” portfel z VWCE to w 60% USA. Bez prześwietlenia (look-through) ekspozycja walutowa i geograficzna jest
        <b> systematycznie źle pokazana</b>. Dane o składzie ETF-ów można pobierać raz w miesiącu z publicznych plików emitentów.
      </IdeaNote>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', mb: 2, gap: 1 }}>
        <Tabs value={dim} onChange={(_, v) => setDim(v)} variant="scrollable">
          {DIMS.map(([k, l]) => <Tab key={k} value={k} label={l} />)}
        </Tabs>
        <FormControlLabel control={<Switch checked={look} onChange={(e) => setLook(e.target.checked)} />} label="Prześwietl ETF-y (look-through)" />
      </Box>
      <Grid2 cols={{ xs: 1, lg: 2 }}>
        <Panel title={`Rozkład: ${DIMS.find((d) => d[0] === dim)![1].toLowerCase()}`} subtitle={look ? 'ETF-y rozłożone na skład' : 'ETF-y liczone jako całość'}>
          <Box sx={{ height: Math.max(260, rows.length * 34) }}>
            <ResponsiveContainer>
              <BarChart data={rows} layout="vertical" margin={{ left: 20, right: 30 }}>
                <XAxis type="number" hide />
                <YAxis type="category" dataKey="name" width={130} stroke={t.palette.text.secondary} fontSize={12} />
                <Tooltip formatter={(v) => `${Number(v).toFixed(1)}%`} />
                <Bar dataKey="pct" radius={[0, 6, 6, 0]} isAnimationActive={false} label={{ position: 'right', formatter: (v: unknown) => `${Number(v).toFixed(1)}%`, fontSize: 12, fill: t.palette.text.primary }}>
                  {rows.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </Box>
        </Panel>
        <Stack spacing={2}>
          <Panel title="Efektywna ekspozycja na spółki" subtitle="Bezpośrednio + przez ETF-y — ukryta koncentracja" sx={{ height: 'auto' }}>
            {effective.map((e) => {
              const d = (e.direct / total) * 100;
              const v = (e.viaEtf / total) * 100;
              return (
                <Box key={e.ticker} sx={{ mb: 2 }}>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                    <Typography sx={{ fontWeight: 700 }}>{e.ticker}</Typography>
                    <Typography sx={{ fontVariantNumeric: 'tabular-nums' }}>{(d + v).toFixed(2)}% · {f.money(e.direct + e.viaEtf)}</Typography>
                  </Box>
                  <Box sx={{ display: 'flex', height: 10, borderRadius: 5, overflow: 'hidden', bgcolor: 'action.hover', mt: 0.5 }}>
                    <Box sx={{ width: `${d * 8}%`, bgcolor: 'primary.main' }} />
                    <Box sx={{ width: `${v * 8}%`, bgcolor: 'secondary.main' }} />
                  </Box>
                  <Typography variant="caption" color="text.secondary">bezpośrednio {d.toFixed(2)}% · przez ETF {v.toFixed(2)}%</Typography>
                </Box>
              );
            })}
          </Panel>
          <Panel title="Ryzyko walutowe" subtitle="Udział aktywów poza PLN" sx={{ height: 'auto' }}>
            {(() => {
              const foreign = POSITIONS.filter((p) => p.ccy !== 'PLN').reduce((s, p) => s + p.valuePLN, 0);
              const pct = (foreign / total) * 100;
              return (
                <>
                  <Typography variant="h4" sx={{ fontWeight: 700 }}>{pct.toFixed(1)}%</Typography>
                  <LinearProgress variant="determinate" value={pct} sx={{ height: 10, borderRadius: 5, my: 1 }} color={pct > 60 ? 'warning' : 'primary'} />
                  <Typography variant="body2" color="text.secondary">
                    Spadek USD/PLN i EUR/PLN o 10% obniżyłby wartość konta o ok. <b>{f.money(foreign * 0.1)}</b>. Zyski walutowe do dziś: <b>{f.money(SUMMARY.fxEffect, { sign: true })}</b>.
                  </Typography>
                </>
              );
            })()}
          </Panel>
        </Stack>
      </Grid2>
    </Box>
  );
}
