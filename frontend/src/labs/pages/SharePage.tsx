import { useMemo, useState } from 'react';
import { Alert, Box, Button, FormControlLabel, MenuItem, Select, Snackbar, Stack, Switch, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { ContentCopy, Download, Link as LinkIcon } from '@mui/icons-material';
import { Area, AreaChart, Cell, Pie, PieChart, ResponsiveContainer, YAxis } from 'recharts';
import { ACCOUNT_SERIES, BENCHMARKS, DAYS, PALETTE, POSITIONS, sliceByRange, thin } from '../mock/data';
import { IdeaNote, PageHeader, Panel } from '../ui';

const THEMES: Record<string, string> = {
  morski: 'linear-gradient(135deg,#064e3b,#0d9488)',
  nocny: 'linear-gradient(135deg,#0f172a,#312e81)',
  zachód: 'linear-gradient(135deg,#9a3412,#db2777)',
};

export default function SharePage() {
  const [range, setRange] = useState('1Y');
  const [showChart, setShowChart] = useState(true);
  const [showAlloc, setShowAlloc] = useState(true);
  const [showBench, setShowBench] = useState(true);
  const [showTop, setShowTop] = useState(false);
  const [theme, setTheme] = useState('morski');
  const [nick, setNick] = useState('inwestor_dca');
  const [expiry, setExpiry] = useState('30');
  const [toast, setToast] = useState('');

  const d = useMemo(() => {
    const s = sliceByRange(ACCOUNT_SERIES, range);
    const i0 = DAYS.indexOf(s[0].date);
    const twr = (s[s.length - 1].index / s[0].index - 1) * 100;
    const b = (BENCHMARKS[1].series[DAYS.length - 1] / BENCHMARKS[1].series[i0] - 1) * 100;
    const m = new Map<string, number>();
    for (const p of POSITIONS) m.set(p.cls, (m.get(p.cls) ?? 0) + p.valuePLN);
    const tot = [...m.values()].reduce((a, v) => a + v, 0);
    return { chart: thin(s, 80).map((p) => ({ v: p.index })), twr, b, alloc: [...m.entries()].map(([name, v]) => ({ name, v: (v / tot) * 100 })), top: [...POSITIONS].sort((a, b) => b.unrealizedPct - a.unrealizedPct).slice(0, 3) };
  }, [range]);

  return (
    <Box>
      <PageHeader title="Udostępnianie bez kwot" subtitle="Karta do social mediów i publiczny link tylko do odczytu — pokazują procenty i proporcje, nigdy kwot." tags={['Społeczność']} />
      <IdeaNote>Inwestorzy chętnie dzielą się wynikiem na forach i X, ale nie wartością majątku. Karta z TWR, wykresem znormalizowanym do 100 i alokacją w % odpowiada na tę potrzebę, a każde udostępnienie to darmowa reklama aplikacji. Link read-only z datą ważności — bez kont gości.</IdeaNote>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '360px 1fr' }, gap: 2 }}>
        <Panel title="Co pokazać">
          <Stack spacing={1}>
            <ToggleButtonGroup size="small" exclusive value={range} onChange={(_, v) => v && setRange(v)}>
              {['YTD', '1Y', '3Y', 'MAX'].map((r) => <ToggleButton key={r} value={r}>{r}</ToggleButton>)}
            </ToggleButtonGroup>
            <TextField size="small" label="Podpis" value={nick} onChange={(e) => setNick(e.target.value)} />
            <FormControlLabel control={<Switch checked={showChart} onChange={(e) => setShowChart(e.target.checked)} />} label="Wykres (indeks 100)" />
            <FormControlLabel control={<Switch checked={showBench} onChange={(e) => setShowBench(e.target.checked)} />} label="Porównanie z S&P 500" />
            <FormControlLabel control={<Switch checked={showAlloc} onChange={(e) => setShowAlloc(e.target.checked)} />} label="Alokacja w %" />
            <FormControlLabel control={<Switch checked={showTop} onChange={(e) => setShowTop(e.target.checked)} />} label="Top 3 pozycje (tylko % zysku)" />
            <FormControlLabel control={<Switch checked disabled />} label="Ukryj kwoty (zawsze)" />
            <Select size="small" value={theme} onChange={(e) => setTheme(e.target.value)}>
              {Object.keys(THEMES).map((k) => <MenuItem key={k} value={k}>Motyw: {k}</MenuItem>)}
            </Select>
            <Typography variant="subtitle2" sx={{ pt: 1 }}>Link tylko do odczytu</Typography>
            <Select size="small" value={expiry} onChange={(e) => setExpiry(e.target.value)}>
              <MenuItem value="1">Ważny 24 h</MenuItem>
              <MenuItem value="30">Ważny 30 dni</MenuItem>
              <MenuItem value="0">Bez limitu (można odwołać)</MenuItem>
            </Select>
            <Stack direction="row" spacing={1}>
              <Button variant="contained" startIcon={<Download />} onClick={() => setToast('Wersja produkcyjna: eksport karty do PNG (html-to-image).')}>PNG</Button>
              <Button variant="outlined" startIcon={<ContentCopy />} onClick={() => { void navigator.clipboard?.writeText('https://fundtracker.app/s/k7Q2xa9'); setToast('Skopiowano link: fundtracker.app/s/k7Q2xa9 (demo)'); }}>Kopiuj link</Button>
            </Stack>
          </Stack>
        </Panel>
        <Box sx={{ display: 'flex', justifyContent: 'center' }}>
          <Box sx={{ width: 520, maxWidth: '100%', aspectRatio: '1 / 1', borderRadius: 6, p: 4, color: '#fff', background: THEMES[theme], display: 'flex', flexDirection: 'column', boxShadow: '0 20px 50px rgba(0,0,0,0.25)' }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Typography sx={{ fontWeight: 700, opacity: 0.85 }}>@{nick}</Typography>
              <Typography variant="caption" sx={{ opacity: 0.7 }}>{range} · do 27.11.2026</Typography>
            </Box>
            <Typography sx={{ fontSize: 64, fontWeight: 900, lineHeight: 1, mt: 2 }}>{d.twr >= 0 ? '+' : ''}{d.twr.toFixed(1).replace('.', ',')}%</Typography>
            <Typography sx={{ opacity: 0.85 }}>stopa zwrotu (TWR){showBench && ` · S&P 500: ${d.b >= 0 ? '+' : ''}${d.b.toFixed(1).replace('.', ',')}%`}</Typography>
            {showChart && (
              <Box sx={{ flex: 1, minHeight: 100, mx: -2, my: 1 }}>
                <ResponsiveContainer>
                  <AreaChart data={d.chart}>
                    <YAxis hide domain={['auto', 'auto']} />
                    <Area dataKey="v" stroke="#fff" fill="#fff" fillOpacity={0.15} strokeWidth={2.5} dot={false} isAnimationActive={false} />
                  </AreaChart>
                </ResponsiveContainer>
              </Box>
            )}
            <Box sx={{ display: 'flex', gap: 2, alignItems: 'center', mt: 'auto' }}>
              {showAlloc && (
                <>
                  <Box sx={{ width: 80, height: 80 }}>
                    <ResponsiveContainer>
                      <PieChart>
                        <Pie data={d.alloc} dataKey="v" innerRadius={22} outerRadius={38} stroke="none" isAnimationActive={false}>
                          {d.alloc.map((_, i) => <Cell key={i} fill={['#fff', 'rgba(255,255,255,0.6)', 'rgba(255,255,255,0.3)'][i] ?? PALETTE[i]} />)}
                        </Pie>
                      </PieChart>
                    </ResponsiveContainer>
                  </Box>
                  <Box>{d.alloc.map((a) => <Typography key={a.name} variant="body2">{a.name} {a.v.toFixed(0)}%</Typography>)}</Box>
                </>
              )}
              {showTop && (
                <Box sx={{ ml: 'auto', textAlign: 'right' }}>
                  {d.top.map((p) => <Typography key={p.ticker} variant="body2"><b>{p.ticker}</b> +{p.unrealizedPct.toFixed(0)}%</Typography>)}
                </Box>
              )}
            </Box>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mt: 2, opacity: 0.75 }}><LinkIcon fontSize="small" /><Typography variant="caption">fundtracker.app — śledź portfel uczciwie</Typography></Box>
          </Box>
        </Box>
      </Box>
      <Snackbar open={!!toast} autoHideDuration={3000} onClose={() => setToast('')}><Alert severity="success" onClose={() => setToast('')}>{toast}</Alert></Snackbar>
    </Box>
  );
}
