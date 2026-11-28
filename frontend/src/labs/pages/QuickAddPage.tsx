import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, Box, Button, Card, CardContent, Chip, InputAdornment, Stack, Table, TableBody, TableCell, TableRow, TextField, Typography } from '@mui/material';
import { ArrowForward, Bolt, CheckCircle, KeyboardReturn } from '@mui/icons-material';
import { ASSETS, CASH, DAYS, FX, PORTFOLIOS, POSITIONS, assetByTicker, fxNow, priceNow } from '../mock/data';
import type { Ccy } from '../mock/data';
import { useFmt } from '../LabsContext';
import { IdeaNote, PageHeader, Panel } from '../ui';

interface Parsed {
  type?: 'buy' | 'sell' | 'deposit' | 'withdrawal' | 'dividend';
  qty?: number;
  ticker?: string;
  price?: number;
  amount?: number;
  portfolioId?: string;
  date?: string;
  fee?: number;
  note?: string;
}

const EXAMPLES = [
  'kup 10 CDR po 120 w mBank',
  'sprzedaj 5 NVDA po 140 usa prowizja 1',
  'wpłata 2000 zł mbank wczoraj',
  'kup 3 VWCE etf #dca',
  'dywidenda KO 38,50 usd',
];

function parse(input: string): Parsed {
  const s = input.toLowerCase().replace(',', '.');
  const out: Parsed = {};
  if (/\b(kup|kupno|buy)\b/.test(s)) out.type = 'buy';
  else if (/\b(sprzedaj|sprzedaż|sell)\b/.test(s)) out.type = 'sell';
  else if (/\b(wpłata|wplata|deposit)\b/.test(s)) out.type = 'deposit';
  else if (/\b(wypłata|wyplata|withdraw)\b/.test(s)) out.type = 'withdrawal';
  else if (/\b(dywidenda|dividend)\b/.test(s)) out.type = 'dividend';
  const tk = ASSETS.find((a) => new RegExp(`\\b${a.ticker.toLowerCase()}\\b`).test(s) || s.includes(a.name.toLowerCase()));
  if (tk) out.ticker = tk.ticker;
  const qty = s.match(/(?:kup|sprzedaj|buy|sell)\s+(\d+(?:\.\d+)?)/);
  if (qty) out.qty = Number(qty[1]);
  const price = s.match(/(?:po|@|price)\s*(\d+(?:\.\d+)?)/);
  if (price) out.price = Number(price[1]);
  const fee = s.match(/prowizja\s*(\d+(?:\.\d+)?)/);
  if (fee) out.fee = Number(fee[1]);
  if (out.type === 'deposit' || out.type === 'withdrawal' || out.type === 'dividend') {
    const am = s.match(/(\d+(?:\.\d+)?)/);
    if (am) out.amount = Number(am[1]);
  }
  if (/mbank|gpw/.test(s)) out.portfolioId = 'gpw';
  else if (/\betf\b|dca/.test(s)) out.portfolioId = 'etf';
  else if (/\busa\b/.test(s)) out.portfolioId = 'usa';
  else if (/\bike\b|obligac/.test(s)) out.portfolioId = 'ike';
  else if (out.ticker) out.portfolioId = POSITIONS.find((p) => p.ticker === out.ticker)?.portfolioId;
  out.date = /wczoraj/.test(s) ? DAYS[DAYS.length - 2] : DAYS[DAYS.length - 1];
  const tag = s.match(/#(\w+)/);
  if (tag) out.note = `#${tag[1]}`;
  if (out.type === 'buy' && out.ticker && out.price == null) out.price = priceNow(out.ticker);
  return out;
}

export default function QuickAddPage() {
  const f = useFmt();
  const [params] = useSearchParams();
  const [text, setText] = useState(params.get('q') ?? EXAMPLES[0]);
  const [saved, setSaved] = useState<string[]>([]);
  const ref = useRef<HTMLInputElement>(null);
  const p = useMemo(() => parse(text), [text]);

  useEffect(() => {
    ref.current?.focus();
  }, []);

  const pf = p.portfolioId ? PORTFOLIOS.find((x) => x.id === p.portfolioId) : undefined;
  const a = p.ticker ? assetByTicker[p.ticker] : undefined;
  const pos = POSITIONS.find((x) => x.portfolioId === p.portfolioId && x.ticker === p.ticker);
  let cashDelta = 0;
  let warn: string | null = null;
  if (pf && a && p.qty && p.price && (p.type === 'buy' || p.type === 'sell')) {
    const n = DAYS.length - 1;
    const v = p.qty * p.price * (FX[a.ccy][n] / fxNow(pf.ccy));
    cashDelta = p.type === 'buy' ? -(v + (p.fee ?? 0)) : v - (p.fee ?? 0);
    if (p.type === 'buy' && CASH[pf.id] + cashDelta < -0.5) warn = 'Za mało gotówki — zakup zejdzie poniżej zera salda (tolerancja 0,50 wg ADR 0021). Dodać automatyczną wpłatę?';
    if (p.type === 'sell' && (!pos || pos.qty < p.qty)) warn = `Nie masz tylu sztuk ${p.ticker} w tym portfelu (posiadasz ${pos?.qty ?? 0}).`;
  } else if (pf && p.amount) {
    cashDelta = p.type === 'withdrawal' ? -p.amount : p.amount;
  }
  const missing = [
    !p.type && 'typ operacji',
    !pf && 'portfel',
    (p.type === 'buy' || p.type === 'sell') && !p.ticker && 'walor',
    (p.type === 'buy' || p.type === 'sell') && !p.qty && 'ilość',
    (p.type === 'deposit' || p.type === 'withdrawal' || p.type === 'dividend') && !p.amount && 'kwota',
  ].filter(Boolean) as string[];
  const label = { buy: 'Kupno', sell: 'Sprzedaż', deposit: 'Wpłata', withdrawal: 'Wypłata', dividend: 'Dywidenda' };
  const pc: Ccy = pf?.ccy ?? 'PLN';

  const submit = () => {
    if (missing.length) return;
    setSaved([`${label[p.type!]} ${p.qty ? p.qty + ' ' : ''}${p.ticker ?? ''} ${p.amount ? f.local(p.amount, pc) : ''} → ${pf!.name}`, ...saved]);
    setText('');
  };

  return (
    <Box>
      <PageHeader title="Szybkie dodawanie operacji" subtitle="Jedno pole tekstowe zamiast formularza: wpisz operację jak SMS, zobacz podgląd „przed → po”, Enter zapisuje." tags={['Codzienna praca', 'Ctrl+K → „Kup walor…”']} />
      <IdeaNote>
        Formularze to najczęstsza skarga na mobilny myfund („klawiatura zasłania przyciski”). Parser (tu w przeglądarce, docelowo endpoint <code>…/preview</code>) rozumie polskie słowa,
        tickery, nazwy portfeli, „wczoraj” i tagi. Brakujące pola są jawnie wskazane, ostrzeżenia nie blokują — tak jak opisuje analiza §6.4.
      </IdeaNote>
      <Card sx={{ mb: 2 }}>
        <CardContent>
          <TextField
            inputRef={ref}
            fullWidth
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
            placeholder="np. kup 10 CDR po 120 w mBank"
            slotProps={{ input: { startAdornment: <InputAdornment position="start"><Bolt color="secondary" /></InputAdornment>, endAdornment: <InputAdornment position="end"><KeyboardReturn fontSize="small" /></InputAdornment>, sx: { fontSize: 20 } } }}
          />
          <Stack direction="row" spacing={1} sx={{ mt: 1.5, flexWrap: 'wrap', rowGap: 1 }}>
            {EXAMPLES.map((e) => <Chip key={e} label={e} onClick={() => setText(e)} variant="outlined" size="small" />)}
          </Stack>
        </CardContent>
      </Card>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' }, gap: 2 }}>
        <Panel title="Rozpoznano">
          <Table size="small">
            <TableBody>
              {[
                ['Typ', p.type ? label[p.type] : null],
                ['Portfel', pf?.name],
                ['Walor', a ? `${a.ticker} — ${a.name}` : null],
                ['Ilość', p.qty],
                ['Cena', p.price != null && a ? `${f.local(p.price, a.ccy)}${p.price === priceNow(a.ticker) ? ' (ostatnia cena)' : ''}` : null],
                ['Kwota', p.amount != null ? f.local(p.amount, pc) : null],
                ['Prowizja', p.fee != null ? f.local(p.fee, pc) : null],
                ['Data', p.date?.split('-').reverse().join('.')],
                ['Notatka / tag', p.note],
              ].map(([k, v]) => (
                <TableRow key={k as string}>
                  <TableCell sx={{ color: 'text.secondary', width: 140 }}>{k}</TableCell>
                  <TableCell sx={{ fontWeight: 600 }}>{v ?? <Typography variant="body2" color="text.disabled">—</Typography>}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {missing.length > 0 && <Alert severity="info" sx={{ mt: 1 }}>Brakuje: {missing.join(', ')}</Alert>}
        </Panel>
        <Panel title="Podgląd: przed → po">
          {pf ? (
            <Stack spacing={1.5}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                <Box sx={{ flex: 1 }}><Typography variant="caption" color="text.secondary">Gotówka przed</Typography><Typography sx={{ fontWeight: 700 }}>{f.local(CASH[pf.id], pc)}</Typography></Box>
                <ArrowForward color="action" />
                <Box sx={{ flex: 1 }}><Typography variant="caption" color="text.secondary">Gotówka po</Typography><Typography sx={{ fontWeight: 700, color: CASH[pf.id] + cashDelta < 0 ? 'error.main' : undefined }}>{f.local(CASH[pf.id] + cashDelta, pc)}</Typography></Box>
              </Box>
              {a && (p.type === 'buy' || p.type === 'sell') && (
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                  <Box sx={{ flex: 1 }}><Typography variant="caption" color="text.secondary">{a.ticker} przed</Typography><Typography sx={{ fontWeight: 700 }}>{pos?.qty ?? 0} szt.</Typography></Box>
                  <ArrowForward color="action" />
                  <Box sx={{ flex: 1 }}><Typography variant="caption" color="text.secondary">{a.ticker} po</Typography><Typography sx={{ fontWeight: 700 }}>{(pos?.qty ?? 0) + (p.type === 'buy' ? 1 : -1) * (p.qty ?? 0)} szt.</Typography></Box>
                </Box>
              )}
              {warn && <Alert severity="warning">{warn}</Alert>}
              <Button variant="contained" size="large" disabled={missing.length > 0} onClick={submit} startIcon={<CheckCircle />}>Zapisz operację (Enter)</Button>
            </Stack>
          ) : (
            <Typography color="text.secondary">Wpisz operację, aby zobaczyć podgląd.</Typography>
          )}
          {saved.length > 0 && (
            <Box sx={{ mt: 2 }}>
              <Typography variant="overline">Zapisane w tej sesji (demo)</Typography>
              {saved.map((s, i) => <Typography key={i} variant="body2">✓ {s}</Typography>)}
            </Box>
          )}
        </Panel>
      </Box>
    </Box>
  );
}
