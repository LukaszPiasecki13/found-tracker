import { useState } from 'react';
import { Box, Button, Card, CardContent, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Stack, TextField, Typography } from '@mui/material';
import { Add, EmojiEvents } from '@mui/icons-material';
import { ACCOUNT_SERIES, PORTFOLIOS, PORTFOLIO_SERIES } from '../mock/data';
import { fmtDate, useFmt } from '../LabsContext';
import { Grid2, IdeaNote, PageHeader, Panel } from '../ui';

interface Goal {
  id: number;
  emoji: string;
  name: string;
  target: number;
  deadline: string; // YYYY-MM
  portfolios: string[];
}

const INITIAL: Goal[] = [
  { id: 1, emoji: '🏠', name: 'Wkład własny na mieszkanie', target: 250000, deadline: '2028-06', portfolios: ['gpw'] },
  { id: 2, emoji: '🏖️', name: 'Emerytura (IKE + ETF)', target: 2000000, deadline: '2050-01', portfolios: ['etf', 'ike'] },
  { id: 3, emoji: '🚗', name: 'Samochód bez kredytu', target: 320000, deadline: '2027-03', portfolios: ['usa'] },
  { id: 4, emoji: '🛟', name: 'Poduszka bezpieczeństwa', target: 60000, deadline: '2026-12', portfolios: ['ike'] },
];
const RATE = 0.06;

function monthsTo(deadline: string) {
  const [y, m] = deadline.split('-').map(Number);
  return Math.max(1, (y - 2026) * 12 + (m - 11));
}
function requiredMonthly(current: number, target: number, months: number) {
  const r = RATE / 12;
  const fv = current * Math.pow(1 + r, months);
  if (fv >= target) return 0;
  return ((target - fv) * r) / (Math.pow(1 + r, months) - 1);
}

