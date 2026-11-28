import { useMemo, useState } from 'react';
import { Alert, Box, Chip, MenuItem, Select, Slider, Table, TableBody, TableCell, TableHead, TableRow, Typography, alpha, useTheme } from '@mui/material';
import { DAYS, FX, LOTS, OPERATIONS, POSITIONS, REALIZED, assetByTicker, dayIndex, portfolioById } from '../mock/data';
import { fmtDate, useFmt } from '../LabsContext';
import { Grid2, IdeaNote, Kpi, PageHeader, Panel } from '../ui';

const TAX = 0.19;

export default function TaxPage() {
  const t = useTheme();
  const f = useFmt();
  const candidates = POSITIONS.filter((p) => LOTS.filter((l) => l.portfolioId === p.portfolioId && l.ticker === p.ticker && l.qty > 0).length > 1);
  const [key, setKey] = useState(`${candidates[0].portfolioId}:${candidates[0].ticker}`);
  const pos = POSITIONS.find((p) => `${p.portfolioId}:${p.ticker}` === key)!;
  const [sellQty, setSellQty] = useState(Math.round(pos.qty / 2));
  const a = assetByTicker[pos.ticker];
  const n = DAYS.length - 1;
  const fxN = FX[a.ccy][n];

  const lots = useMemo(() => LOTS.filter((l) => l.portfolioId === pos.portfolioId && l.ticker === pos.ticker && l.qty > 0), [pos]);
  const sim = useMemo(() => {
    let left = Math.min(sellQty, pos.qty);
    let cost = 0;
    const used: Record<number, number> = {};
    for (const l of lots) {
      if (left <= 0) break;
      const take = Math.min(l.qty, left);
      used[l.id] = take;
      cost += take * l.price * l.fxAtBuy;
      left -= take;
    }
    const q = Math.min(sellQty, pos.qty);
    const proceeds = q * pos.price * fxN;
    const fee = Math.max(proceeds * 0.0019, 5);
    const gain = proceeds - fee - cost;
    const avgCost = q * (pos.costPLN / pos.qty);
    const gainAvg = proceeds - fee - avgCost;
    return { used, cost, proceeds, fee, gain, tax: Math.max(0, gain) * TAX, gainAvg, taxAvg: Math.max(0, gainAvg) * TAX };
  }, [sellQty, lots, pos, fxN]);

  const pit = useMemo(() => {
    return [2024, 2025, 2026].map((y) => {
      const r = REALIZED.filter((x) => x.date.startsWith(String(y)));
      const revenue = r.reduce((s, x) => s + x.proceedsPLN, 0);
      const costs = r.reduce((s, x) => s + x.costPLN, 0);
      const income = revenue - costs;
      const divForeign = OPERATIONS.filter((o) => o.type === 'dividend' && o.date.startsWith(String(y)) && assetByTicker[o.ticker!].ccy !== 'PLN');
      const grossForeign = divForeign.reduce((s, o) => s + (o.amount / 0.81) * FX[o.ccy][dayIndex[o.date]], 0);
      const extra = grossForeign * (0.19 - 0.15);
      return { y, revenue, costs, income, tax: Math.max(0, income) * TAX, grossForeign, extra };
    });
  }, []);

  const losers = POSITIONS.filter((p) => p.unrealizedPLN < 0).sort((x, y) => x.unrealizedPLN - y.unrealizedPLN);
  const gains2026 = pit[2].income;

  return (
    <Box>
      <PageHeader title="Partie FIFO i podatek Belki" subtitle="Każda pozycja to partie zakupu. Zobacz, które zejdą przy sprzedaży, ile zapłacisz podatku i jak wygląda szkic PIT-38." tags={['Podatki', 'ADR biz. 0002 FIFO']}
        actions={
          <Select size="small" value={key} onChange={(e) => { setKey(e.target.value); const p = POSITIONS.find((x) => `${x.portfolioId}:${x.ticker}` === e.target.value)!; setSellQty(Math.round(p.qty / 2)); }}>
            {candidates.map((p) => <MenuItem key={p.portfolioId + p.ticker} value={`${p.portfolioId}:${p.ticker}`}>{p.ticker} · {portfolioById[p.portfolioId].name}</MenuItem>)}
          </Select>
        }
      />
      <IdeaNote>
        Backend liczy koszt metodą FIFO na partiach (ADR biz. 0002), ale użytkownik tego nie widzi. Polski fiskus wymaga FIFO dla papierów wartościowych — symulator pokazuje,
        że <b>podatek od sprzedaży zależy od tego, które partie zejdą</b>, a nie od średniej ceny. Szkic PIT-38 to funkcja, za którą użytkownicy płacą u konkurencji.
      </IdeaNote>
      <Grid2 cols={{ xs: 1, lg: 3 }}>
        <Box sx={{ gridColumn: { lg: 'span 2' } }}>
          <Panel title={`Partie: ${pos.ticker} (${pos.name})`} subtitle={`${lots.length} partii · podświetlone zejdą przy sprzedaży ${f.qty(Math.min(sellQty, pos.qty))} szt.`}>
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead><TableRow><TableCell>Data zakupu</TableCell><TableCell align="right">Ilość</TableCell><TableCell align="right">Cena</TableCell><TableCell align="right">Kurs</TableCell><TableCell align="right">Koszt PLN</TableCell><TableCell align="right">Zysk dziś</TableCell><TableCell>Sprzedaż</TableCell></TableRow></TableHead>
                <TableBody>
                  {lots.map((l) => {
                    const cost = l.qty * l.price * l.fxAtBuy;
                    const val = l.qty * pos.price * fxN;
                    const used = sim.used[l.id];
                    return (
                      <TableRow key={l.id} sx={{ bgcolor: used ? alpha(t.palette.warning.main, 0.12) : undefined }}>
                        <TableCell>{fmtDate(l.date)}</TableCell>
                        <TableCell align="right">{f.qty(l.qty)}{l.qty !== l.qtyInitial && <Typography component="span" variant="caption" color="text.secondary"> / {l.qtyInitial}</Typography>}</TableCell>
                        <TableCell align="right">{f.local(l.price, a.ccy)}</TableCell>
                        <TableCell align="right">{a.ccy === 'PLN' ? '—' : l.fxAtBuy.toFixed(4)}</TableCell>
                        <TableCell align="right">{f.money(cost, { decimals: 2 })}</TableCell>
                        <TableCell align="right" sx={{ color: val >= cost ? 'success.main' : 'error.main', fontWeight: 600 }}>{f.money(val - cost, { sign: true, decimals: 2 })}</TableCell>
                        <TableCell>{used ? <Chip size="small" color="warning" label={`− ${used} szt.`} /> : ''}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </Box>
          </Panel>
        </Box>
        <Panel title="Symulator sprzedaży">
          <Typography variant="body2">Sprzedaj: <b>{f.qty(Math.min(sellQty, pos.qty))}</b> z {f.qty(pos.qty)} szt. po {f.local(pos.price, a.ccy)}</Typography>
          <Slider value={sellQty} min={1} max={pos.qty} onChange={(_, v) => setSellQty(v as number)} />
          {[
            ['Przychód', f.money(sim.proceeds, { decimals: 2 })],
            ['Prowizja', f.money(-sim.fee, { decimals: 2 })],
            ['Koszt partii (FIFO)', f.money(-sim.cost, { decimals: 2 })],
            ['Dochód', f.money(sim.gain, { decimals: 2, sign: true })],
          ].map(([k, v]) => (
            <Box key={k} sx={{ display: 'flex', justifyContent: 'space-between', py: 0.4 }}><Typography variant="body2" color="text.secondary">{k}</Typography><Typography variant="body2" sx={{ fontWeight: 600 }}>{v}</Typography></Box>
          ))}
          <Box sx={{ mt: 1, p: 1.5, borderRadius: 2, bgcolor: alpha(t.palette.error.main, 0.08) }}>
            <Typography variant="body2" color="text.secondary">Podatek Belki (19%)</Typography>
            <Typography variant="h5" sx={{ fontWeight: 800 }}>{f.money(sim.tax, { decimals: 2 })}</Typography>
          </Box>
          <Alert severity="info" sx={{ mt: 1.5 }}>
            Średnią ważoną podatek wyniósłby {f.money(sim.taxAvg, { decimals: 2 })} — różnica {f.money(sim.tax - sim.taxAvg, { sign: true, decimals: 2 })}. Dlatego liczymy partiami.
          </Alert>
        </Panel>
      </Grid2>

      <Typography variant="h6" sx={{ mt: 4, mb: 2 }}>Szkic PIT-38 (dane z księgi)</Typography>
      <Grid2 cols={{ xs: 1, md: 3 }}>
        {pit.map((p) => (
          <Panel key={p.y} title={`Rok ${p.y}`} subtitle={p.y === 2026 ? 'rok w toku — stan na dziś' : 'do złożenia do 30.04 kolejnego roku'}>
            {[
              ['Przychód (poz. 22)', f.money(p.revenue, { decimals: 2 })],
              ['Koszty uzyskania (poz. 23)', f.money(p.costs, { decimals: 2 })],
              ['Dochód / strata', f.money(p.income, { decimals: 2, sign: true })],
              ['Podatek 19%', f.money(p.tax, { decimals: 2 })],
              ['Dywidendy zagr. brutto', f.money(p.grossForeign, { decimals: 2 })],
              ['Dopłata 4% (W-8BEN 15%)', f.money(p.extra, { decimals: 2 })],
            ].map(([k, v]) => (
              <Box key={k} sx={{ display: 'flex', justifyContent: 'space-between', py: 0.4, borderBottom: 1, borderColor: 'divider' }}><Typography variant="body2" color="text.secondary">{k}</Typography><Typography variant="body2" sx={{ fontWeight: 600 }}>{v}</Typography></Box>
            ))}
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>Szkic pomocniczy, nie porada podatkowa. Eksport do CSV / PDF.</Typography>
          </Panel>
        ))}
      </Grid2>

      <Box sx={{ mt: 2 }}>
        <Grid2 cols={{ xs: 1, md: 3 }}>
          <Kpi label="Zysk zrealizowany 2026" value={f.money(gains2026)} />
          <Kpi label="Straty do „zebrania”" value={f.money(losers.reduce((s, p) => s + p.unrealizedPLN, 0))} deltaLabel={`${losers.length} pozycji poniżej kosztu`} />
          <Kpi label="Potencjalna oszczędność" value={f.money(Math.min(gains2026, -losers.reduce((s, p) => s + p.unrealizedPLN, 0)) * TAX)} deltaLabel="sprzedaż + odkup przed 31.12" />
        </Grid2>
      </Box>
    </Box>
  );
}
