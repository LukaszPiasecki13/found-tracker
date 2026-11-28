import type { ReactNode } from 'react';
import { useMemo, useState } from 'react';
import { Avatar, Box, Button, Card, CardContent, Chip, MenuItem, Rating, Select, Stack, TextField, Typography } from '@mui/material';
import { AccountBalanceWallet, Add, Edit, Paid, RemoveCircleOutline, ShoppingCart } from '@mui/icons-material';
import { DAYS, FX, OPERATIONS, OP_LABEL, PORTFOLIOS, PRICES, assetByTicker, dayIndex, portfolioById } from '../mock/data';
import type { Operation } from '../mock/data';
import { fmtDate, useFmt } from '../LabsContext';
import { IdeaNote, PageHeader, Panel, Signed } from '../ui';

const THESES = [
  { ticker: 'CDR', text: 'Premiera nowej gry w 2027 → skok przychodów. Sprzedaję, jeśli premiera przesunie się o > 2 kwartały.', review: '2027-03-01', conviction: 4 },
  { ticker: 'KO', text: 'Defensywa + dywidenda rosnąca 60 lat. Trzymam bez limitu czasu, kupuję poniżej 60 USD.', review: '2027-11-01', conviction: 5 },
  { ticker: 'NVDA', text: 'Popyt na GPU do AI. Ryzyko: wycena. Max 15% portfela USA — nadwyżkę sprzedaję.', review: '2026-12-15', conviction: 3 },
];

const ICON: Record<string, ReactNode> = {
  buy: <ShoppingCart fontSize="small" />, sell: <RemoveCircleOutline fontSize="small" />, deposit: <AccountBalanceWallet fontSize="small" />, dividend: <Paid fontSize="small" />,
};
const COLOR: Record<string, string> = { buy: 'primary.main', sell: 'error.main', deposit: 'text.secondary', dividend: 'success.main' };

