import { useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Alert, Box, Button, Card, CardActions, CardContent, Chip, Collapse, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { AutoAwesome, Close, Snooze } from '@mui/icons-material';
import { CASH, OPERATIONS, PORTFOLIOS, POSITIONS, SUMMARY, fxNow } from '../mock/data';
import { useFmt } from '../LabsContext';
import { IdeaNote, PageHeader } from '../ui';

type Sev = 'error' | 'warning' | 'info' | 'success';
interface Insight {
  id: string;
  sev: Sev;
  cat: string;
  title: string;
  body: string;
  rule: string;
  action?: { label: string; to: string };
}

export default function InsightsPage() {
  const f = useFmt();
  const [hidden, setHidden] = useState<string[]>([]);
  const [filter, setFilter] = useState<'all' | Sev>('all');
  const [why, setWhy] = useState<string | null>(null);

  const insights = useMemo<Insight[]>(() => {
    const out: Insight[] = [];
    for (const p of POSITIONS.filter((x) => x.weight > 8)) {
      out.push({ id: `conc-${p.ticker}`, sev: p.weight > 12 ? 'error' : 'warning', cat: 'Koncentracja', title: `${p.ticker} to ${p.weight.toFixed(1)}% całego konta`, body: `Jedna spółka powyżej progu 8%. Spadek o 30% kosztowałby ok. ${f.money(p.valuePLN * 0.3)}.`, rule: 'udział pozycji w wartości konta > 8% (próg w ustawieniach)', action: { label: 'Mapa portfela', to: '/labs/heatmap' } });
    }
    for (const pf of PORTFOLIOS) {
      const pos = POSITIONS.filter((p) => p.portfolioId === pf.id);
      const tot = pos.reduce((s, p) => s + p.valuePLN, 0);
      for (const [tk, w] of Object.entries(pf.targets)) {
        const cur = (pos.find((p) => p.ticker === tk)?.valuePLN ?? 0) / tot;
        if (Math.abs(cur - w) > 0.04) {
          out.push({ id: `drift-${tk}`, sev: 'info', cat: 'Rebalansing', title: `${tk} odbiega od celu o ${((cur - w) * 100).toFixed(1)} pp`, body: `W portfelu „${pf.name}” cel ${(w * 100).toFixed(0)}%, jest ${(cur * 100).toFixed(1)}%.`, rule: '|udział − cel| > 4 pp', action: { label: 'Zaplanuj rebalans', to: '/labs/rebalance' } });
        }
      }
    }
    for (const p of POSITIONS.filter((x) => x.unrealizedPct < -10)) {
      out.push({ id: `tlh-${p.ticker}`, sev: 'success', cat: 'Podatki', title: `Możliwa optymalizacja podatku na ${p.ticker}`, body: `Strata niezrealizowana ${f.money(p.unrealizedPLN)} mogłaby pomniejszyć podatek od zysków o ok. ${f.money(-p.unrealizedPLN * 0.19)} (sprzedaż + odkup).`, rule: 'strata niezrealizowana > 10% i zyski zrealizowane w roku > 0', action: { label: 'Symulator podatku', to: '/labs/tax' } });
    }
    for (const pf of PORTFOLIOS) {
      const cashPln = CASH[pf.id] * fxNow(pf.ccy);
      if (cashPln > 2000) out.push({ id: `cash-${pf.id}`, sev: 'warning', cat: 'Gotówka', title: `${f.money(cashPln)} leży bez pracy`, body: `Portfel „${pf.name}” ma wolną gotówkę. Na lokacie 5% to ok. ${f.money(cashPln * 0.05)} rocznie.`, rule: 'gotówka > 2 000 zł przez > 14 dni' });
    }
    const foreign = POSITIONS.filter((p) => p.ccy !== 'PLN').reduce((s, p) => s + p.valuePLN, 0) / SUMMARY.value;
    if (foreign > 0.5) out.push({ id: 'fx', sev: 'info', cat: 'Waluty', title: `${(foreign * 100).toFixed(0)}% majątku jest w walutach obcych`, body: `Efekt walutowy od początku: ${f.money(SUMMARY.fxEffect, { sign: true })}. Umocnienie złotego o 10% to ok. ${f.money(-foreign * SUMMARY.value * 0.1)}.`, rule: 'udział aktywów nie-PLN > 50%', action: { label: 'Ekspozycja', to: '/labs/allocation' } });
    const fees = SUMMARY.fees / SUMMARY.netDeposits;
    out.push({ id: 'fees', sev: 'info', cat: 'Koszty', title: `Prowizje: ${(fees * 100).toFixed(2)}% wpłat (${f.money(SUMMARY.fees)})`, body: 'Najwięcej kosztują małe, częste zakupy na GPW (minimalna prowizja 3 zł). Rzadsze, większe zlecenia obniżyłyby koszt.', rule: 'suma prowizji / wpłaty netto' });
    const divs = OPERATIONS.filter((o) => o.type === 'dividend');
    const y25 = divs.filter((o) => o.date.startsWith('2025')).length;
    out.push({ id: 'div', sev: 'success', cat: 'Dochód', title: `Dywidendy wpłynęły ${divs.length} razy (${y25} w 2025 r.)`, body: `Łącznie ${f.money(SUMMARY.dividends)} netto. Prognoza na 12 mies. jest w zakładce Dywidendy.`, rule: 'zdarzenia typu dividend w księdze', action: { label: 'Kalendarz dywidend', to: '/labs/dividends' } });
    const best = [...POSITIONS].sort((a, b) => b.unrealizedPLN - a.unrealizedPLN)[0];
    out.push({ id: 'best', sev: 'success', cat: 'Wynik', title: `Największy wkład w zysk: ${best.ticker}`, body: `${f.money(best.unrealizedPLN, { sign: true })} niezrealizowanego zysku (${f.pct(best.unrealizedPct)}).`, rule: 'max(zysk niezrealizowany)', action: { label: 'Skąd mój wynik?', to: '/labs/breakdown' } });
    out.push({ id: 'ike', sev: 'warning', cat: 'Limity', title: 'IKE: wykorzystano 6 000 z 26 019 zł limitu na 2026', body: `Do końca roku zostało ${f.money(20019)} limitu ulgi. Wpłata przed 31.12 zwalnia przyszłe zyski z podatku Belki.`, rule: 'limit IKE (kwota przykładowa) − wpłaty w roku', action: { label: 'Cele', to: '/labs/goals' } });
    return out;
  }, [f]);

  const visible = insights.filter((i) => !hidden.includes(i.id) && (filter === 'all' || i.sev === filter));
  const count = (s: Sev) => insights.filter((i) => i.sev === s && !hidden.includes(i.id)).length;

  return (
    <Box>
      <PageHeader title="Insighty" subtitle="Asystent, który czyta księgę za Ciebie: każda obserwacja ma regułę, liczby i akcję." tags={['Asystent', 'reguły, nie czarna skrzynka']}
        actions={
          <ToggleButtonGroup size="small" exclusive value={filter} onChange={(_, v) => v && setFilter(v)}>
            <ToggleButton value="all">Wszystkie</ToggleButton>
            <ToggleButton value="error">Pilne ({count('error')})</ToggleButton>
            <ToggleButton value="warning">Uwaga ({count('warning')})</ToggleButton>
            <ToggleButton value="info">Info ({count('info')})</ToggleButton>
            <ToggleButton value="success">Szanse ({count('success')})</ToggleButton>
          </ToggleButtonGroup>
        }
      />
      <IdeaNote>
        Reguły (nie LLM) liczone z danych, które backend już ma — deterministyczne i testowalne. Przycisk „Dlaczego?” pokazuje regułę, więc użytkownik ufa podpowiedzi.
        W kolejnym kroku: tygodniowy e-mail / push z top 3 obserwacjami. Opcjonalnie LLM tylko do „przetłumaczenia” obserwacji na prosty język.
      </IdeaNote>
      <Stack spacing={1.5}>
        {visible.map((i) => (
          <Card key={i.id}>
            <CardContent sx={{ pb: 1 }}>
              <Alert severity={i.sev} icon={<AutoAwesome />} sx={{ p: 0, bgcolor: 'transparent', '& .MuiAlert-message': { width: '100%' } }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
                  <Typography sx={{ fontWeight: 700 }}>{i.title}</Typography>
                  <Chip size="small" label={i.cat} />
                </Box>
                <Typography variant="body2" color="text.secondary">{i.body}</Typography>
                <Collapse in={why === i.id}>
                  <Typography variant="caption" sx={{ display: 'block', mt: 1, fontFamily: 'monospace', p: 1, borderRadius: 1, bgcolor: 'action.hover' }}>Reguła: {i.rule}</Typography>
                </Collapse>
              </Alert>
            </CardContent>
            <CardActions sx={{ pt: 0, pl: 2 }}>
              {i.action && <Button size="small" variant="contained" component={RouterLink} to={i.action.to}>{i.action.label}</Button>}
              <Button size="small" onClick={() => setWhy(why === i.id ? null : i.id)}>Dlaczego?</Button>
              <Box sx={{ flex: 1 }} />
              <Button size="small" startIcon={<Snooze />} onClick={() => setHidden([...hidden, i.id])}>Odłóż 30 dni</Button>
              <Button size="small" startIcon={<Close />} color="inherit" onClick={() => setHidden([...hidden, i.id])}>Ukryj</Button>
            </CardActions>
          </Card>
        ))}
        {visible.length === 0 && (
          <Card><CardContent><Typography>Brak obserwacji w tej kategorii. <Button onClick={() => { setHidden([]); setFilter('all'); }}>Przywróć ukryte</Button></Typography></CardContent></Card>
        )}
      </Stack>
    </Box>
  );
}
