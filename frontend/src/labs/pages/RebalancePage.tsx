import { useMemo, useState } from 'react';
import { Box, Button, Chip, MenuItem, Select, Slider, Table, TableBody, TableCell, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup, Typography, useTheme } from '@mui/material';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CASH, FX, PORTFOLIOS, POSITIONS, assetByTicker, fxNow } from '../mock/data';
import { MONTHS_PL, useFmt } from '../LabsContext';
import { Grid2, IdeaNote, PageHeader, Panel } from '../ui';

export default function RebalancePage() {
  const t = useTheme();
  const f = useFmt();
  const [pid, setPid] = useState('etf');
  const pf = PORTFOLIOS.find((p) => p.id === pid)!;
  const [targets, setTargets] = useState<Record<string, Record<string, number>>>(() =>
    Object.fromEntries(PORTFOLIOS.map((p) => [p.id, Object.fromEntries(Object.entries(p.targets).map(([k, v]) => [k, Math.round(v * 100)]))]))
  );
  const [cash, setCash] = useState(1500);
  const [mode, setMode] = useState<'buyonly' | 'full'>('buyonly');
  const tg = targets[pid];
  const sum = Object.values(tg).reduce((s, v) => s + v, 0);

  const plan = useMemo(() => {
    const n = FX.PLN.length - 1;
    const rows = Object.keys(tg).map((tk) => {
      const a = assetByTicker[tk];
      const pos = POSITIONS.find((p) => p.portfolioId === pid && p.ticker === tk);
      const unit = pos ? pos.price * (FX[a.ccy][n] / fxNow(pf.ccy)) : 0;
      const value = pos ? pos.valuePLN / fxNow(pf.ccy) : 0;
      const avgUnit = pos ? (pos.costPLN / pos.qty) / fxNow(pf.ccy) : 0;
      return { tk, unit, value, avgUnit, w: tg[tk] / (sum || 1) };
    });
    const total = rows.reduce((s, r) => s + r.value, 0) + Math.max(CASH[pid], 0) + cash;
    const avail = cash + Math.max(CASH[pid], 0);
    let res;
    if (mode === 'full') {
      res = rows.map((r) => {
        const targetV = total * r.w;
        const diff = targetV - r.value;
        const q = r.unit ? Math.trunc(diff / r.unit) : 0;
        return { ...r, targetV, q, amount: q * r.unit, tax: q < 0 ? Math.max(0, -q * (r.unit - r.avgUnit) * 0.19) : 0 };
      });
    } else {
      // Only buy: distribute new cash to underweight assets, largest gap first.
      const gaps = rows.map((r) => ({ ...r, gap: Math.max(0, total * r.w - r.value) }));
      const gapSum = gaps.reduce((s, g) => s + g.gap, 0) || 1;
      res = gaps.map((g) => {
        const budget = (avail * g.gap) / gapSum;
        const q = g.unit ? Math.floor(budget / g.unit) : 0;
        return { ...g, targetV: total * g.w, q, amount: q * g.unit, tax: 0 };
      });
    }
    return {
      total,
      rows: res.map((r) => ({ ...r, cur: (r.value / total) * 100, after: ((r.value + r.amount) / total) * 100, tgt: r.w * 100 })),
    };
  }, [tg, sum, pid, pf.ccy, cash, mode]);

  const dcaSchedule = useMemo(() => {
    const vals = Object.fromEntries(plan.rows.map((r) => [r.tk, r.value + r.amount]));
    const out: { m: string; tk: string }[] = [];
    for (let i = 0; i < 6; i++) {
      const tot = Object.values(vals).reduce((s, v) => s + v, 0) + pf.monthly;
      const pick = plan.rows.map((r) => ({ tk: r.tk, gap: tot * (r.tgt / 100) - vals[r.tk] })).sort((a, b) => b.gap - a.gap)[0];
      vals[pick.tk] += pf.monthly;
      out.push({ m: MONTHS_PL[(11 + i) % 12], tk: pick.tk });
    }
    return out;
  }, [plan, pf.monthly]);

  const loc = (v: number) => f.local(v, pf.ccy, 0);

  return (
    <Box>
      <PageHeader title="Rebalansing i plan wpłat" subtitle="Ustaw docelowe wagi, wpisz kwotę wpłaty — dostajesz listę zleceń z liczbą sztuk i skutkiem podatkowym." tags={['Planowanie', 'DCA']}
        actions={
          <Select size="small" value={pid} onChange={(e) => setPid(e.target.value)}>
            {PORTFOLIOS.filter((p) => Object.keys(p.targets).length > 1).map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
          </Select>
        }
      />
      <IdeaNote>
        Portfel DCA co miesiąc wymaga tego samego rachunku: „co dokupić, żeby wrócić do proporcji?”. Tryb <b>„tylko dokupuj”</b> nie generuje sprzedaży (zero podatku),
        tryb pełny pokazuje podatek Belki od sprzedawanych partii FIFO. Docelowe wagi zapisane przy Portfelu zasilają też Insighty i alerty.
      </IdeaNote>
      <Grid2 cols={{ xs: 1, lg: 3 }}>
        <Panel title="Docelowe wagi" subtitle={sum === 100 ? 'Suma 100% ✓' : `Suma ${sum}% — normalizuję do 100%`}>
          {Object.keys(tg).map((tk) => (
            <Box key={tk} sx={{ mb: 1 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{tk} <Typography component="span" variant="caption" color="text.secondary">{assetByTicker[tk].name}</Typography></Typography>
                <Typography variant="body2">{tg[tk]}%</Typography>
              </Box>
              <Slider size="small" value={tg[tk]} min={0} max={100} onChange={(_, v) => setTargets({ ...targets, [pid]: { ...tg, [tk]: v as number } })} />
            </Box>
          ))}
          <Button size="small" onClick={() => setTargets({ ...targets, [pid]: Object.fromEntries(Object.keys(tg).map((k) => [k, Math.round(100 / Object.keys(tg).length)])) })}>Równe wagi</Button>
        </Panel>
        <Box sx={{ gridColumn: { lg: 'span 2' } }}>
          <Panel
            title="Zlecenia do wykonania"
            action={
              <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
                <TextField size="small" type="number" label={`Nowa wpłata (${pf.ccy})`} value={cash} onChange={(e) => setCash(Number(e.target.value) || 0)} sx={{ width: 170 }} />
                <ToggleButtonGroup size="small" exclusive value={mode} onChange={(_, v) => v && setMode(v)}>
                  <ToggleButton value="buyonly">Tylko dokupuj</ToggleButton>
                  <ToggleButton value="full">Pełny rebalans</ToggleButton>
                </ToggleButtonGroup>
              </Box>
            }
          >
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Walor</TableCell><TableCell align="right">Teraz</TableCell><TableCell align="right">Cel</TableCell><TableCell align="right">Po</TableCell>
                    <TableCell>Zlecenie</TableCell><TableCell align="right">Kwota</TableCell><TableCell align="right">Podatek</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {plan.rows.map((r) => (
                    <TableRow key={r.tk}>
                      <TableCell sx={{ fontWeight: 700 }}>{r.tk}</TableCell>
                      <TableCell align="right">{r.cur.toFixed(1)}%</TableCell>
                      <TableCell align="right">{r.tgt.toFixed(1)}%</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 600 }}>{r.after.toFixed(1)}%</TableCell>
                      <TableCell>{r.q === 0 ? <Chip size="small" label="—" /> : <Chip size="small" color={r.q > 0 ? 'success' : 'error'} label={`${r.q > 0 ? 'KUP' : 'SPRZEDAJ'} ${Math.abs(r.q)} szt.`} />}</TableCell>
                      <TableCell align="right">{r.q ? loc(Math.abs(r.amount)) : '—'}</TableCell>
                      <TableCell align="right">{r.tax ? loc(r.tax) : '—'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
            <Box sx={{ height: 220, mt: 2 }}>
              <ResponsiveContainer>
                <BarChart data={plan.rows}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={t.palette.divider} />
                  <XAxis dataKey="tk" fontSize={12} stroke={t.palette.text.secondary} />
                  <YAxis unit="%" fontSize={12} stroke={t.palette.text.secondary} width={40} />
                  <Tooltip formatter={(v) => `${Number(v).toFixed(1)}%`} />
                  <Legend />
                  <Bar dataKey="cur" name="Teraz" fill={t.palette.text.disabled} isAnimationActive={false} />
                  <Bar dataKey="tgt" name="Cel" fill={t.palette.secondary.main} isAnimationActive={false} />
                  <Bar dataKey="after" name="Po zleceniach" fill={t.palette.primary.main} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </Box>
          </Panel>
        </Box>
      </Grid2>
      <Box sx={{ mt: 2 }}>
        <Panel title="Plan DCA na 6 miesięcy" subtitle={`Wpłata ${loc(pf.monthly)} / mies. — co kupić, żeby zbliżać się do celu bez sprzedaży`}>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(3, 1fr)', md: 'repeat(6, 1fr)' }, gap: 1 }}>
            {dcaSchedule.map((d, i) => (
              <Box key={i} sx={{ p: 1.5, borderRadius: 2, border: 1, borderColor: 'divider', textAlign: 'center' }}>
                <Typography variant="caption" color="text.secondary">{d.m}</Typography>
                <Typography variant="h6">{d.tk}</Typography>
                <Typography variant="caption">{loc(pf.monthly)}</Typography>
              </Box>
            ))}
          </Box>
        </Panel>
      </Box>
    </Box>
  );
}
