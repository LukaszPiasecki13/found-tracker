import { useState } from 'react';
import type { ReactNode } from 'react';
import { Avatar, Box, Chip, Collapse, Fab, Stack, Typography, useTheme } from '@mui/material';
import { Add, Fingerprint, Home, MoreHoriz, OfflineBolt, Paid, PieChart as PieIcon, Widgets, WifiOff } from '@mui/icons-material';
import { Area, AreaChart, ResponsiveContainer, YAxis } from 'recharts';
import { ACCOUNT_SERIES, PORTFOLIOS, PORTFOLIO_SERIES, POSITIONS, SUMMARY, sliceByRange, thin } from '../mock/data';
import { useFmt } from '../LabsContext';
import { IdeaNote, PageHeader, Panel, Signed } from '../ui';

type Tab = 'home' | 'portfolios' | 'add' | 'income' | 'more';

function Phone({ children }: { children: ReactNode }) {
  return (
    <Box sx={{ width: 380, maxWidth: '100%', height: 780, borderRadius: '44px', border: '12px solid #111', boxShadow: '0 30px 60px rgba(0,0,0,0.25)', overflow: 'hidden', position: 'relative', bgcolor: 'background.default', mx: 'auto' }}>
      <Box sx={{ position: 'absolute', top: 6, left: '50%', transform: 'translateX(-50%)', width: 110, height: 26, bgcolor: '#111', borderRadius: 20, zIndex: 3 }} />
      {children}
    </Box>
  );
}