export default function GoalsPage() {
  const f = useFmt();
  const [goals, setGoals] = useState(INITIAL);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Goal>({ id: 0, emoji: '🎯', name: '', target: 100000, deadline: '2030-01', portfolios: [] });

  const current = (g: Goal) => g.portfolios.reduce((s, id) => s + PORTFOLIO_SERIES[id][PORTFOLIO_SERIES[id].length - 1].value, 0);
  const milestones = [100000, 250000, 500000, 750000, 1000000].map((m) => ({ m, date: ACCOUNT_SERIES.find((p) => p.value >= m)?.date }));

  return (
    <Box>
      <PageHeader title="Cele inwestycyjne" subtitle="Cel = kwota + termin + przypisane portfele. Aplikacja liczy, ile miesięcznie trzeba dokładać, żeby zdążyć." tags={['Planowanie']}
        actions={<Button variant="contained" startIcon={<Add />} onClick={() => setOpen(true)}>Nowy cel</Button>} />
      <IdeaNote>Wynik +12% nic nie mówi bez kontekstu. „Mieszkanie: 78%, zdążysz przy 1 450 zł/mies.” — mówi wszystko. Cele są też naturalnym punktem wejścia do projekcji i powiadomień („jesteś 3 miesiące przed planem”).</IdeaNote>
      <Grid2 cols={{ xs: 1, md: 2 }}>
        {goals.map((g) => {
          const cur = current(g);
          const pct = Math.min(100, (cur / g.target) * 100);
          const months = monthsTo(g.deadline);
          const req = requiredMonthly(cur, g.target, months);
          const plannedMonthly = g.portfolios.reduce((s, id) => s + (PORTFOLIOS.find((p) => p.id === id)!.monthly * (id === 'etf' ? 4.27 : id === 'usa' ? 3.66 : 1)), 0);
          const onTrack = req <= plannedMonthly || pct >= 100;
          return (
            <Card key={g.id}>
              <CardContent sx={{ display: 'flex', gap: 3, alignItems: 'center' }}>
                <Box sx={{ position: 'relative', display: 'inline-flex', flex: 'none' }}>
                  <CircularProgress variant="determinate" value={100} size={110} thickness={5} sx={{ color: 'action.hover', position: 'absolute' }} />
                  <CircularProgress variant="determinate" value={pct} size={110} thickness={5} color={pct >= 100 ? 'success' : onTrack ? 'primary' : 'warning'} />
                  <Box sx={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
                    <Typography sx={{ fontSize: 26 }}>{g.emoji}</Typography>
                    <Typography variant="body2" sx={{ fontWeight: 800 }}>{pct.toFixed(0)}%</Typography>
                  </Box>
                </Box>
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="h6">{g.name}</Typography>
                  <Typography variant="body2" color="text.secondary">{f.money(cur)} z {f.money(g.target)} · termin {g.deadline.split('-').reverse().join('.')}</Typography>
                  <Stack direction="row" spacing={0.5} sx={{ my: 1, flexWrap: 'wrap', rowGap: 0.5 }}>
                    {g.portfolios.map((id) => <Chip key={id} size="small" label={PORTFOLIOS.find((p) => p.id === id)!.name} />)}
                  </Stack>
                  {pct >= 100 ? (
                    <Chip color="success" icon={<EmojiEvents />} label="Cel osiągnięty!" />
                  ) : (
                    <Typography variant="body2">
                      Potrzeba <b>{f.money(req)}/mies.</b> przez {months} mies. (przy {RATE * 100}% rocznie) ·{' '}
                      <Box component="span" sx={{ color: onTrack ? 'success.main' : 'warning.main', fontWeight: 700 }}>{onTrack ? 'na dobrej drodze' : 'zagrożony'}</Box>
                    </Typography>
                  )}
                </Box>
              </CardContent>
            </Card>
          );
        })}
      </Grid2>
      <Box sx={{ mt: 2 }}>
        <Panel title="Kamienie milowe konta" subtitle="Automatycznie z historii wyceny">
          <Box sx={{ display: 'flex', gap: 1, overflowX: 'auto', pb: 1 }}>
            {milestones.map((m) => (
              <Box key={m.m} sx={{ flex: '1 0 150px', p: 2, borderRadius: 2, border: 1, borderColor: m.date ? 'success.main' : 'divider', opacity: m.date ? 1 : 0.55, textAlign: 'center' }}>
                <Typography sx={{ fontSize: 28 }}>{m.date ? '🏆' : '🔒'}</Typography>
                <Typography sx={{ fontWeight: 800 }}>{f.money(m.m, { raw: true })}</Typography>
                <Typography variant="caption" color="text.secondary">{m.date ? `osiągnięte ${fmtDate(m.date)}` : 'jeszcze przed Tobą'}</Typography>
              </Box>
            ))}
          </Box>
        </Panel>
      </Box>
      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>Nowy cel</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Stack direction="row" spacing={1}>
              <TextField label="Ikona" value={draft.emoji} onChange={(e) => setDraft({ ...draft, emoji: e.target.value })} sx={{ width: 80 }} />
              <TextField label="Nazwa" fullWidth value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </Stack>
            <TextField label="Kwota docelowa (zł)" type="number" value={draft.target} onChange={(e) => setDraft({ ...draft, target: Number(e.target.value) })} />
            <TextField label="Termin" type="month" value={draft.deadline} onChange={(e) => setDraft({ ...draft, deadline: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
            <Box>
              {PORTFOLIOS.map((p) => (
                <FormControlLabel key={p.id} control={<Checkbox checked={draft.portfolios.includes(p.id)} onChange={(e) => setDraft({ ...draft, portfolios: e.target.checked ? [...draft.portfolios, p.id] : draft.portfolios.filter((x) => x !== p.id) })} />} label={p.name} />
              ))}
            </Box>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>Anuluj</Button>
          <Button variant="contained" disabled={!draft.name || !draft.portfolios.length} onClick={() => { setGoals([...goals, { ...draft, id: Date.now() }]); setOpen(false); }}>Dodaj</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
