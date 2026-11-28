import { useMemo, useState } from 'react';
import { Box, Card, CardContent, Divider, Stack, ToggleButton, ToggleButtonGroup, Typography, useTheme } from '@mui/material';
import { Line, LineChart, ResponsiveContainer, Tooltip, Treemap, YAxis } from 'recharts';
import { DAYS, PORTFOLIOS, POSITIONS, PRICES, assetByTicker, thin } from '../mock/data';
import type { Position } from '../mock/data';
import { useFmt } from '../LabsContext';
import { IdeaNote, PageHeader, Signed, heatColor } from '../ui';

type Period = 'day' | 'month' | 'ytd' | 'total';
const LABEL: Record<Period, string> = { day: 'Dziś', month: '1 miesiąc', ytd: 'Od początku roku', total: 'Od zakupu' };
const SCALE: Record<Period, number> = { day: 3, month: 10, ytd: 30, total: 60 };

interface TileProps {
  x: number; y: number; width: number; height: number; depth: number; name: string; change?: number; ticker?: string;
}

function changeOf(p: Position, period: Period) {
  return period === 'day' ? p.dayChangePct : period === 'month' ? p.monthChangePct : period === 'ytd' ? p.ytdChangePct : p.unrealizedPct;
}

export default function HeatmapPage() {
  const t = useTheme();
  const f = useFmt();
  const dark = t.palette.mode === 'dark';
  const [period, setPeriod] = useState<Period>('day');
  const [group, setGroup] = useState<'portfolio' | 'flat'>('portfolio');
  const [sel, setSel] = useState<Position>(POSITIONS[0]);

  const data = useMemo(() => {
    const leaf = (p: Position) => ({ name: p.ticker, ticker: p.ticker, size: p.valuePLN, change: changeOf(p, period), key: `${p.portfolioId}:${p.ticker}` });
    if (group === 'flat') return POSITIONS.map(leaf);
    return PORTFOLIOS.map((pf) => ({ name: pf.name, children: POSITIONS.filter((p) => p.portfolioId === pf.id).map(leaf) }));
  }, [period, group]);

  const renderTile = (raw: unknown) => {
    const p = raw as TileProps; // Treemap passes the node geometry plus our data fields
    const leafDepth = group === 'flat' ? 1 : 2;
    if (p.depth === 1 && group === 'portfolio') {
      return (
        <g>
          <rect x={p.x} y={p.y} width={p.width} height={p.height} fill="none" stroke={t.palette.background.paper} strokeWidth={4} />
          {p.width > 120 && <text x={p.x + 6} y={p.y + 16} fontSize={11} fill={t.palette.text.secondary} fontWeight={700}>{p.name}</text>}
        </g>
      );
    }
    if (p.depth !== leafDepth) return <g />;
    const ch = p.change ?? 0;
    const pos = POSITIONS.find((x) => x.ticker === p.ticker);
    return (
      <g style={{ cursor: 'pointer' }} onClick={() => pos && setSel(pos)}>
        <rect x={p.x} y={p.y} width={p.width} height={p.height} fill={heatColor(ch, SCALE[period], dark)} stroke={t.palette.background.paper} strokeWidth={2} rx={4} />
        {p.width > 44 && p.height > 30 && (
          <>
            <text x={p.x + p.width / 2} y={p.y + p.height / 2 - 2} textAnchor="middle" fontSize={Math.min(20, p.width / 4)} fontWeight={800} fill={t.palette.text.primary}>{p.name}</text>
            <text x={p.x + p.width / 2} y={p.y + p.height / 2 + 16} textAnchor="middle" fontSize={12} fill={t.palette.text.primary}>{f.pct(ch)}</text>
          </>
        )}
      </g>
    );
  };

  const a = assetByTicker[sel.ticker];
  const price = thin(PRICES[sel.ticker].map((v, i) => ({ d: DAYS[i], v })).slice(-252), 120);

  return (
    <Box>
      <PageHeader
        title="Mapa portfela"
        subtitle="Pole kafelka = udział w wartości konta, kolor = zmiana w okresie. Klik → szczegóły pozycji."
        tags={['Wizualizacja', 'Recharts Treemap']}
        actions={
          <>
            <ToggleButtonGroup size="small" exclusive value={period} onChange={(_, v) => v && setPeriod(v)}>
              {(Object.keys(LABEL) as Period[]).map((k) => <ToggleButton key={k} value={k}>{LABEL[k]}</ToggleButton>)}
            </ToggleButtonGroup>
            <ToggleButtonGroup size="small" exclusive value={group} onChange={(_, v) => v && setGroup(v)}>
              <ToggleButton value="portfolio">Wg portfeli</ToggleButton>
              <ToggleButton value="flat">Płasko</ToggleButton>
            </ToggleButtonGroup>
          </>
        }
      />
      <IdeaNote>
        Tabela pozycji nie pokazuje <b>koncentracji</b> ani tego, <b>co ciągnie wynik</b>. Mapa robi to w sekundę: duży czerwony kafelek = problem, mały zielony = szum.
        Ten sam komponent może działać w zakładce portfela i na telefonie.
      </IdeaNote>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '1fr 340px' }, gap: 2 }}>
        <Card>
          <CardContent>
            <Box sx={{ height: { xs: 380, md: 540 } }}>
              <ResponsiveContainer>
                <Treemap data={data} dataKey="size" aspectRatio={4 / 3} isAnimationActive={false} content={renderTile as never /* custom renderer receives node props */} />
              </ResponsiveContainer>
            </Box>
            <Stack direction="row" spacing={1} sx={{ mt: 1, alignItems: 'center', justifyContent: 'center' }}>
              <Typography variant="caption">-{SCALE[period]}%</Typography>
              {[-1, -0.6, -0.3, 0, 0.3, 0.6, 1].map((x) => <Box key={x} sx={{ width: 28, height: 10, borderRadius: 1, bgcolor: heatColor(x * SCALE[period], SCALE[period], dark) }} />)}
              <Typography variant="caption">+{SCALE[period]}%</Typography>
            </Stack>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <Typography variant="overline" color="text.secondary">{a.cls} · {a.sector} · {a.ccy}</Typography>
            <Typography variant="h5">{sel.ticker} <Typography component="span" color="text.secondary">{sel.name}</Typography></Typography>
            <Typography variant="h4" sx={{ mt: 1, fontWeight: 700 }}>{f.local(sel.price, sel.ccy)}</Typography>
            <Signed value={sel.dayChangePct} label="dziś" />
            <Box sx={{ height: 120, mt: 2 }}>
              <ResponsiveContainer>
                <LineChart data={price}>
                  <YAxis hide domain={['auto', 'auto']} />
                  <Tooltip formatter={(v) => f.local(Number(v), sel.ccy)} labelFormatter={() => ''} />
                  <Line dataKey="v" dot={false} stroke={t.palette.primary.main} strokeWidth={2} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </Box>
            <Divider sx={{ my: 2 }} />
            {[
              ['Ilość', f.qty(sel.qty)],
              ['Średni koszt (FIFO)', f.local(sel.avgCost, sel.ccy)],
              ['Wartość', f.money(sel.valuePLN)],
              ['Udział w koncie', `${sel.weight.toFixed(1)}%`],
              ['Zysk niezrealizowany', f.money(sel.unrealizedPLN, { sign: true })],
              ['  w tym cena', f.money(sel.priceEffectPLN, { sign: true })],
              ['  w tym waluta', f.money(sel.fxEffectPLN, { sign: true })],
              ['Dywidendy otrzymane', f.money(sel.dividendsPLN)],
            ].map(([k, v]) => (
              <Box key={k} sx={{ display: 'flex', justifyContent: 'space-between', py: 0.4 }}>
                <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'pre' }}>{k}</Typography>
                <Typography variant="body2" sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{v}</Typography>
              </Box>
            ))}
          </CardContent>
        </Card>
      </Box>
    </Box>
  );
}