export default function MobilePage() {
  const t = useTheme();
  const f = useFmt();
  const [tab, setTab] = useState<Tab>('home');
  const [range, setRange] = useState('1M');
  const [open, setOpen] = useState<string | null>(null);
  const data = thin(sliceByRange(ACCOUNT_SERIES, range), 80);
  const ch = data[data.length - 1].profit - data[0].profit;

  const nav: [Tab, string, ReactNode][] = [['home', 'Start', <Home key="h" />], ['portfolios', 'Portfele', <PieIcon key="p" />], ['add', '', null], ['income', 'Dochód', <Paid key="i" />], ['more', 'Więcej', <MoreHoriz key="m" />]];

  return (
    <Box>
      <PageHeader title="Widok mobilny (PWA)" subtitle="Kompaktowy ekran startowy zaprojektowany pod kciuk — nie przeskalowany desktop. Klikalny prototyp." tags={['Mobile', 'PWA']} />
      <IdeaNote>
        Recenzje aplikacji myfund: „wygląda jak port z PC”, brak widoku kompaktowego, niezapamiętane sortowanie, klawiatura zasłania przyciski. FundTracker może wygrać mobile
        jako <b>PWA</b> na tym samym React + MUI: dolna nawigacja, duży przycisk „+”, karty zamiast tabel, tryb offline z ostatnim snapshotem.
      </IdeaNote>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '420px 1fr' }, gap: 4, alignItems: 'start' }}>
        <Phone>
          <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
            <Box sx={{ flex: 1, overflowY: 'auto', p: 2, pt: 5 }}>
              {tab === 'home' && (
                <>
                  <Typography variant="caption" color="text.secondary">Wartość konta</Typography>
                  <Typography sx={{ fontSize: 32, fontWeight: 800, lineHeight: 1.1 }}>{f.money(SUMMARY.value)}</Typography>
                  <Signed value={ch} small>{f.money(ch, { sign: true })} · {range}</Signed>
                  <Box sx={{ height: 130, mx: -2, mt: 1 }}>
                    <ResponsiveContainer>
                      <AreaChart data={data}>
                        <YAxis hide domain={['auto', 'auto']} />
                        <Area dataKey="value" stroke={t.palette.primary.main} fill={t.palette.primary.main} fillOpacity={0.15} strokeWidth={2} dot={false} isAnimationActive={false} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </Box>
                  <Stack direction="row" spacing={0.5} sx={{ justifyContent: 'space-between', mb: 2 }}>
                    {['1D', '1M', '3M', 'YTD', '1Y', 'MAX'].map((r) => <Chip key={r} size="small" label={r} color={range === r ? 'primary' : 'default'} onClick={() => setRange(r === '1D' ? '1M' : r)} />)}
                  </Stack>
                  <Typography variant="overline" color="text.secondary">Pozycje</Typography>
                  {POSITIONS.slice(0, 9).map((p) => (
                    <Box key={p.portfolioId + p.ticker} onClick={() => setOpen(open === p.ticker ? null : p.ticker)} sx={{ py: 1, borderBottom: 1, borderColor: 'divider', cursor: 'pointer' }}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                        <Avatar sx={{ width: 34, height: 34, fontSize: 11, fontWeight: 700, bgcolor: 'action.selected', color: 'text.primary' }}>{p.ticker.slice(0, 4)}</Avatar>
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Typography variant="body2" sx={{ fontWeight: 700 }} noWrap>{p.name}</Typography>
                          <Typography variant="caption" color="text.secondary">{p.weight.toFixed(1)}% konta</Typography>
                        </Box>
                        <Box sx={{ textAlign: 'right' }}>
                          <Typography variant="body2" sx={{ fontWeight: 700 }}>{f.money(p.valuePLN)}</Typography>
                          <Signed value={p.dayChangePct} small />
                        </Box>
                      </Box>
                      <Collapse in={open === p.ticker}>
                        <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
                          <Chip size="small" label={`Zysk ${f.pct(p.unrealizedPct, 1)}`} />
                          <Chip size="small" label="Kup" color="primary" />
                          <Chip size="small" label="Sprzedaj" />
                        </Stack>
                      </Collapse>
                    </Box>
                  ))}
                </>
              )}
              {tab === 'portfolios' && (
                <Stack spacing={1.5}>
                  <Typography variant="h6">Portfele</Typography>
                  {PORTFOLIOS.map((p) => {
                    const s = PORTFOLIO_SERIES[p.id];
                    const l = s[s.length - 1];
                    return (
                      <Box key={p.id} sx={{ p: 2, borderRadius: 3, color: '#fff', background: `linear-gradient(135deg, ${p.color}, ${p.color}aa)` }}>
                        <Typography variant="body2" sx={{ opacity: 0.9 }}>{p.name}</Typography>
                        <Typography sx={{ fontSize: 24, fontWeight: 800 }}>{f.money(l.value)}</Typography>
                        <Typography variant="caption">TWR {f.pct(l.twr)} · {p.ccy}</Typography>
                      </Box>
                    );
                  })}
                </Stack>
              )}
              {tab === 'add' && (
                <Stack spacing={1.5}>
                  <Typography variant="h6">Nowa operacja</Typography>
                  {['Kupno', 'Sprzedaż', 'Wpłata', 'Dywidenda', 'Przewalutowanie', 'Import z XTB'].map((x) => (
                    <Box key={x} sx={{ p: 2, borderRadius: 3, border: 1, borderColor: 'divider', fontWeight: 700 }}>{x}</Box>
                  ))}
                  <Typography variant="caption" color="text.secondary">Formularz otwiera się jako arkusz od dołu — przyciski zawsze nad klawiaturą.</Typography>
                </Stack>
              )}
              {tab === 'income' && (
                <Stack spacing={1.5}>
                  <Typography variant="h6">Dochód</Typography>
                  <Box sx={{ p: 2, borderRadius: 3, bgcolor: 'success.main', color: '#fff' }}>
                    <Typography variant="body2">Dywidendy w tym roku</Typography>
                    <Typography sx={{ fontSize: 26, fontWeight: 800 }}>{f.money(SUMMARY.dividends * 0.3)}</Typography>
                  </Box>
                  {['MSFT · 18.12', 'JNJ · 15.12', 'KO · 15.12', 'AAPL · 15.02'].map((x) => <Box key={x} sx={{ p: 1.5, borderRadius: 2, border: 1, borderColor: 'divider' }}>{x}</Box>)}
                </Stack>
              )}
              {tab === 'more' && (
                <Stack spacing={1}>
                  <Typography variant="h6">Więcej</Typography>
                  {['Ustawienia', 'Waluta wyświetlania', 'Tryb prywatny', 'Alerty', 'Jak liczymy', 'Wyloguj'].map((x) => <Box key={x} sx={{ p: 1.5, borderBottom: 1, borderColor: 'divider' }}>{x}</Box>)}
                </Stack>
              )}
            </Box>
            <Box sx={{ display: 'flex', borderTop: 1, borderColor: 'divider', bgcolor: 'background.paper', pb: 2, pt: 0.5, position: 'relative' }}>
              {nav.map(([k, label, icon]) =>
                k === 'add' ? (
                  <Box key={k} sx={{ flex: 1, display: 'flex', justifyContent: 'center' }}>
                    <Fab color="primary" size="medium" sx={{ mt: -3 }} onClick={() => setTab('add')}><Add /></Fab>
                  </Box>
                ) : (
                  <Box key={k} onClick={() => setTab(k)} sx={{ flex: 1, textAlign: 'center', cursor: 'pointer', color: tab === k ? 'primary.main' : 'text.secondary', pt: 0.5 }}>
                    {icon}
                    <Typography sx={{ fontSize: 10, fontWeight: tab === k ? 700 : 400 }}>{label}</Typography>
                  </Box>
                )
              )}
            </Box>
          </Box>
        </Phone>
        <Stack spacing={2}>
          {[
            [<OfflineBolt key="1" />, 'Instalowalna PWA', 'Ikona na ekranie, pełny ekran, szybki start z cache (vite-plugin-pwa). Bez App Store.'],
            [<WifiOff key="2" />, 'Tryb offline', 'Ostatni snapshot konta w IndexedDB — wartość widać w metrze bez zasięgu, z etykietą „stan z 17:35”.'],
            [<Fingerprint key="3" />, 'Logowanie biometrią', 'WebAuthn / passkey zamiast hasła — także lepsze niż token w localStorage (ADR 0012).'],
            [<Widgets key="4" />, 'Widok kompaktowy i zapamiętane ustawienia', 'Sortowanie, zakres wykresu i rozwinięte sekcje zapamiętywane per urządzenie.'],
          ].map(([icon, title, body]) => (
            <Panel key={title as string}>
              <Box sx={{ display: 'flex', gap: 2 }}>
                <Avatar sx={{ bgcolor: 'primary.main' }}>{icon}</Avatar>
                <Box>
                  <Typography sx={{ fontWeight: 700 }}>{title}</Typography>
                  <Typography variant="body2" color="text.secondary">{body}</Typography>
                </Box>
              </Box>
            </Panel>
          ))}
        </Stack>
      </Box>
    </Box>
  );
}
