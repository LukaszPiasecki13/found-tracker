import { useEffect, useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Box, Button, IconButton, MenuItem, Select, Stack, Typography } from '@mui/material';
import { ChevronLeft, ChevronRight, Pause, PlayArrow } from '@mui/icons-material';
import { ACCOUNT_SERIES, DAYS, FX, OPERATIONS, POSITIONS, PRICES, assetByTicker, dayIndex, monthlyReturns } from '../mock/data';
import { MONTHS_PL, useFmt } from '../LabsContext';
import { IdeaNote, PageHeader } from '../ui';

const GRADS = [
  'linear-gradient(135deg,#0f766e,#14b8a6)',
  'linear-gradient(135deg,#7c3aed,#db2777)',
  'linear-gradient(135deg,#1d4ed8,#06b6d4)',
  'linear-gradient(135deg,#b45309,#f59e0b)',
  'linear-gradient(135deg,#15803d,#84cc16)',
  'linear-gradient(135deg,#be123c,#f97316)',
  'linear-gradient(135deg,#111827,#4b5563)',
];

export default function WrappedPage() {
  const f = useFmt();
  const [year, setYear] = useState(2025);
  const [i, setI] = useState(0);
  const [play, setPlay] = useState(true);

  const st = useMemo(() => {
    const ys = String(year);
    const s = ACCOUNT_SERIES.filter((p) => p.date.startsWith(ys));
    const prev = ACCOUNT_SERIES[ACCOUNT_SERIES.indexOf(s[0]) - 1] ?? s[0];
    const twr = (s[s.length - 1].index / prev.index - 1) * 100;
    const ops = OPERATIONS.filter((o) => o.date.startsWith(ys));
    const deposits = ops.filter((o) => o.type === 'deposit').reduce((a, o) => a + o.amount * FX[o.ccy][dayIndex[o.date]], 0);
    const divs = ops.filter((o) => o.type === 'dividend').reduce((a, o) => a + o.amount * FX[o.ccy][dayIndex[o.date]], 0);
    const i0 = DAYS.findIndex((d) => d.startsWith(ys));
    const i1 = DAYS.length - 1 - [...DAYS].reverse().findIndex((d) => d.startsWith(ys));
    const perf = [...new Set(POSITIONS.map((p) => p.ticker))].filter((t) => assetByTicker[t].cls !== 'Obligacje').map((t) => ({ t, r: (PRICES[t][i1] / PRICES[t][i0] - 1) * 100 })).sort((a, b) => b.r - a.r);
    const mr = monthlyReturns(s).sort((a, b) => b.ret - a.ret);
    const buys = ops.filter((o) => o.type === 'buy');
    const fav = Object.entries(buys.reduce<Record<string, number>>((m, o) => ({ ...m, [o.ticker!]: (m[o.ticker!] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1])[0];
    const depMonths = new Set(ops.filter((o) => o.type === 'deposit').map((o) => o.date.slice(5, 7))).size;
    return { twr, ops: ops.length, deposits, divs, best: perf[0], worst: perf[perf.length - 1], bestMonth: mr[0], fav, depMonths, profit: s[s.length - 1].profit - prev.profit };
  }, [year]);

  const slides = [
    { k: 'Twój rok w FundTracker', big: String(year), small: 'Gotowy na podsumowanie? Kliknij strzałkę →' },
    { k: 'Twój portfel urósł o', big: f.pct(st.twr, 1), small: `TWR za cały rok · zysk ${f.money(st.profit, { sign: true })}` },
    { k: 'Odkładałeś regularnie', big: `${st.depMonths}/12`, small: `miesięcy z wpłatą · razem ${f.money(st.deposits)}` },
    { k: 'Gwiazda roku', big: st.best.t, small: `${assetByTicker[st.best.t].name} · ${f.pct(st.best.r, 1)} w ${year}` },
    { k: 'Dywidendy zapłaciły Ci', big: f.money(st.divs), small: `To ${f.money(st.divs / 12)} miesięcznie „pensji” od spółek` },
    { k: 'Najlepszy miesiąc', big: `${MONTHS_PL[st.bestMonth.month - 1]}`, small: `${f.pct(st.bestMonth.ret, 1)} · a ${st.worst.t} przypomniał, że rynek nie zawsze rośnie (${f.pct(st.worst.r, 0)})` },
    { k: 'Twój ulubiony zakup', big: st.fav?.[0] ?? '—', small: `kupiony ${st.fav?.[1] ?? 0}× · łącznie ${st.ops} operacji w roku` },
  ];

  useEffect(() => {
    if (!play) return;
    const h = setInterval(() => setI((x) => (x + 1) % slides.length), 3500);
    return () => clearInterval(h);
  }, [play, slides.length]);

  const s = slides[i];
  return (
    <Box>
      <PageHeader title="Podsumowanie roku" subtitle="Slajdy w stylu „Wrapped” generowane z księgi — powód, żeby wrócić do aplikacji w grudniu i pochwalić się (bez kwot) znajomym." tags={['Motywacja', 'grywalizacja']}
        actions={
          <Select size="small" value={year} onChange={(e) => { setYear(Number(e.target.value)); setI(0); }}>
            {[2023, 2024, 2025].map((y) => <MenuItem key={y} value={y}>{y}</MenuItem>)}
          </Select>
        }
      />
      <IdeaNote>Regularność jest najważniejszą cechą inwestora DCA, a nic jej nie nagradza. Podsumowanie roku jest tanie (dane już są), viralowe i buduje nawyk. Wariant: miesięczny e-mail „Twój listopad”.</IdeaNote>
      <Box sx={{ maxWidth: 420, mx: 'auto' }}>
        <Stack direction="row" spacing={0.5} sx={{ mb: 1 }}>
          {slides.map((_, k) => <Box key={k} onClick={() => setI(k)} sx={{ flex: 1, height: 4, borderRadius: 2, bgcolor: k <= i ? 'text.primary' : 'action.disabled', cursor: 'pointer' }} />)}
        </Stack>
        <Box sx={{ height: 600, borderRadius: 6, background: GRADS[i % GRADS.length], color: '#fff', p: 4, display: 'flex', flexDirection: 'column', justifyContent: 'center', position: 'relative', overflow: 'hidden', transition: 'background 400ms' }}>
          <Box sx={{ position: 'absolute', width: 300, height: 300, borderRadius: '50%', bgcolor: 'rgba(255,255,255,0.08)', top: -80, right: -100 }} />
          <Box sx={{ position: 'absolute', width: 200, height: 200, borderRadius: '50%', bgcolor: 'rgba(255,255,255,0.06)', bottom: -60, left: -60 }} />
          <Typography sx={{ fontSize: 22, fontWeight: 600, opacity: 0.9 }}>{s.k}</Typography>
          <Typography key={i} sx={{ fontSize: s.big.length > 8 ? 52 : 84, fontWeight: 900, lineHeight: 1.05, my: 2, '@keyframes pop': { from: { transform: 'scale(0.6)', opacity: 0 }, to: { transform: 'scale(1)', opacity: 1 } }, animation: 'pop 500ms ease-out' }}>{s.big}</Typography>
          <Typography sx={{ fontSize: 18, opacity: 0.92 }}>{s.small}</Typography>
          {i === slides.length - 1 && <Button component={RouterLink} to="/labs/share" variant="contained" sx={{ mt: 4, bgcolor: '#fff', color: '#111', alignSelf: 'flex-start', '&:hover': { bgcolor: '#eee' } }}>Udostępnij (bez kwot)</Button>}
          <Typography sx={{ position: 'absolute', bottom: 20, left: 32, opacity: 0.7, fontWeight: 700 }}>FundTracker</Typography>
        </Box>
        <Stack direction="row" sx={{ justifyContent: 'center', mt: 1 }}>
          <IconButton onClick={() => setI((i - 1 + slides.length) % slides.length)}><ChevronLeft /></IconButton>
          <IconButton onClick={() => setPlay(!play)}>{play ? <Pause /> : <PlayArrow />}</IconButton>
          <IconButton onClick={() => setI((i + 1) % slides.length)}><ChevronRight /></IconButton>
        </Stack>
      </Box>
    </Box>
  );
}
