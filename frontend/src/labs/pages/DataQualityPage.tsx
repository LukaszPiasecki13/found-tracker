import type { ReactNode } from 'react';
import { useState } from 'react';
import { Box, Button, Card, CardContent, Chip, CircularProgress, Stack, Table, TableBody, TableCell, TableHead, TableRow, Tooltip, Typography, alpha, useTheme } from '@mui/material';
import { CheckCircle, CloudSync, Edit, ErrorOutline, HelpOutline, Schedule, Science } from '@mui/icons-material';
import { ASSETS } from '../mock/data';
import { IdeaNote, PageHeader, Panel } from '../ui';

type Sev = 'error' | 'warning' | 'info';
interface Issue { id: string; sev: Sev; flag: string; subject: string; detail: string; fix: string; icon: ReactNode }

const INITIAL: Issue[] = [
  { id: 'stale-kgh', sev: 'warning', flag: 'stale', subject: 'KGH — cena nieaktualna', detail: 'Ostatnia cena z 24.11 (3 dni). Yahoo zwróciło pusty wynik dla KGH.WA.', fix: 'Odśwież', icon: <Schedule /> },
  { id: 'rate-gbp', sev: 'error', flag: 'rate_missing', subject: 'Brak kursu GBP/PLN na 11.11', detail: 'Dzień wolny w NBP; wycena dywidendy w GBP nie może użyć kursu 1. Zastosuj kurs z poprzedniego dnia roboczego?', fix: 'Użyj kursu z 10.11', icon: <ErrorOutline /> },
  { id: 'synthetic-edo', sev: 'info', flag: 'is_synthetic', subject: 'EDO0434 — wycena wyliczona', detail: 'Obligacje nie mają notowań; wartość liczona z parametrów serii (ADR 0022).', fix: 'Oznacz jako OK', icon: <Science /> },
  { id: 'split-nvda', sev: 'warning', flag: 'corporate_action', subject: 'NVDA — możliwy split 10:1 (10.06.2024)', detail: 'Skok ceny o −90% w danych Yahoo bez operacji split w księdze.', fix: 'Dodaj operację split', icon: <HelpOutline /> },
  { id: 'dup-import', sev: 'warning', flag: 'duplicate', subject: 'Podejrzany duplikat importu XTB', detail: 'Dwie operacje KUP 3 VWCE z 02.05.2025, ta sama kwota, różne paczki importu.', fix: 'Pokaż i scal', icon: <HelpOutline /> },
  { id: 'gap-ike', sev: 'info', flag: 'gap', subject: 'Luka w historii cen IS3N (5 dni)', detail: '20–24.12.2024 brak notowań; użyto ceny przeniesionej (carried forward).', fix: 'Oznacz jako OK', icon: <Schedule /> },
];

