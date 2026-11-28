import { useMemo, useState } from 'react';
import { Box, Card, CardContent, Slider, Typography, useTheme } from '@mui/material';
import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { SUMMARY, seeded } from '../mock/data';
import { useFmt } from '../LabsContext';
import { Grid2, IdeaNote, Kpi, PageHeader, Panel } from '../ui';

const SIMS = 500;

export default function ProjectionPage() {
  const t = useTheme();
  const f = useFmt();
  const [monthly, setMonthly] = useState(3000);
  const [ret, setRet] = useState(7);
  const [vol, setVol] = useState(14);
  const [years, setYears] = useState(20);
  const [goal, setGoal] = useState(3000000);
  const [spend, setSpend] = useState(8000);
  const [age, setAge] = useState(35);

  const res = useMemo(() => {
    const g = seeded(77);
    const months = years * 12;
    const mu = ret / 100 / 12;
    const sd = vol / 100 / Math.sqrt(12);
    const paths: number[][] = [];
    for (let s = 0; s < SIMS; s++) {
      let v = SUMMARY.value;
      const path = [v];
      for (let m = 1; m <= months; m++) {
        v = v * (1 + mu + sd * g.gauss()) + monthly;
        if (m % 12 === 0) path.push(v);
      }
      paths.push(path);
    }
    const pct = (arr: number[], p: number) => {
      const s = [...arr].sort((a, b) => a - b);
      return s[Math.floor(p * (s.length - 1))];
    };
    const data = Array.from({ length: years + 1 }, (_, y) => {
      const col = paths.map((p) => p[y]);
      const p10 = pct(col, 0.1);
      const p25 = pct(col, 0.25);
      const p50 = pct(col, 0.5);
      const p75 = pct(col, 0.75);
      const p90 = pct(col, 0.9);
      return { year: 2026 + y, band1: [p10, p90], band2: [p25, p75], p50, dep: SUMMARY.value + monthly * 12 * y };
    });
    const hit = paths.filter((p) => p[years] >= goal).length / SIMS;
    const fireTarget = spend * 12 * 25; // 4% rule
    const fireYear = data.find((d) => d.p50 >= fireTarget)?.year;
    return { data, hit, fireTarget, fireYear, median: data[years].p50, p10: data[years].band1[0] };
  }, [monthly, ret, vol, years, goal, spend]);

  return (
    <Box>
      <PageHeader title="Projekcja i FIRE" subtitle="Symulacja Monte Carlo (500 ścieżek) od dzisiejszej wartości konta. Pasma = 10–90% i 25–75% scenariuszy." tags={['Planowanie', 'Monte Carlo']} />
      <IdeaNote>
        Aplikacja dziś patrzy tylko wstecz. Projekcja odpowiada na „ile będę miał?” i „kiedy mogę przestać musieć pracować?” — <b>uczciwie, z rozrzutem</b>, a nie jedną linią
        z magicznym 8% rocznie. Parametry startowe mogą się podpowiadać z historycznego TWR i zmienności konta.
      </IdeaNote>
      <Grid2 cols={{ xs: 1, lg: 3 }}>
        <Panel title="Założenia">
          {[
            ['Miesięczna wpłata', monthly, setMonthly, 0, 15000, 250, (v: number) => f.money(v, { raw: true })],
            ['Oczekiwany zwrot roczny', ret, setRet, 0, 12, 0.5, (v: number) => `${v}%`],
            ['Zmienność roczna', vol, setVol, 2, 30, 1, (v: number) => `${v}%`],
            ['Horyzont', years, setYears, 5, 40, 1, (v: number) => `${v} lat`],
            ['Cel', goal, setGoal, 500000, 10000000, 100000, (v: number) => f.money(v, { raw: true })],
            ['Miesięczne wydatki (FIRE)', spend, setSpend, 2000, 30000, 500, (v: number) => f.money(v, { raw: true })],
            ['Twój wiek', age, setAge, 18, 70, 1, (v: number) => `${v} lat`],
          ].map(([label, val, set, min, max, step, fmt]) => (
            <Box key={label as string} sx={{ mb: 1 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                <Typography variant="body2">{label as string}</Typography>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>{(fmt as (v: number) => string)(val as number)}</Typography>
              </Box>
              <Slider size="small" value={val as number} min={min as number} max={max as number} step={step as number} onChange={(_, v) => (set as (n: number) => void)(v as number)} />
            </Box>
          ))}
        </Panel>
        <Box sx={{ gridColumn: { lg: 'span 2' } }}>
          <Grid2 cols={{ xs: 1, sm: 3 }}>
            <Kpi label={`Mediana za ${years} lat`} value={f.money(res.median)} deltaLabel={`pesymistycznie (10%): ${f.money(res.p10)}`} />
            <Kpi label="Szansa osiągnięcia celu" value={`${(res.hit * 100).toFixed(0)}%`} color={res.hit > 0.7 ? t.palette.success.main : t.palette.warning.main} />
            <Kpi label="Niezależność finansowa (reguła 4%)" value={res.fireYear ? `${res.fireYear} (${age + res.fireYear - 2026} lat)` : `po ${2026 + years}`} deltaLabel={`potrzeba ${f.money(res.fireTarget)}`} />
          </Grid2>
          <Card sx={{ mt: 2 }}>
            <CardContent>
              <Box sx={{ height: 380 }}>
                <ResponsiveContainer>
                  <ComposedChart data={res.data}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={t.palette.divider} />
                    <XAxis dataKey="year" fontSize={12} stroke={t.palette.text.secondary} />
                    <YAxis tickFormatter={(v: number) => f.compact(v)} width={65} fontSize={12} stroke={t.palette.text.secondary} />
                    <Tooltip formatter={(v) => (Array.isArray(v) ? `${f.money(Number(v[0]))} – ${f.money(Number(v[1]))}` : f.money(Number(v)))} />
                    <Area dataKey="band1" name="10–90%" stroke="none" fill={t.palette.primary.main} fillOpacity={0.12} isAnimationActive={false} />
                    <Area dataKey="band2" name="25–75%" stroke="none" fill={t.palette.primary.main} fillOpacity={0.22} isAnimationActive={false} />
                    <Line dataKey="p50" name="Mediana" stroke={t.palette.primary.main} strokeWidth={2.5} dot={false} isAnimationActive={false} />
                    <Line dataKey="dep" name="Same wpłaty (bez zysku)" stroke={t.palette.text.secondary} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
                    <ReferenceLine y={goal} stroke={t.palette.secondary.main} strokeDasharray="6 3" label={{ value: 'Cel', fill: t.palette.secondary.main, fontSize: 12, position: 'insideTopLeft' }} />
                    <ReferenceLine y={res.fireTarget} stroke={t.palette.warning.main} strokeDasharray="2 3" label={{ value: 'FIRE', fill: t.palette.warning.main, fontSize: 12, position: 'insideBottomLeft' }} />
                  </ComposedChart>
                </ResponsiveContainer>
              </Box>
            </CardContent>
          </Card>
        </Box>
      </Grid2>
    </Box>
  );
}
