import { useState } from 'react';
import { Box, Button, Card, CardContent, Chip, Slider, Stack, Typography, useTheme } from '@mui/material';
import { Bar, BarChart, Cell, ResponsiveContainer, XAxis, YAxis, LabelList } from 'recharts';
import { xirrOf } from '../mock/data';
import { useFmt } from '../LabsContext';
import { Grid2, IdeaNote, PageHeader, Panel } from '../ui';

const PRESETS = [
  { name: 'Pułapka: duża wpłata przed spadkiem', r1: 30, d: 50000, r2: -15 },
  { name: 'Wpłata przed hossą', r1: -10, d: 40000, r2: 25 },
  { name: 'Bez dopłat (wszystkie miary równe?)', r1: 12, d: 0, r2: 8 },
];

export default function MethodologyPage() {
  const t = useTheme();
  const f = useFmt();
  const [start] = useState(10000);
  const [r1, setR1] = useState(30);
  const [d, setD] = useState(50000);
  const [r2, setR2] = useState(-15);

  const v1 = start * (1 + r1 / 100);
  const v2 = (v1 + d) * (1 + r2 / 100);
  const invested = start + d;
  const profit = v2 - invested;
  const simple = (profit / invested) * 100;
  const twr = ((1 + r1 / 100) * (1 + r2 / 100) - 1) * 100;
  const xirr = xirrOf([{ t: 0, amount: -start }, { t: 1, amount: -d }, { t: 2, amount: v2 }]);
  const twrAnn = (Math.sqrt(1 + twr / 100) - 1) * 100;

  const bars = [
    { name: 'Start', v: start, c: t.palette.text.secondary },
    { name: 'Po roku 1', v: v1, c: r1 >= 0 ? t.palette.success.main : t.palette.error.main },
    { name: '+ wpłata', v: v1 + d, c: t.palette.info.main },
    { name: 'Po roku 2', v: v2, c: r2 >= 0 ? t.palette.success.main : t.palette.error.main },
  ];

  return (
    <Box>
      <PageHeader title="Jak liczymy — piaskownica TWR / XIRR" subtitle="Zmieniaj suwaki i zobacz, dlaczego trzy uczciwe miary dają trzy różne liczby." tags={['Metodologia', '/methodology z analizy §6.4']} />
      <IdeaNote>
        Zasada „lepiej niż myfund” nr 5: <b>metodologia opisana i testowana liczbami</b>. Zamiast suchego FAQ — interaktywny przykład, który rozbraja najczęstsze pytanie:
        „dlaczego mam TWR na plusie, a straciłem pieniądze?”. Każda liczba w aplikacji może linkować tutaj („Jak liczymy?”).
      </IdeaNote>
      <Stack direction="row" spacing={1} sx={{ mb: 2, flexWrap: 'wrap', rowGap: 1 }}>
        {PRESETS.map((p) => (
          <Button key={p.name} size="small" variant="outlined" onClick={() => { setR1(p.r1); setD(p.d); setR2(p.r2); }}>{p.name}</Button>
        ))}
      </Stack>
      <Grid2 cols={{ xs: 1, lg: 2 }}>
        <Panel title="Scenariusz (2 lata)">
          <Typography variant="body2" color="text.secondary">Start: {f.money(start, { raw: true })}</Typography>
          <Box sx={{ mt: 2 }}>
            <Typography gutterBottom>Rok 1: rynek {r1 > 0 ? '+' : ''}{r1}%</Typography>
            <Slider value={r1} min={-50} max={60} onChange={(_, v) => setR1(v as number)} valueLabelDisplay="auto" />
            <Typography gutterBottom>Wpłata na koniec roku 1: {f.money(d, { raw: true })}</Typography>
            <Slider value={d} min={0} max={100000} step={5000} onChange={(_, v) => setD(v as number)} valueLabelDisplay="auto" color="secondary" />
            <Typography gutterBottom>Rok 2: rynek {r2 > 0 ? '+' : ''}{r2}%</Typography>
            <Slider value={r2} min={-50} max={60} onChange={(_, v) => setR2(v as number)} valueLabelDisplay="auto" />
          </Box>
          <Box sx={{ height: 200, mt: 1 }}>
            <ResponsiveContainer>
              <BarChart data={bars} margin={{ top: 20 }}>
                <XAxis dataKey="name" fontSize={12} stroke={t.palette.text.secondary} />
                <YAxis hide />
                <Bar dataKey="v" radius={[6, 6, 0, 0]} isAnimationActive={false}>
                  {bars.map((b, i) => <Cell key={i} fill={b.c} />)}
                  <LabelList dataKey="v" position="top" formatter={(v: unknown) => Math.round(Number(v)).toLocaleString('pl-PL')} fontSize={12} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </Box>
        </Panel>
        <Stack spacing={2}>
          <Card sx={{ borderLeft: 4, borderColor: profit >= 0 ? 'success.main' : 'error.main' }}>
            <CardContent>
              <Typography variant="overline">Zysk w złotówkach</Typography>
              <Typography variant="h4" sx={{ fontWeight: 800, color: profit >= 0 ? 'success.main' : 'error.main' }}>{f.money(profit, { sign: true, raw: true })}</Typography>
              <Typography variant="body2" color="text.secondary">Prosty zwrot od wpłat: <b>{f.pct(simple)}</b> — to, co realnie masz w kieszeni.</Typography>
            </CardContent>
          </Card>
          <Card sx={{ borderLeft: 4, borderColor: 'primary.main' }}>
            <CardContent>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}><Typography variant="overline">TWR — wynik strategii</Typography><Chip size="small" label="do porównań z benchmarkiem" /></Stack>
              <Typography variant="h4" sx={{ fontWeight: 800 }}>{f.pct(twr)} <Typography component="span" color="text.secondary">({f.pct(twrAnn)} rocznie)</Typography></Typography>
              <Typography variant="body2" color="text.secondary">(1 {r1 >= 0 ? '+' : '−'} {Math.abs(r1)}%) × (1 {r2 >= 0 ? '+' : '−'} {Math.abs(r2)}%) − 1. <b>Ignoruje wpłaty</b> — mierzy decyzje inwestycyjne, nie wielkość i moment dopłat.</Typography>
            </CardContent>
          </Card>
          <Card sx={{ borderLeft: 4, borderColor: 'secondary.main' }}>
            <CardContent>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}><Typography variant="overline">XIRR — Twój zwrot roczny</Typography><Chip size="small" label="uwzględnia moment wpłat" /></Stack>
              <Typography variant="h4" sx={{ fontWeight: 800 }}>{xirr == null ? '—' : f.pct(xirr)}</Typography>
              <Typography variant="body2" color="text.secondary">Stopa r, przy której −{start.toLocaleString('pl-PL')} − {d.toLocaleString('pl-PL')}/(1+r) + {Math.round(v2).toLocaleString('pl-PL')}/(1+r)² = 0. Duża wpłata przed spadkiem <b>obniża</b> XIRR, ale nie TWR.</Typography>
            </CardContent>
          </Card>
          {twr > 0 && profit < 0 && (
            <Card sx={{ bgcolor: 'warning.main', color: '#000' }}>
              <CardContent>
                <Typography sx={{ fontWeight: 700 }}>To jest poprawne, nie błąd!</Typography>
                <Typography variant="body2">Strategia (TWR) zarobiła, ale większość pieniędzy weszła tuż przed spadkiem. Aplikacja pokazuje obie liczby obok siebie z etykietą metody — zamiast jednej „magicznej” stopy zwrotu.</Typography>
              </CardContent>
            </Card>
          )}
        </Stack>
      </Grid2>
    </Box>
  );
}
