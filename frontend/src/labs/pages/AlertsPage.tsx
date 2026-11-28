import { useState } from 'react';
import { Badge, Box, Button, Chip, Divider, IconButton, List, ListItem, ListItemText, MenuItem, Select, Stack, Switch, TextField, Typography } from '@mui/material';
import { Delete, NotificationsActive, PlayArrow } from '@mui/icons-material';
import { ACCOUNT_SERIES, ASSETS, POSITIONS, priceNow } from '../mock/data';
import { useFmt } from '../LabsContext';
import { IdeaNote, PageHeader, Panel } from '../ui';

type Kind = 'price_below' | 'price_above' | 'day_move' | 'weight' | 'drawdown' | 'dividend';
interface Rule { id: number; kind: Kind; target: string; value: number; channels: string[]; on: boolean }
interface Note { id: number; time: string; title: string; body: string; read: boolean }

const KIND_LABEL: Record<Kind, string> = {
  price_below: 'Cena spadnie poniżej', price_above: 'Cena wzrośnie powyżej', day_move: 'Zmiana dzienna większa niż (%)',
  weight: 'Udział pozycji przekroczy (%)', drawdown: 'Spadek konta od szczytu przekroczy (%)', dividend: 'Ex-date dywidendy za (dni)',
};
const CHANNELS = ['Push', 'E-mail', 'Telegram'];

