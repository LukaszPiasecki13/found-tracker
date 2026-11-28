import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Link as RouterLink, useLocation, useNavigate } from 'react-router-dom';
import {
  AppBar, Box, Button, Dialog, Drawer, IconButton, InputAdornment, List, ListItemButton, ListItemText, ListSubheader,
  MenuItem, Select, TextField, Toolbar, Tooltip, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import {
  ArrowBack, DarkMode, KeyboardCommandKey, LightMode, Menu as MenuIcon, Science, Search, Visibility, VisibilityOff,
} from '@mui/icons-material';
import { CATEGORIES, MOCKUPS } from './registry';
import { useLabs } from './LabsContext';
import type { Ccy } from './mock/data';

const W = 280;

function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const loc = useLocation();
  return (
    <Box sx={{ overflowY: 'auto', height: '100%', pb: 4 }}>
      <Box sx={{ p: 2, display: 'flex', alignItems: 'center', gap: 1 }}>
        <Science color="secondary" />
        <Box>
          <Typography sx={{ fontWeight: 700, lineHeight: 1.2 }}>FundTracker Labs</Typography>
          <Typography variant="caption" color="text.secondary">{MOCKUPS.length} mockupów funkcji</Typography>
        </Box>
      </Box>
      <List dense disablePadding>
        <ListItemButton component={RouterLink} to="/labs" selected={loc.pathname === '/labs' || loc.pathname === '/labs/'} onClick={onNavigate} sx={{ mx: 1, borderRadius: 2 }}>
          <ListItemText primary="Przegląd i analiza" slotProps={{ primary: { fontWeight: 600 } }} />
        </ListItemButton>
        {CATEGORIES.map((c) => (
          <Box key={c}>
            <ListSubheader sx={{ bgcolor: 'transparent', lineHeight: '32px', mt: 1, fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.06em' }}>{c}</ListSubheader>
            {MOCKUPS.filter((m) => m.category === c).map((m) => (
              <ListItemButton
                key={m.path}
                component={RouterLink}
                to={`/labs/${m.path}`}
                selected={loc.pathname === `/labs/${m.path}`}
                onClick={onNavigate}
                sx={{ mx: 1, borderRadius: 2, py: 0.25 }}
              >
                <ListItemText primary={m.title} slotProps={{ primary: { variant: 'body2' } }} />
              </ListItemButton>
            ))}
          </Box>
        ))}
      </List>
    </Box>
  );
}

interface PaletteItem {
  label: string;
  hint: string;
  run: () => void;
}

function CommandPalette() {
  const { paletteOpen, setPaletteOpen, dark, setDark, privacy, setPrivacy, setDisplayCcy } = useLabs();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen(!paletteOpen);
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [paletteOpen, setPaletteOpen]);

  const items = useMemo<PaletteItem[]>(() => {
    const all: PaletteItem[] = [
      ...MOCKUPS.map((m) => ({ label: m.title, hint: `Przejdź · ${m.category}`, run: () => nav(`/labs/${m.path}`) })),
      { label: dark ? 'Jasny motyw' : 'Ciemny motyw', hint: 'Akcja', run: () => setDark(!dark) },
      { label: privacy ? 'Pokaż kwoty' : 'Ukryj kwoty (tryb prywatny)', hint: 'Akcja · Shift+P', run: () => setPrivacy(!privacy) },
      { label: 'Waluta wyświetlania: PLN', hint: 'Akcja', run: () => setDisplayCcy('PLN') },
      { label: 'Waluta wyświetlania: EUR', hint: 'Akcja', run: () => setDisplayCcy('EUR') },
      { label: 'Waluta wyświetlania: USD', hint: 'Akcja', run: () => setDisplayCcy('USD') },
      { label: 'Kup walor…', hint: 'Operacja', run: () => nav('/labs/quick-add?q=kup ') },
      { label: 'Dodaj wpłatę…', hint: 'Operacja', run: () => nav('/labs/quick-add?q=wpłata ') },
      { label: 'Wróć do aplikacji', hint: 'Nawigacja', run: () => nav('/') },
    ];
    const n = q.trim().toLowerCase();
    return n ? all.filter((i) => (i.label + ' ' + i.hint).toLowerCase().includes(n)) : all;
  }, [q, dark, privacy, nav, setDark, setPrivacy, setDisplayCcy]);

  const close = () => {
    setPaletteOpen(false);
    setQ('');
    setSel(0);
  };

  return (
    <Dialog open={paletteOpen} onClose={close} fullWidth maxWidth="sm" slotProps={{ paper: { sx: { position: 'absolute', top: '12%' } } }}>
      <TextField
        autoFocus
        fullWidth
        placeholder="Szukaj ekranu lub akcji…  (↑↓ Enter)"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setSel(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setSel((s) => Math.min(s + 1, items.length - 1));
          if (e.key === 'ArrowUp') setSel((s) => Math.max(s - 1, 0));
          if (e.key === 'Enter' && items[sel]) {
            items[sel].run();
            close();
          }
        }}
        slotProps={{ input: { startAdornment: <InputAdornment position="start"><Search /></InputAdornment>, sx: { fontSize: 18, '& fieldset': { border: 'none' } } } }}
        sx={{ borderBottom: 1, borderColor: 'divider' }}
      />
      <List dense sx={{ maxHeight: 380, overflowY: 'auto' }}>
        {items.map((i, idx) => (
          <ListItemButton key={i.label} selected={idx === sel} onClick={() => { i.run(); close(); }} onMouseEnter={() => setSel(idx)}>
            <ListItemText primary={i.label} secondary={i.hint} />
          </ListItemButton>
        ))}
        {items.length === 0 && <Typography sx={{ p: 2 }} color="text.secondary">Nic nie znaleziono.</Typography>}
      </List>
    </Dialog>
  );
}

