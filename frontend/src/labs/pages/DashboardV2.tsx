import { useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Avatar, Box, Card, CardContent, Chip, List, ListItem, ListItemAvatar, ListItemText, Stack, ToggleButton, ToggleButtonGroup, Typography, useTheme } from '@mui/material';
import { AccessTime, AccountBalance, CalendarMonth, Paid, Savings, ShowChart, WarningAmber } from '@mui/icons-material';
import { Area, CartesianGrid, Cell, ComposedChart, Line, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  ACCOUNT_SERIES, BENCHMARKS, DAYS, PALETTE, PORTFOLIOS, PORTFOLIO_SERIES, POSITIONS, SUMMARY, assetByTicker, sliceByRange, thin,
} from '../mock/data';
import { fmtDate, useFmt } from '../LabsContext';
import { Grid2, IdeaNote, Kpi, PageHeader, Panel, Signed } from '../ui';

const RANGES = ['1M', '3M', '6M', 'YTD', '1Y', 'MAX'];
type Mode = 'value' | 'profit' | 'twr';
type Dim = 'cls' | 'ccy' | 'portfolio';

export default function DashboardV2() {
  const t = useTheme();
  const f = useFmt();
  const [range, setRange] = useState('1Y');
  const [mode, setMode] = useState<Mode>('value');
  const [dim, setDim] = useState<Dim>('cls');

  const data = useMemo(() => {
    const s = sliceByRange(ACCOUNT_SERIES, range);
    const startIdx = DAYS.indexOf(s[0].date);
    const b0 = BENCHMARKS[1].series[startIdx];
    const i0 = s[0].index;
    return thin(s).map((p) => ({
      date: p.date,
      value: p.value,
      dep: p.netDeposits,
      profit: p.profit,
      twr: (p.index / i0 - 1) * 100,
      bench: (BENCHMARKS[1].series[DAYS.indexOf(p.date)] / b0 - 1) * 100,
    }));
  }, [range]);
  const first = data[0];
  const last = data[data.length - 1];
  const periodChange = mode === 'twr' ? last.twr : last.profit - first.profit;

  const alloc = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of POSITIONS) {
      const k = dim === 'cls' ? p.cls : dim === 'ccy' ? p.ccy : PORTFOLIOS.find((x) => x.id === p.portfolioId)!.name;
      m.set(k, (m.get(k) ?? 0) + p.valuePLN);
    }
    if (dim !== 'portfolio') m.set('Gotówka', SUMMARY.cash);
    return [...m.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
  }, [dim]);
  const allocTotal = alloc.reduce((s, a) => s + a.value, 0);

  const movers = POSITIONS.filter((p) => p.cls !== 'Obligacje').sort((a, b) => b.dayChangePct - a.dayChangePct);
  const gainers = movers.slice(0, 3);
  const losers = movers.slice(-3).reverse();

  const events = [
    { icon: <Paid />, title: 'Dywidenda MSFT', sub: 'Ex-date 18.12 · ~42 USD netto', color: 'success.main' },
    { icon: <Savings />, title: 'Wpłata DCA — XTB ETF', sub: '01.12 · plan 700 € (VWCE niedoważony o 3,1 pp)', color: 'primary.main' },
    { icon: <AccountBalance />, title: 'Kapitalizacja odsetek EDO0434', sub: '15.12 · ok. 1 920 zł', color: 'secondary.main' },
    { icon: <CalendarMonth />, title: 'Termin PIT-38', sub: '30.04.2027 · szkic gotowy w „Podatki"', color: 'warning.main' },
  ];

  return (
    <Box>
      <PageHeader
        title="Dzień dobry 👋"
        subtitle={`Piątek, ${fmtDate(DAYS[DAYS.length - 1])} · Twoje konto w jednym spojrzeniu. Zakres, tryb wykresu i wymiar alokacji są zapamiętywane.`}
        tags={['Kokpit', 'zastępuje DashboardPage']}
        actions={
          <Chip component={RouterLink} to="/labs/data-quality" clickable icon={<AccessTime />} label="Ceny z 27.11, 17:35 · 2 ostrzeżenia" color="warning" variant="outlined" />
        }
      />
      <IdeaNote>
        Obecny dashboard pokazuje 4 liczby i karty portfeli. Kokpit 2.0 odpowiada na trzy pytania w 5 sekund: <b>ile mam</b>, <b>co się zmieniło</b> (dziś i w okresie)
        i <b>co mnie czeka</b>. Liczby mają etykiety metody (TWR/XIRR), a nieaktualne dane są oznaczone zamiast ukryte.
      </IdeaNote>

      <Card sx={{ mb: 2 }}>
        <CardContent>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 2, mb: 2 }}>
            <Box>
              <Typography variant="body2" color="text.secondary">Wartość konta</Typography>
              <Typography sx={{ fontSize: { xs: 32, md: 44 }, fontWeight: 800, lineHeight: 1.1, fontVariantNumeric: 'tabular-nums' }}>{f.money(SUMMARY.value)}</Typography>
              <Stack direction="row" spacing={2} sx={{ mt: 0.5, flexWrap: 'wrap' }}>
                <Signed value={SUMMARY.dayChangePct} label="dziś">{f.money(SUMMARY.dayChange, { sign: true })} ({f.pct(SUMMARY.dayChangePct)})</Signed>
                <Signed value={periodChange} label={`w okresie ${range}`}>{mode === 'twr' ? f.pct(periodChange) : f.money(periodChange, { sign: true })}</Signed>
              </Stack>
            </Box>
            <Stack spacing={1} sx={{ alignItems: { md: 'flex-end' } }}>
              <ToggleButtonGroup size="small" exclusive value={range} onChange={(_, v) => v && setRange(v)}>
                {RANGES.map((r) => <ToggleButton key={r} value={r}>{r}</ToggleButton>)}
              </ToggleButtonGroup>
              <ToggleButtonGroup size="small" exclusive value={mode} onChange={(_, v) => v && setMode(v)}>
                <ToggleButton value="value">Wartość vs wpłaty</ToggleButton>
                <ToggleButton value="profit">Zysk</ToggleButton>
                <ToggleButton value="twr">TWR vs S&P 500</ToggleButton>
              </ToggleButtonGroup>
            </Stack>
          </Box>
          <Box sx={{ height: 320 }}>
            <ResponsiveContainer>
              <ComposedChart data={data} margin={{ left: 8, right: 8 }}>
                <defs>
                  <linearGradient id="dv" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={t.palette.primary.main} stopOpacity={0.35} />
                    <stop offset="100%" stopColor={t.palette.primary.main} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke={t.palette.divider} vertical={false} />
                <XAxis dataKey="date" tickFormatter={(d: string) => d.slice(5).split('-').reverse().join('.')} minTickGap={40} stroke={t.palette.text.secondary} fontSize={12} />
                <YAxis width={70} stroke={t.palette.text.secondary} fontSize={12} tickFormatter={(v: number) => (mode === 'twr' ? `${v.toFixed(0)}%` : f.compact(v))} domain={['auto', 'auto']} />
                <Tooltip
                  contentStyle={{ background: t.palette.background.paper, border: `1px solid ${t.palette.divider}`, borderRadius: 8 }}
                  labelFormatter={(d) => fmtDate(String(d))}
                  formatter={(v, name) => [mode === 'twr' ? f.pct(Number(v)) : f.money(Number(v)), String(name)]}
                />
                {mode === 'value' && <Area name="Wartość" dataKey="value" stroke={t.palette.primary.main} fill="url(#dv)" strokeWidth={2} isAnimationActive={false} />}
                {mode === 'value' && <Line name="Wpłaty netto" dataKey="dep" stroke={t.palette.text.secondary} strokeDasharray="5 4" dot={false} strokeWidth={1.5} isAnimationActive={false} />}
                {mode === 'profit' && <Area name="Zysk" dataKey="profit" stroke={t.palette.success.main} fill={t.palette.success.main} fillOpacity={0.15} isAnimationActive={false} />}
                {mode === 'twr' && <Line name="Twoje konto (TWR)" dataKey="twr" stroke={t.palette.primary.main} dot={false} strokeWidth={2} isAnimationActive={false} />}
                {mode === 'twr' && <Line name="S&P 500 (PLN)" dataKey="bench" stroke={t.palette.secondary.main} dot={false} strokeDasharray="4 3" isAnimationActive={false} />}
              </ComposedChart>
            </ResponsiveContainer>
          </Box>
        </CardContent>
      </Card>

      <Grid2 cols={{ xs: 1, sm: 2, lg: 5 }}>
        <Kpi label="Zysk całkowity" value={f.money(SUMMARY.profit)} delta={(SUMMARY.profit / SUMMARY.netDeposits) * 100} deltaLabel="od wpłat" icon={<ShowChart />} />
        <Kpi label="TWR (od początku)" value={f.pct(SUMMARY.twr)} delta={SUMMARY.twrAnnual} deltaLabel="rocznie" />
        <Kpi label="XIRR (Twój zwrot)" value={f.pct(SUMMARY.xirr)} deltaLabel="uwzględnia moment wpłat" />
        <Kpi label="Dywidendy netto" value={f.money(SUMMARY.dividends)} icon={<Paid />} />
        <Kpi label="Wolna gotówka" value={f.money(SUMMARY.cash)} icon={<Savings />} deltaLabel="" />
      </Grid2>

      <Box sx={{ mt: 2 }}>
        <Grid2 cols={{ xs: 1, lg: 3 }}>
          <Panel
            title="Alokacja"
            action={
              <ToggleButtonGroup size="small" exclusive value={dim} onChange={(_, v) => v && setDim(v)}>
                <ToggleButton value="cls">Klasa</ToggleButton>
                <ToggleButton value="ccy">Waluta</ToggleButton>
                <ToggleButton value="portfolio">Portfel</ToggleButton>
              </ToggleButtonGroup>
            }
          >
            <Box sx={{ height: 200 }}>
              <ResponsiveContainer>
                <PieChart>
                  <Pie data={alloc} dataKey="value" nameKey="name" innerRadius={55} outerRadius={85} paddingAngle={2} isAnimationActive={false}>
                    {alloc.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}
                  </Pie>
                  <Tooltip formatter={(v) => f.money(Number(v))} />
                </PieChart>
              </ResponsiveContainer>
            </Box>
            <Stack spacing={0.5}>
              {alloc.map((a, i) => (
                <Box key={a.name} sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: PALETTE[i % PALETTE.length] }} />
                  <Typography variant="body2" sx={{ flex: 1 }} noWrap>{a.name}</Typography>
                  <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>{((a.value / allocTotal) * 100).toFixed(1)}%</Typography>
                </Box>
              ))}
            </Stack>
          </Panel>

          <Panel title="Dziś najbardziej się ruszyło">
            <Typography variant="overline" color="success.main">Wzrosty</Typography>
            {gainers.map((p) => <Mover key={p.ticker} ticker={p.ticker} pct={p.dayChangePct} value={f.money(p.valuePLN * (p.dayChangePct / 100))} />)}
            <Typography variant="overline" color="error.main" sx={{ mt: 1, display: 'block' }}>Spadki</Typography>
            {losers.map((p) => <Mover key={p.ticker} ticker={p.ticker} pct={p.dayChangePct} value={f.money(p.valuePLN * (p.dayChangePct / 100))} />)}
          </Panel>

          <Panel title="Nadchodzące zdarzenia" subtitle="Z księgi, kalendarza dywidend i planu wpłat">
            <List dense disablePadding>
              {events.map((e) => (
                <ListItem key={e.title} disableGutters>
                  <ListItemAvatar><Avatar sx={{ bgcolor: 'transparent', color: e.color, border: 1, borderColor: 'divider' }}>{e.icon}</Avatar></ListItemAvatar>
                  <ListItemText primary={e.title} secondary={e.sub} />
                </ListItem>
              ))}
              <ListItem disableGutters>
                <ListItemAvatar><Avatar sx={{ bgcolor: 'transparent', color: 'warning.main', border: 1, borderColor: 'divider' }}><WarningAmber /></Avatar></ListItemAvatar>
                <ListItemText primary="KGH: cena nieaktualna od 3 dni" secondary="Wycena oznaczona jako „szacunek”" />
              </ListItem>
            </List>
          </Panel>
        </Grid2>
      </Box>

      <Typography variant="h6" sx={{ mt: 4, mb: 2 }}>Portfele</Typography>
      <Grid2 cols={{ xs: 1, sm: 2, xl: 4 }}>
        {PORTFOLIOS.map((p) => {
          const s = PORTFOLIO_SERIES[p.id];
          const l = s[s.length - 1];
          const spark = thin(s.slice(-130), 60).map((x) => x.value);
          return (
            <Kpi
              key={p.id}
              label={`${p.name} · ${p.ccy}`}
              value={f.money(l.value)}
              delta={l.twr}
              deltaLabel={`TWR · zysk ${f.money(l.profit)}`}
              spark={spark}
              color={p.color}
            />
          );
        })}
      </Grid2>
    </Box>
  );
}

function Mover({ ticker, pct, value }: { ticker: string; pct: number; value: string }) {
  const a = assetByTicker[ticker];
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, py: 0.75 }}>
      <Avatar sx={{ width: 32, height: 32, fontSize: 11, fontWeight: 700, bgcolor: pct >= 0 ? 'success.main' : 'error.main' }}>{ticker.slice(0, 4)}</Avatar>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>{a.name}</Typography>
        <Typography variant="caption" color="text.secondary">{value}</Typography>
      </Box>
      <Signed value={pct} small />
    </Box>
  );
}
