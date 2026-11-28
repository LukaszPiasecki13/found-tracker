import { useMemo, useState } from 'react';
import { Box, Card, CardContent, MenuItem, Select, Typography, useTheme } from '@mui/material';
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ACCOUNT_SERIES, FX, OPERATIONS, PORTFOLIOS, PORTFOLIO_SERIES, POSITIONS, REALIZED, dayIndex } from '../mock/data';
import { useFmt } from '../LabsContext';
import { Grid2, IdeaNote, PageHeader, Panel } from '../ui';

export default function BreakdownPage() {
  const t = useTheme();
  const f = useFmt();
  const [scope, setScope] = useState('all');

  const steps = useMemo(() => {
    const inScope = (pid: string) => scope === 'all' || pid === scope;
    const series = scope === 'all' ? ACCOUNT_SERIES : PORTFOLIO_SERIES[scope];
    const last = series[series.length - 1];
    const pos = POSITIONS.filter((p) => inScope(p.portfolioId));
    const price = pos.reduce((s, p) => s + p.priceEffectPLN, 0);
    const fx = pos.reduce((s, p) => s + p.fxEffectPLN, 0);
    const realized = REALIZED.filter((r) => inScope(r.portfolioId)).reduce((s, r) => s + r.gainPLN, 0);
    let div = 0;
    let fees = 0;
    for (const o of OPERATIONS) {
      if (!inScope(o.portfolioId)) continue;
      const rate = FX[o.ccy][dayIndex[o.date]];
      if (o.type === 'dividend') div += o.amount * rate;
      if (o.type === 'buy') fees += o.fee * rate;
    }
    const other = last.value - (last.netDeposits + price + fx + realized + div - fees);
    const items = [
      { name: 'Wpłaty netto', delta: last.netDeposits, kind: 'base', desc: 'Suma wpłat minus wypłaty, po kursie z dnia wpłaty.' },
      { name: 'Zmiana cen', delta: price, kind: 'flow', desc: 'Niezrealizowany zysk z ceny, w walucie waloru × kurs zakupu (FIFO).' },
      { name: 'Efekt walutowy', delta: fx, kind: 'flow', desc: 'Różnica kursu waluty waloru dziś vs w dniu zakupu partii.' },
      { name: 'Zysk zrealizowany', delta: realized, kind: 'flow', desc: 'Sprzedaże rozliczone partiami FIFO.' },
      { name: 'Dywidendy', delta: div, kind: 'flow', desc: 'Netto, po podatku u źródła.' },
      { name: 'Prowizje', delta: -fees, kind: 'flow', desc: 'Prowizje maklerskie przy zakupach.' },
      { name: 'Inne', delta: other, kind: 'flow', desc: 'Różnice kursowe gotówki w walutach, zaokrąglenia, opłaty sprzedaży.' },
      { name: 'Wartość dziś', delta: last.value, kind: 'total', desc: 'Wycena pozycji + gotówka.' },
    ];
    let run = 0;
    return items.map((it) => {
      let base: number;
      let bar: number;
      if (it.kind === 'base' || it.kind === 'total') {
        base = 0;
        bar = it.delta;
        run = it.delta;
      } else {
        base = it.delta >= 0 ? run : run + it.delta;
        bar = Math.abs(it.delta);
        run += it.delta;
      }
      return { ...it, base, bar };
    });
  }, [scope]);

  const contrib = useMemo(
    () =>
      POSITIONS.filter((p) => scope === 'all' || p.portfolioId === scope)
        .map((p) => ({ name: p.ticker, v: p.unrealizedPLN + p.dividendsPLN }))
        .sort((a, b) => b.v - a.v),
    [scope]
  );

  const color = (s: (typeof steps)[number]) =>
    s.kind === 'base' ? t.palette.text.secondary : s.kind === 'total' ? t.palette.primary.main : s.delta >= 0 ? t.palette.success.main : t.palette.error.main;

  return (
    <Box>
      <PageHeader
        title="Skąd mój wynik?"
        subtitle="Wodospad od wpłat do wartości dziś: każdy złoty zysku ma swoje źródło."
        tags={['Przejrzystość', '„Wkład vs Wartość”']}
        actions={
          <Select size="small" value={scope} onChange={(e) => setScope(e.target.value)}>
            <MenuItem value="all">Całe konto</MenuItem>
            {PORTFOLIOS.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
          </Select>
        }
      />
      <IdeaNote>
        Na forum myfund najpopularniejsze wątki to „Skąd różnice w podsumowaniu” i „Wkład vs Wartość”. Backend FundTracker już rozdziela zysk na <b>cenę i walutę</b> —
        wodospad pokazuje to wprost i <b>domyka się do złotówki</b> (pozycja „Inne” jest jawna, nie ukryta).
      </IdeaNote>
      <Card>
        <CardContent>
          <Box sx={{ height: 380 }}>
            <ResponsiveContainer>
              <BarChart data={steps} margin={{ top: 20, left: 10, right: 10 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={t.palette.divider} />
                <XAxis dataKey="name" fontSize={12} stroke={t.palette.text.secondary} interval={0} />
                <YAxis tickFormatter={(v: number) => f.compact(v)} width={70} fontSize={12} stroke={t.palette.text.secondary} />
                <Tooltip
                  cursor={{ fill: t.palette.action.hover }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const s = payload[0].payload as (typeof steps)[number]; // recharts payload carries our row
                    return (
                      <Card sx={{ p: 1.5, maxWidth: 260 }}>
                        <Typography sx={{ fontWeight: 700 }}>{s.name}</Typography>
                        <Typography sx={{ color: color(s), fontWeight: 700 }}>{f.money(s.delta, { sign: s.kind === 'flow' })}</Typography>
                        <Typography variant="caption" color="text.secondary">{s.desc}</Typography>
                      </Card>
                    );
                  }}
                />
                <ReferenceLine y={0} stroke={t.palette.divider} />
                <Bar dataKey="base" stackId="w" fill="transparent" isAnimationActive={false} />
                <Bar dataKey="bar" stackId="w" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                  {steps.map((s, i) => <Cell key={i} fill={color(s)} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </Box>
        </CardContent>
      </Card>
      <Box sx={{ mt: 2 }}>
        <Grid2 cols={{ xs: 1, lg: 2 }}>
          <Panel title="Rozliczenie" subtitle="Ta sama informacja jako tabela — do sprawdzenia „co do grosza”">
            {steps.map((s) => (
              <Box key={s.name} sx={{ display: 'flex', justifyContent: 'space-between', py: 0.75, borderBottom: 1, borderColor: 'divider', fontWeight: s.kind !== 'flow' ? 700 : 400 }}>
                <Box>
                  <Typography variant="body2" sx={{ fontWeight: 'inherit' }}>{s.kind === 'flow' ? (s.delta >= 0 ? '+ ' : '− ') : s.kind === 'total' ? '= ' : ''}{s.name}</Typography>
                  <Typography variant="caption" color="text.secondary">{s.desc}</Typography>
                </Box>
                <Typography variant="body2" sx={{ fontWeight: 'inherit', color: s.kind === 'flow' ? color(s) : undefined, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{f.money(s.kind === 'flow' ? Math.abs(s.delta) : s.delta)}</Typography>
              </Box>
            ))}
          </Panel>
          <Panel title="Kto zarobił, kto stracił" subtitle="Wkład pozycji: zysk niezrealizowany + dywidendy">
            <Box sx={{ height: Math.max(300, contrib.length * 26) }}>
              <ResponsiveContainer>
                <BarChart data={contrib} layout="vertical" margin={{ left: 10, right: 20 }}>
                  <XAxis type="number" tickFormatter={(v: number) => f.compact(v)} fontSize={11} stroke={t.palette.text.secondary} />
                  <YAxis type="category" dataKey="name" width={70} fontSize={12} stroke={t.palette.text.secondary} />
                  <Tooltip formatter={(v) => f.money(Number(v), { sign: true })} />
                  <ReferenceLine x={0} stroke={t.palette.text.secondary} />
                  <Bar dataKey="v" isAnimationActive={false} radius={4}>
                    {contrib.map((c, i) => <Cell key={i} fill={c.v >= 0 ? t.palette.success.main : t.palette.error.main} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </Box>
          </Panel>
        </Grid2>
      </Box>
    </Box>
  );
}
