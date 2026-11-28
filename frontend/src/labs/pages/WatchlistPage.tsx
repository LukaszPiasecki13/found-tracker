import { useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Box, Button, Card, CardContent, Chip, IconButton, LinearProgress, Stack, TextField, Typography, useTheme } from '@mui/material';
import { Add, Delete, ShoppingCart, Star } from '@mui/icons-material';
import { Area, AreaChart, ResponsiveContainer, YAxis } from 'recharts';
import { seeded } from '../mock/data';
import { useFmt } from '../LabsContext';
import { IdeaNote, PageHeader, Signed } from '../ui';
import type { Ccy } from '../mock/data';

interface Item { ticker: string; name: string; ccy: Ccy; start: number; mu: number; sigma: number; target: number; note: string }

const INITIAL: Item[] = [
  { ticker: 'ALE', name: 'Allegro', ccy: 'PLN', start: 30, mu: 0.05, sigma: 0.35, target: 28, note: 'Czekam na spadek po wynikach Q4' },
  { ticker: 'LPP', name: 'LPP', ccy: 'PLN', start: 16000, mu: 0.1, sigma: 0.28, target: 14500, note: 'Dobra spółka, za droga' },
  { ticker: 'ASML', name: 'ASML Holding', ccy: 'EUR', start: 650, mu: 0.08, sigma: 0.32, target: 600, note: 'Monopol na litografię EUV' },
  { ticker: 'AMZN', name: 'Amazon', ccy: 'USD', start: 180, mu: 0.12, sigma: 0.28, target: 175, note: '' },
  { ticker: 'XEON', name: 'Xtrackers EUR Overnight', ccy: 'EUR', start: 140, mu: 0.03, sigma: 0.005, target: 0, note: 'Parking na gotówkę EUR' },
];

function series(it: Item, seed: number) {
  const g = seeded(seed);
  let p = it.start;
  const out: number[] = [];
  for (let i = 0; i < 90; i++) {
    p *= Math.exp((it.mu - 0.5 * it.sigma ** 2) / 252 + (it.sigma / Math.sqrt(252)) * g.gauss());
    out.push(p);
  }
  return out;
}

export default function WatchlistPage() {
  const t = useTheme();
  const f = useFmt();
  const [items, setItems] = useState(INITIAL);
  const [newTicker, setNewTicker] = useState('');
  const data = useMemo(() => items.map((it, i) => ({ it, s: series(it, 300 + i) })), [items]);

  return (
    <Box>
      <PageHeader title="Lista obserwowanych" subtitle="Kandydaci do portfela: cena, trend 3M, cena docelowa i notatka. Jeden klik do zakupu." tags={['Codzienna praca']} />
      <IdeaNote>Zanim walor trafi do portfela, zwykle jest obserwowany tygodniami — dziś w zewnętrznej aplikacji lub arkuszu. Lista z ceną docelową łączy się z alertami („daj znać, gdy ALE &lt; 28 zł”) i szybkim dodawaniem operacji.</IdeaNote>
      <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
        <TextField size="small" placeholder="Ticker lub nazwa, np. PEO, Pekao" value={newTicker} onChange={(e) => setNewTicker(e.target.value.toUpperCase())} />
        <Button variant="contained" startIcon={<Add />} disabled={!newTicker} onClick={() => { setItems([...items, { ticker: newTicker, name: newTicker, ccy: 'PLN', start: 50, mu: 0.08, sigma: 0.3, target: 45, note: '' }]); setNewTicker(''); }}>Obserwuj</Button>
      </Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(2, 1fr)', xl: 'repeat(3, 1fr)' }, gap: 2 }}>
        {data.map(({ it, s }) => {
          const last = s[s.length - 1];
          const d1 = (last / s[s.length - 2] - 1) * 100;
          const m1 = (last / s[s.length - 22] - 1) * 100;
          const dist = it.target ? (last / it.target - 1) * 100 : null;
          const c = m1 >= 0 ? t.palette.success.main : t.palette.error.main;
          return (
            <Card key={it.ticker}>
              <CardContent>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <Box>
                    <Typography variant="h6"><Star sx={{ fontSize: 16, color: 'warning.main', mr: 0.5 }} />{it.ticker}</Typography>
                    <Typography variant="caption" color="text.secondary">{it.name} · {it.ccy}</Typography>
                  </Box>
                  <Box sx={{ textAlign: 'right' }}>
                    <Typography variant="h6">{f.local(last, it.ccy)}</Typography>
                    <Signed value={d1} small />
                  </Box>
                </Box>
                <Box sx={{ height: 70, my: 1 }}>
                  <ResponsiveContainer>
                    <AreaChart data={s.map((v, i) => ({ i, v }))}>
                      <YAxis hide domain={['dataMin', 'dataMax']} />
                      <Area dataKey="v" stroke={c} fill={c} fillOpacity={0.12} dot={false} isAnimationActive={false} />
                    </AreaChart>
                  </ResponsiveContainer>
                </Box>
                <Stack direction="row" spacing={1} sx={{ mb: 1 }}>
                  <Chip size="small" label={`1M ${f.pct(m1, 1)}`} />
                  {dist != null && <Chip size="small" color={dist <= 0 ? 'success' : 'default'} label={dist <= 0 ? '✓ poniżej ceny docelowej' : `do celu ${f.pct(-dist, 1)}`} />}
                </Stack>
                {it.target > 0 && <LinearProgress variant="determinate" value={Math.max(0, Math.min(100, 100 - (dist ?? 0) * 5))} color={dist != null && dist <= 0 ? 'success' : 'primary'} sx={{ height: 6, borderRadius: 3, mb: 1 }} />}
                <TextField size="small" fullWidth variant="standard" placeholder="Notatka…" value={it.note} onChange={(e) => setItems(items.map((x) => (x.ticker === it.ticker ? { ...x, note: e.target.value } : x)))} />
                <Box sx={{ display: 'flex', justifyContent: 'space-between', mt: 1 }}>
                  <Button size="small" startIcon={<ShoppingCart />} component={RouterLink} to={`/labs/quick-add?q=kup 1 ${it.ticker} po ${last.toFixed(2)}`}>Kup</Button>
                  <IconButton size="small" onClick={() => setItems(items.filter((x) => x.ticker !== it.ticker))}><Delete fontSize="small" /></IconButton>
                </Box>
              </CardContent>
            </Card>
          );
        })}
      </Box>
    </Box>
  );
}