export default function AlertsPage() {
  const f = useFmt();
  const [rules, setRules] = useState<Rule[]>([
    { id: 1, kind: 'price_below', target: 'CDR', value: 150, channels: ['Push'], on: true },
    { id: 2, kind: 'weight', target: 'NVDA', value: 6, channels: ['Push', 'E-mail'], on: true },
    { id: 3, kind: 'drawdown', target: 'Konto', value: 5, channels: ['E-mail'], on: true },
    { id: 4, kind: 'day_move', target: 'Dowolny', value: 4, channels: ['Telegram'], on: false },
    { id: 5, kind: 'dividend', target: 'Dowolny', value: 7, channels: ['Push'], on: true },
  ]);
  const [inbox, setInbox] = useState<Note[]>([
    { id: 1, time: 'dziś 09:02', title: 'MSFT: ex-date za 7 dni', body: 'Prognozowana wypłata ~42 USD netto, 18.12.', read: false },
    { id: 2, time: 'wczoraj 17:40', title: 'Raport tygodniowy', body: 'Konto +1,8% w tym tygodniu. Najlepiej: SXR8, najgorzej: DNP.', read: true },
  ]);
  const [draft, setDraft] = useState<Rule>({ id: 0, kind: 'price_above', target: 'AAPL', value: 250, channels: ['Push'], on: true });

  const evaluate = () => {
    const out: Note[] = [];
    const last = ACCOUNT_SERIES[ACCOUNT_SERIES.length - 1];
    for (const r of rules.filter((x) => x.on)) {
      if ((r.kind === 'price_below' || r.kind === 'price_above') && ASSETS.find((a) => a.ticker === r.target)) {
        const p = priceNow(r.target);
        if ((r.kind === 'price_below' && p < r.value) || (r.kind === 'price_above' && p > r.value)) out.push({ id: Date.now() + r.id, time: 'teraz', title: `${r.target}: ${p.toFixed(2)} (${r.kind === 'price_below' ? 'poniżej' : 'powyżej'} ${r.value})`, body: `Reguła #${r.id} · ${r.channels.join(', ')}`, read: false });
      }
      if (r.kind === 'weight') {
        const w = POSITIONS.filter((p) => r.target === 'Dowolny' || p.ticker === r.target).filter((p) => p.weight > r.value);
        for (const p of w) out.push({ id: Date.now() + r.id + p.weight, time: 'teraz', title: `${p.ticker} = ${p.weight.toFixed(1)}% konta`, body: `Próg ${r.value}% przekroczony. Rozważ rebalans.`, read: false });
      }
      if (r.kind === 'drawdown' && -last.drawdown > r.value) out.push({ id: Date.now() + 99, time: 'teraz', title: `Konto ${f.pct(last.drawdown)} od szczytu`, body: 'Spokojnie — sprawdź wykres „pod wodą”.', read: false });
      if (r.kind === 'day_move') {
        for (const p of POSITIONS.filter((x) => Math.abs(x.dayChangePct) > r.value)) out.push({ id: Date.now() + p.dayChangePct, time: 'teraz', title: `${p.ticker} ${f.pct(p.dayChangePct)} dziś`, body: `Reguła #${r.id}`, read: false });
      }
    }
    if (!out.length) out.push({ id: Date.now(), time: 'teraz', title: 'Sprawdzono reguły', body: 'Żaden próg nie został przekroczony.', read: false });
    setInbox([...out, ...inbox]);
  };
  const unread = inbox.filter((n) => !n.read).length;

  return (
    <Box>
      <PageHeader title="Alerty i powiadomienia" subtitle="Reguły na cenach, udziałach, spadkach konta i dywidendach — sprawdzane przez zadanie w tle po odświeżeniu cen." tags={['Codzienna praca', 'zadania w tle ADR 0017']}
        actions={<Button variant="contained" startIcon={<PlayArrow />} onClick={evaluate}>Sprawdź reguły teraz</Button>} />
      <IdeaNote>
        Backend ma już zadania CLI (ADR 0017) odświeżające ceny. Ewaluacja reguł to kilka linii po tym kroku, a zmienia aplikację z „muszę zajrzeć” na „aplikacja da znać”.
        Kliknij „Sprawdź reguły teraz” — reguły liczą się na danych demo.
      </IdeaNote>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '1.3fr 1fr' }, gap: 2 }}>
        <Panel title="Reguły">
          <List dense disablePadding>
            {rules.map((r) => (
              <ListItem key={r.id} disableGutters secondaryAction={<IconButton onClick={() => setRules(rules.filter((x) => x.id !== r.id))}><Delete /></IconButton>}>
                <Switch checked={r.on} onChange={(e) => setRules(rules.map((x) => (x.id === r.id ? { ...x, on: e.target.checked } : x)))} />
                <ListItemText primary={<><b>{r.target}</b>: {KIND_LABEL[r.kind].toLowerCase()} {r.value}</>} secondary={<Stack direction="row" spacing={0.5} component="span">{r.channels.map((c) => <Chip key={c} size="small" label={c} component="span" />)}</Stack>} />
              </ListItem>
            ))}
          </List>
          <Divider sx={{ my: 2 }} />
          <Typography variant="subtitle2" sx={{ mb: 1 }}>Nowa reguła</Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <Select size="small" value={draft.target} onChange={(e) => setDraft({ ...draft, target: e.target.value })} sx={{ minWidth: 110 }}>
              {['Konto', 'Dowolny', ...ASSETS.map((a) => a.ticker)].map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
            </Select>
            <Select size="small" value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as Kind })} sx={{ flex: 1 }}>
              {(Object.keys(KIND_LABEL) as Kind[]).map((k) => <MenuItem key={k} value={k}>{KIND_LABEL[k]}</MenuItem>)}
            </Select>
            <TextField size="small" type="number" value={draft.value} onChange={(e) => setDraft({ ...draft, value: Number(e.target.value) })} sx={{ width: 100 }} />
          </Stack>
          <Stack direction="row" spacing={1} sx={{ mt: 1, alignItems: 'center' }}>
            {CHANNELS.map((c) => (
              <Chip key={c} label={c} color={draft.channels.includes(c) ? 'primary' : 'default'} onClick={() => setDraft({ ...draft, channels: draft.channels.includes(c) ? draft.channels.filter((x) => x !== c) : [...draft.channels, c] })} />
            ))}
            <Box sx={{ flex: 1 }} />
            <Button variant="outlined" onClick={() => setRules([...rules, { ...draft, id: Date.now() }])}>Dodaj</Button>
          </Stack>
        </Panel>
        <Panel title={<Badge badgeContent={unread} color="error"><Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}><NotificationsActive /> Skrzynka</Box></Badge>}
          action={<Button size="small" onClick={() => setInbox(inbox.map((n) => ({ ...n, read: true })))}>Oznacz jako przeczytane</Button>}>
          <List dense disablePadding sx={{ maxHeight: 460, overflowY: 'auto' }}>
            {inbox.map((n) => (
              <ListItem key={n.id} disableGutters sx={{ borderLeft: 3, borderColor: n.read ? 'transparent' : 'secondary.main', pl: 1.5, mb: 0.5 }}>
                <ListItemText primary={<Box sx={{ display: 'flex', justifyContent: 'space-between' }}><b>{n.title}</b><Typography variant="caption" color="text.secondary">{n.time}</Typography></Box>} secondary={n.body} />
              </ListItem>
            ))}
          </List>
        </Panel>
      </Box>
    </Box>
  );
}