export default function LabsLayout({ children }: { children: ReactNode }) {
  const theme = useTheme();
  const desktop = useMediaQuery(theme.breakpoints.up('lg'));
  const [open, setOpen] = useState(false);
  const { dark, setDark, privacy, setPrivacy, displayCcy, setDisplayCcy, setPaletteOpen } = useLabs();
  const loc = useLocation();

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName; // event target is an Element in the DOM
      if (e.shiftKey && e.key === 'P' && tag !== 'INPUT' && tag !== 'TEXTAREA') setPrivacy(!privacy);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [privacy, setPrivacy]);

  useEffect(() => {
    document.getElementById('labs-main')?.scrollTo({ top: 0 });
  }, [loc.pathname]);

  return (
    <Box sx={{ display: 'flex', height: '100dvh', bgcolor: 'background.default', color: 'text.primary' }}>
      {desktop ? (
        <Box component="aside" sx={{ width: W, flex: 'none', borderRight: 1, borderColor: 'divider', bgcolor: 'background.paper' }}>
          <NavList />
        </Box>
      ) : (
        <Drawer open={open} onClose={() => setOpen(false)} slotProps={{ paper: { sx: { width: W, maxWidth: '85vw' } } }}>
          <NavList onNavigate={() => setOpen(false)} />
        </Drawer>
      )}
      <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <AppBar position="sticky" color="inherit" elevation={0} sx={{ borderBottom: 1, borderColor: 'divider', bgcolor: 'background.paper' }}>
          <Toolbar sx={{ gap: 1, px: { xs: 1, sm: 2 } }}>
            {!desktop && (
              <IconButton onClick={() => setOpen(true)} aria-label="Menu"><MenuIcon /></IconButton>
            )}
            <Button
              onClick={() => setPaletteOpen(true)}
              variant="outlined"
              color="inherit"
              startIcon={<Search />}
              endIcon={<Box component="span" sx={{ display: { xs: 'none', sm: 'inline-flex' }, alignItems: 'center', fontSize: 12, opacity: 0.6 }}><KeyboardCommandKey sx={{ fontSize: 14 }} />K</Box>}
              sx={{ borderColor: 'divider', color: 'text.secondary', justifyContent: 'flex-start', minWidth: { xs: 0, sm: 260 } }}
            >
              <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>Szukaj lub wykonaj akcję…</Box>
            </Button>
            <Box sx={{ flex: 1 }} />
            <Tooltip title="Waluta wyświetlania (przeliczenie całego konta)">
              <Select size="small" value={displayCcy} onChange={(e) => setDisplayCcy(e.target.value as Ccy) /* Select value is one of the listed options */} sx={{ minWidth: 80 }}>
                <MenuItem value="PLN">PLN</MenuItem>
                <MenuItem value="EUR">EUR</MenuItem>
                <MenuItem value="USD">USD</MenuItem>
              </Select>
            </Tooltip>
            <Tooltip title={privacy ? 'Pokaż kwoty (Shift+P)' : 'Tryb prywatny — ukryj kwoty (Shift+P)'}>
              <IconButton onClick={() => setPrivacy(!privacy)} color={privacy ? 'secondary' : 'default'}>
                {privacy ? <VisibilityOff /> : <Visibility />}
              </IconButton>
            </Tooltip>
            <Tooltip title={dark ? 'Jasny motyw' : 'Ciemny motyw'}>
              <IconButton onClick={() => setDark(!dark)}>{dark ? <LightMode /> : <DarkMode />}</IconButton>
            </Tooltip>
            <Tooltip title="Wróć do aplikacji">
              <IconButton component={RouterLink} to="/"><ArrowBack /></IconButton>
            </Tooltip>
          </Toolbar>
        </AppBar>
        <Box id="labs-main" component="main" sx={{ flex: 1, overflow: 'auto', p: { xs: 2, sm: 3 } }}>
          <Box sx={{ maxWidth: 1440, mx: 'auto' }}>{children}</Box>
        </Box>
      </Box>
      <CommandPalette />
    </Box>
  );
}