export default function JournalPage() {
  const f = useFmt();
  const [pid, setPid] = useState('all');
  const [type, setType] = useState('all');
  const [limit, setLimit] = useState(30);
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState('');

  const ops = useMemo(
    () => [...OPERATIONS].reverse().filter((o) => (pid === 'all' || o.portfolioId === pid) && (type === 'all' || o.type === type || (type === 'notes' && (o.note || notes[o.id])))),
    [pid, type, notes]
  );
  const grouped = useMemo(() => {
    const g = new Map<string, Operation[]>();
    for (const o of ops.slice(0, limit)) {
      const k = o.date.slice(0, 7);
      g.set(k, [...(g.get(k) ?? []), o]);
    }
    return [...g.entries()];
  }, [ops, limit]);

  const since = (o: Operation) => {
    if (!o.ticker || !o.price) return null;
    const n = DAYS.length - 1;
    return (PRICES[o.ticker][n] / o.price - 1) * 100;
  };

  return (
    <Box>
      <PageHeader title="Dziennik inwestora" subtitle="Oś czasu operacji z notatkami i tezami. Po czasie aplikacja ocenia decyzję: co stało się z ceną od zakupu / sprzedaży." tags={['Codzienna praca', 'komentarz na każdej Operacji']}
        actions={
          <>
            <Select size="small" value={pid} onChange={(e) => setPid(e.target.value)}>
              <MenuItem value="all">Wszystkie portfele</MenuItem>
              {PORTFOLIOS.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
            </Select>
            <Select size="small" value={type} onChange={(e) => setType(e.target.value)}>
              <MenuItem value="all">Wszystkie typy</MenuItem>
              <MenuItem value="notes">Tylko z notatką</MenuItem>
              {['buy', 'sell', 'deposit', 'dividend'].map((t) => <MenuItem key={t} value={t}>{OP_LABEL[t as Operation['type']]}</MenuItem>)}
            </Select>
          </>
        }
      />
      <IdeaNote>
        Analiza wymaga „komentarza na każdej Operacji we wszystkich widokach”. Dziennik idzie krok dalej: <b>teza inwestycyjna z datą przeglądu</b> i automatyczna ocena decyzji
        („sprzedałeś CDR — od tego czasu −12%, dobra decyzja”). To uczy na własnych błędach lepiej niż jakikolwiek wskaźnik.
      </IdeaNote>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '1fr 360px' }, gap: 2, alignItems: 'start' }}>
        <Box>
          {grouped.map(([month, list]) => (
            <Box key={month} sx={{ mb: 3 }}>
              <Typography variant="overline" color="text.secondary">{month.split('-').reverse().join('.')}</Typography>
              <Box sx={{ borderLeft: 2, borderColor: 'divider', ml: 2, pl: 3 }}>
                {list.map((o) => {
                  const a = o.ticker ? assetByTicker[o.ticker] : undefined;
                  const ch = since(o);
                  const note = notes[o.id] ?? o.note;
                  return (
                    <Box key={o.id} sx={{ position: 'relative', mb: 1.5 }}>
                      <Avatar sx={{ position: 'absolute', left: -44, top: 8, width: 32, height: 32, bgcolor: 'background.paper', color: COLOR[o.type], border: 2, borderColor: 'divider' }}>{ICON[o.type] ?? '•'}</Avatar>
                      <Card>
                        <CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
                          <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap' }}>
                            <Box>
                              <Typography sx={{ fontWeight: 700 }}>{OP_LABEL[o.type]} {o.qty ? `${f.qty(o.qty)} × ` : ''}{a ? a.ticker : ''}{o.price && a ? ` po ${f.local(o.price, a.ccy)}` : ''}</Typography>
                              <Typography variant="caption" color="text.secondary">{fmtDate(o.date)} · {portfolioById[o.portfolioId].name} · {f.money(Math.abs(o.amount) * FX[o.ccy][dayIndex[o.date]])}</Typography>
                            </Box>
                            <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
                              {ch != null && o.type === 'buy' && <Chip size="small" variant="outlined" label={<Signed value={ch} small />} title="Zmiana ceny od zakupu" />}
                              {ch != null && o.type === 'sell' && <Chip size="small" color={ch < 0 ? 'success' : 'warning'} label={ch < 0 ? `Dobra decyzja (${f.pct(ch, 0)} od sprzedaży)` : `Od sprzedaży ${f.pct(ch, 0)}`} />}
                              {o.tags?.map((t) => <Chip key={t} size="small" label={`#${t}`} />)}
                              <Button size="small" startIcon={note ? <Edit /> : <Add />} onClick={() => { setEditing(o.id); setDraft(note ?? ''); }}>{note ? '' : 'Notatka'}</Button>
                            </Stack>
                          </Box>
                          {editing === o.id ? (
                            <Box sx={{ mt: 1, display: 'flex', gap: 1 }}>
                              <TextField size="small" fullWidth autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Dlaczego? Jaka teza? Co by zmieniło zdanie?" onKeyDown={(e) => { if (e.key === 'Enter') { setNotes({ ...notes, [o.id]: draft }); setEditing(null); } }} />
                              <Button variant="contained" onClick={() => { setNotes({ ...notes, [o.id]: draft }); setEditing(null); }}>Zapisz</Button>
                            </Box>
                          ) : (
                            note && <Typography variant="body2" sx={{ mt: 1, fontStyle: 'italic', borderLeft: 3, borderColor: 'secondary.main', pl: 1.5 }}>„{note}”</Typography>
                          )}
                        </CardContent>
                      </Card>
                    </Box>
                  );
                })}
              </Box>
            </Box>
          ))}
          {ops.length > limit && <Button fullWidth variant="outlined" onClick={() => setLimit(limit + 30)}>Pokaż starsze ({ops.length - limit})</Button>}
        </Box>
        <Box sx={{ position: { lg: 'sticky' }, top: 0 }}>
          <Panel title="Tezy inwestycyjne" subtitle="Z datą przeglądu i przypomnieniem">
            <Stack spacing={1.5}>
              {THESES.map((t) => {
                const overdue = t.review <= '2026-12-31';
                return (
                  <Box key={t.ticker} sx={{ p: 1.5, borderRadius: 2, border: 1, borderColor: overdue ? 'warning.main' : 'divider' }}>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography sx={{ fontWeight: 800 }}>{t.ticker}</Typography>
                      <Rating size="small" value={t.conviction} readOnly />
                    </Box>
                    <Typography variant="body2" sx={{ my: 0.5 }}>{t.text}</Typography>
                    <Chip size="small" color={overdue ? 'warning' : 'default'} label={`Przegląd: ${fmtDate(t.review)}`} />
                  </Box>
                );
              })}
              <Button startIcon={<Add />}>Dodaj tezę</Button>
            </Stack>
          </Panel>
        </Box>
      </Box>
    </Box>
  );
}