export default function DataQualityPage() {
  const t = useTheme();
  const [issues, setIssues] = useState(INITIAL);
  const [busy, setBusy] = useState<string | null>(null);
  const weights: Record<Sev, number> = { error: 15, warning: 6, info: 2 };
  const score = Math.max(0, 100 - issues.reduce((s, i) => s + weights[i.sev], 0));
  const color = score > 85 ? t.palette.success.main : score > 65 ? t.palette.warning.main : t.palette.error.main;

  const fix = (id: string) => {
    setBusy(id);
    setTimeout(() => {
      setIssues((xs) => xs.filter((x) => x.id !== id));
      setBusy(null);
    }, 700);
  };

  const sources = ASSETS.map((a, i) => ({
    a,
    source: a.cls === 'Obligacje' ? 'wyliczona (parametry serii)' : 'Yahoo Finance',
    fx: a.ccy === 'PLN' ? '—' : 'NBP tabela A',
    updated: a.ticker === 'KGH' && issues.some((x) => x.id === 'stale-kgh') ? '24.11.2026 17:35' : '27.11.2026 17:35',
    coverage: a.ticker === 'IS3N' && issues.some((x) => x.id === 'gap-ike') ? 99.4 : 100 - (i % 3) * 0.1,
  }));

  return (
    <Box>
      <PageHeader title="Centrum jakości danych" subtitle="Wszystko, co może zafałszować wynik — w jednym miejscu, z przyciskiem naprawy." tags={['Jakość danych', 'zasada „jawna jakość”']}
        actions={<Button variant="outlined" startIcon={<CloudSync />} onClick={() => fix('stale-kgh')}>Odśwież wszystkie ceny</Button>} />
      <IdeaNote>
        Na forum myfund jest 2 223 tematów w dziale „Usterki, błędy” — głównie złe ceny, brak dywidend, „stopy w milionach %”. Backend FundTracker już zapisuje źródło ceny,
        flagi <code>stale</code>, <code>is_synthetic</code>, <code>rate_missing</code>. Ten ekran zamienia je w <b>listę zadań i wskaźnik zaufania</b> do wyniku.
      </IdeaNote>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '300px 1fr' }, gap: 2 }}>
        <Card>
          <CardContent sx={{ textAlign: 'center' }}>
            <Typography variant="overline">Zaufanie do wyniku</Typography>
            <Box sx={{ position: 'relative', display: 'inline-flex', my: 2 }}>
              <CircularProgress variant="determinate" value={100} size={170} thickness={4} sx={{ color: 'action.hover', position: 'absolute' }} />
              <CircularProgress variant="determinate" value={score} size={170} thickness={4} sx={{ color }} />
              <Box sx={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
                <Typography sx={{ fontSize: 44, fontWeight: 800, color }}>{score}</Typography>
                <Typography variant="caption" color="text.secondary">/ 100</Typography>
              </Box>
            </Box>
            <Stack direction="row" spacing={1} sx={{ justifyContent: 'center' }}>
              <Chip size="small" color="error" label={`${issues.filter((i) => i.sev === 'error').length} błędy`} />
              <Chip size="small" color="warning" label={`${issues.filter((i) => i.sev === 'warning').length} ostrzeżenia`} />
              <Chip size="small" label={`${issues.filter((i) => i.sev === 'info').length} info`} />
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>Wskaźnik widoczny przy wartości konta na kokpicie („Ceny z 27.11 · 2 ostrzeżenia”).</Typography>
          </CardContent>
        </Card>
        <Panel title="Do sprawdzenia">
          {issues.length === 0 && (
            <Box sx={{ textAlign: 'center', py: 4 }}><CheckCircle color="success" sx={{ fontSize: 48 }} /><Typography>Wszystko czyste. Wynik jest w pełni wiarygodny.</Typography></Box>
          )}
          <Stack spacing={1}>
            {issues.map((i) => (
              <Box key={i.id} sx={{ display: 'flex', gap: 2, alignItems: 'center', p: 1.5, borderRadius: 2, bgcolor: alpha(t.palette[i.sev].main, 0.07), border: 1, borderColor: alpha(t.palette[i.sev].main, 0.3), flexWrap: { xs: 'wrap', sm: 'nowrap' } }}>
                <Box sx={{ color: `${i.sev}.main`, display: 'flex' }}>{i.icon}</Box>
                <Box sx={{ flex: 1, minWidth: 200 }}>
                  <Typography sx={{ fontWeight: 700 }}>{i.subject} <Chip size="small" label={i.flag} sx={{ fontFamily: 'monospace', ml: 0.5 }} /></Typography>
                  <Typography variant="body2" color="text.secondary">{i.detail}</Typography>
                </Box>
                <Button size="small" variant="contained" color={i.sev === 'info' ? 'inherit' : i.sev} onClick={() => fix(i.id)} disabled={busy === i.id} startIcon={busy === i.id ? <CircularProgress size={14} /> : <Edit />}>{i.fix}</Button>
              </Box>
            ))}
          </Stack>
        </Panel>
      </Box>
      <Box sx={{ mt: 2 }}>
        <Panel title="Źródła cen i kursów" subtitle="Każda cena ma źródło, datę i pokrycie historii — „historia jako fakty”">
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead><TableRow><TableCell>Walor</TableCell><TableCell>Źródło ceny</TableCell><TableCell>Kurs waluty</TableCell><TableCell>Ostatnia aktualizacja</TableCell><TableCell align="right">Pokrycie historii</TableCell></TableRow></TableHead>
              <TableBody>
                {sources.map((s) => (
                  <TableRow key={s.a.ticker}>
                    <TableCell><b>{s.a.ticker}</b> <Typography component="span" variant="caption" color="text.secondary">{s.a.isin}</Typography></TableCell>
                    <TableCell>{s.source}</TableCell>
                    <TableCell>{s.fx}</TableCell>
                    <TableCell sx={{ color: s.updated.startsWith('24') ? 'warning.main' : undefined }}>{s.updated}</TableCell>
                    <TableCell align="right"><Tooltip title="Dni z notowaniem / dni posiadania"><span>{s.coverage.toFixed(1)}%</span></Tooltip></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        </Panel>
      </Box>
    </Box>
  );
}
