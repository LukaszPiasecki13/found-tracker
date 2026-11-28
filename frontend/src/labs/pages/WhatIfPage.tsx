import { useMemo, useState } from 'react';
import { Box, Card, CardContent, MenuItem, Select, Slider, Stack, Typography, useTheme } from '@mui/material';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ACCOUNT_SERIES, BENCHMARKS, CPI_INDEX, DAYS, FX, PRICES, REALIZED, assetByTicker, thin } from '../mock/data';
import { fmtDate, useFmt } from '../LabsContext';
import { Grid2, IdeaNote, PageHeader, Panel, Signed } from '../ui';

export default function WhatIfPage() {
  const t = useTheme();
  const f = useFmt();
  const [bench, setBench] = useState('sp500');
  const [lump, setLump] = useState(60000);
  const [months, setMonths] = useState(24);

  const alt = useMemo(() => {
    const b = BENCHMARKS.find((x) => x.id === bench)!.series;
    let units = 0;
    let realDep = 0;
    const cpiNow = CPI_INDEX[CPI_INDEX.length - 1];
    const out = ACCOUNT_SERIES.map((p, i) => {
      const cf = i === 0 ? p.netDeposits : p.netDeposits - ACCOUNT_SERIES[i - 1].netDeposits;
      units += cf / b[i];
      realDep += (cf * cpiNow) / CPI_INDEX[i];
      return { date: p.date, actual: p.value, alt: units * b[i], dep: p.netDeposits, real: (p.value * CPI_INDEX[0]) / CPI_INDEX[i] };
    });
    return { series: thin(out), last: out[out.length - 1], realDep };
  }, [bench]);

  const sales = REALIZED.map((r) => {
    const a = assetByTicker[r.ticker];
    const n = DAYS.length - 1;
    const nowValue = r.qty * PRICES[r.ticker][n] * FX[a.ccy][n];
    return { ...r, nowValue, diff: nowValue - r.proceedsPLN };
  });

  const dca = useMemo(() => {
    const b = BENCHMARKS.find((x) => x.id === bench)!.series;
    const startIdx = Math.max(0, DAYS.length - 1 - 252 * 3);
    const uL = lump / b[startIdx];
    let uD = 0;
    const per = lump / months;
    let paid = 0;
    const out: { date: string; lump: number; dca: number }[] = [];
    let lastMonth = '';
    for (let i = startIdx; i < DAYS.length; i++) {
      const m = DAYS[i].slice(0, 7);
      if (m !== lastMonth && paid < lump - 1) {
        uD += per / b[i];
        paid += per;
      }
      lastMonth = m;
      out.push({ date: DAYS[i], lump: uL * b[i], dca: uD * b[i] + (lump - paid) });
    }
    return { series: thin(out, 200), last: out[out.length - 1] };
  }, [bench, lump, months]);

  const diff = alt.last.actual - alt.last.alt;
  const bname = BENCHMARKS.find((x) => x.id === bench)!.name;

  return (
    <Box>
      <PageHeader
        title="Wehikuł czasu („co jeśli”)"
        subtitle="Trzy pytania, które każdy inwestor zadaje sobie po cichu — z odpowiedzią policzoną z Twojej księgi."
        tags={['Analityka', 'benchmarki ADR 0008']}
        actions={
          <Select size="small" value={bench} onChange={(e) => setBench(e.target.value)}>
            {BENCHMARKS.map((b) => <MenuItem key={b.id} value={b.id}>{b.name}</MenuItem>)}
          </Select>
        }
      />
      <IdeaNote>
        Porównanie TWR z benchmarkiem jest poprawne, ale abstrakcyjne. „Gdybym <b>te same wpłaty, w tych samych dniach</b> wrzucał w ETF na {bname}” to pytanie w złotówkach —
        rozstrzyga, czy stock-picking się opłaca. Do tego wartość realna po inflacji i „żal po sprzedaży”.
      </IdeaNote>

      <Card sx={{ mb: 2 }}>
        <CardContent>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 4, mb: 2 }}>
            <Box>
              <Typography variant="body2" color="text.secondary">Twój portfel</Typography>
              <Typography variant="h5" sx={{ fontWeight: 700 }}>{f.money(alt.last.actual)}</Typography>
            </Box>
            <Box>
              <Typography variant="body2" color="text.secondary">Te same wpłaty w {bname}</Typography>
              <Typography variant="h5" sx={{ fontWeight: 700 }}>{f.money(alt.last.alt)}</Typography>
            </Box>
            <Box>
              <Typography variant="body2" color="text.secondary">Twój wybór walorów dał</Typography>
              <Typography variant="h5" sx={{ fontWeight: 800, color: diff >= 0 ? 'success.main' : 'error.main' }}>{f.money(diff, { sign: true })}</Typography>
            </Box>
          </Box>
          <Box sx={{ height: 320 }}>
            <ResponsiveContainer>
              <LineChart data={alt.series}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={t.palette.divider} />
                <XAxis dataKey="date" tickFormatter={(d: string) => d.slice(2, 7)} minTickGap={40} fontSize={12} stroke={t.palette.text.secondary} />
                <YAxis tickFormatter={(v: number) => f.compact(v)} width={65} fontSize={12} stroke={t.palette.text.secondary} />
                <Tooltip labelFormatter={(d) => fmtDate(String(d))} formatter={(v) => f.money(Number(v))} />
                <Legend />
                <Line name="Twój portfel" dataKey="actual" stroke={t.palette.primary.main} strokeWidth={2} dot={false} isAnimationActive={false} />
                <Line name={`Alternatywa: ${bname}`} dataKey="alt" stroke={t.palette.secondary.main} strokeWidth={2} dot={false} isAnimationActive={false} />
                <Line name="Wpłaty netto" dataKey="dep" stroke={t.palette.text.secondary} strokeDasharray="4 4" dot={false} isAnimationActive={false} />
                <Line name="Wartość realna (ceny z 2023)" dataKey="real" stroke={t.palette.warning.main} dot={false} strokeDasharray="2 3" isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </Box>
        </CardContent>
      </Card>

      <Grid2 cols={{ xs: 1, lg: 3 }}>
        <Panel title="Inflacja zjada zysk" subtitle="Wpłaty przeliczone na dzisiejsze złote (CPI, dane przykładowe)">
          <Stack spacing={1.5}>
            <Row k="Zysk nominalny" v={f.money(alt.last.actual - alt.last.dep, { sign: true })} />
            <Row k="Wpłaty w dzisiejszych zł" v={f.money(alt.realDep)} />
            <Row k="Zysk realny" v={f.money(alt.last.actual - alt.realDep, { sign: true })} strong />
            <Typography variant="caption" color="text.secondary">Część „zysku” to tylko utrzymanie siły nabywczej. Benchmark „inflacja + 2 pp” to sensowny cel dla obligacji.</Typography>
          </Stack>
        </Panel>
        <Panel title="Gdybym nie sprzedał…" subtitle="Zrealizowane sprzedaże vs wartość tych akcji dziś">
          <Stack spacing={1.5}>
            {sales.map((s) => (
              <Box key={s.date + s.ticker} sx={{ p: 1.5, borderRadius: 2, border: 1, borderColor: 'divider' }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                  <Typography sx={{ fontWeight: 700 }}>{s.ticker} · {fmtDate(s.date)}</Typography>
                  <Typography variant="body2" sx={{ fontWeight: 700, color: s.diff > 0 ? 'error.main' : 'success.main' }}>{s.diff > 0 ? 'Żal' : 'Dobra decyzja'}</Typography>
                </Box>
                <Typography variant="body2" color="text.secondary">Sprzedano za {f.money(s.proceedsPLN)} · dziś warte {f.money(s.nowValue)}</Typography>
                <Signed value={(s.diff / s.proceedsPLN) * 100} small>{f.money(s.diff, { sign: true })}</Signed>
              </Box>
            ))}
          </Stack>
        </Panel>
        <Panel title="Jednorazowo czy DCA?" subtitle={`Ostatnie 3 lata w ${bname}`}>
          <Typography variant="body2">Kwota: {f.money(lump, { raw: true })}</Typography>
          <Slider value={lump} min={10000} max={200000} step={10000} onChange={(_, v) => setLump(v as number)} size="small" />
          <Typography variant="body2">DCA rozłożone na: {months} mies.</Typography>
          <Slider value={months} min={3} max={36} onChange={(_, v) => setMonths(v as number)} size="small" color="secondary" />
          <Box sx={{ height: 140 }}>
            <ResponsiveContainer>
              <LineChart data={dca.series}>
                <YAxis hide domain={['auto', 'auto']} />
                <Tooltip labelFormatter={(_, p) => fmtDate(String(p?.[0]?.payload?.date ?? ''))} formatter={(v) => f.money(Number(v), { raw: true })} />
                <Line dataKey="lump" name="Jednorazowo" stroke={t.palette.primary.main} dot={false} isAnimationActive={false} />
                <Line dataKey="dca" name="DCA" stroke={t.palette.secondary.main} dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </Box>
          <Row k="Jednorazowo" v={f.money(dca.last.lump, { raw: true })} />
          <Row k="DCA" v={f.money(dca.last.dca, { raw: true })} />
        </Panel>
      </Grid2>
    </Box>
  );
}

function Row({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <Box sx={{ display: 'flex', justifyContent: 'space-between', py: 0.25 }}>
      <Typography variant="body2" color="text.secondary">{k}</Typography>
      <Typography variant="body2" sx={{ fontWeight: strong ? 800 : 600, fontVariantNumeric: 'tabular-nums' }}>{v}</Typography>
    </Box>
  );
}
