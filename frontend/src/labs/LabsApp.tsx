import { Suspense, lazy, useMemo } from 'react';
import type { ComponentType, LazyExoticComponent } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Box, CircularProgress, CssBaseline } from '@mui/material';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { theme as baseTheme } from '../lib/theme';
import { LabsProvider, useLabs } from './LabsContext';
import LabsLayout from './LabsLayout';
import LabsHome from './pages/LabsHome';

const PAGES: Record<string, LazyExoticComponent<ComponentType>> = {
  dashboard: lazy(() => import('./pages/DashboardV2')),
  heatmap: lazy(() => import('./pages/HeatmapPage')),
  monthly: lazy(() => import('./pages/MonthlyReturnsPage')),
  allocation: lazy(() => import('./pages/AllocationPage')),
  mobile: lazy(() => import('./pages/MobilePage')),
  breakdown: lazy(() => import('./pages/BreakdownPage')),
  methodology: lazy(() => import('./pages/MethodologyPage')),
  risk: lazy(() => import('./pages/RiskPage')),
  whatif: lazy(() => import('./pages/WhatIfPage')),
  insights: lazy(() => import('./pages/InsightsPage')),
  rebalance: lazy(() => import('./pages/RebalancePage')),
  projection: lazy(() => import('./pages/ProjectionPage')),
  goals: lazy(() => import('./pages/GoalsPage')),
  bonds: lazy(() => import('./pages/BondsPage')),
  dividends: lazy(() => import('./pages/DividendsPage')),
  tax: lazy(() => import('./pages/TaxPage')),
  'quick-add': lazy(() => import('./pages/QuickAddPage')),
  journal: lazy(() => import('./pages/JournalPage')),
  alerts: lazy(() => import('./pages/AlertsPage')),
  watchlist: lazy(() => import('./pages/WatchlistPage')),
  'data-quality': lazy(() => import('./pages/DataQualityPage')),
  wrapped: lazy(() => import('./pages/WrappedPage')),
  share: lazy(() => import('./pages/SharePage')),
};

function Themed() {
  const { dark } = useLabs();
  const theme = useMemo(
    () =>
      dark
        ? createTheme({
            breakpoints: { values: baseTheme.breakpoints.values },
            typography: { fontFamily: baseTheme.typography.fontFamily, h4: { fontSize: '1.5rem', fontWeight: 600 }, h5: { fontSize: '1.25rem', fontWeight: 600 }, h6: { fontSize: '1rem', fontWeight: 600 } },
            shape: baseTheme.shape,
            components: {
              MuiButton: { styleOverrides: { root: { textTransform: 'none', fontWeight: 500 } } },
              MuiCard: { styleOverrides: { root: { backgroundImage: 'none', border: '1px solid #1f2937' } } },
            },
            palette: {
              mode: 'dark',
              primary: { main: '#2dd4bf', light: '#5eead4', dark: '#14b8a6' },
              secondary: { main: '#c084fc', light: '#d8b4fe', dark: '#a855f7' },
              success: { main: '#34d399' },
              error: { main: '#f87171' },
              background: { default: '#0b1120', paper: '#111827' },
              text: { primary: '#e5e7eb', secondary: '#9ca3af' },
              divider: '#1f2937',
            },
          })
        : baseTheme,
    [dark]
  );
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <LabsLayout>
        <Suspense fallback={<Box sx={{ display: 'flex', justifyContent: 'center', p: 8 }}><CircularProgress /></Box>}>
          <Routes>
            <Route index element={<LabsHome />} />
            {Object.entries(PAGES).map(([path, C]) => (
              <Route key={path} path={path} element={<C />} />
            ))}
            <Route path="*" element={<Navigate to="/labs" replace />} />
          </Routes>
        </Suspense>
      </LabsLayout>
    </ThemeProvider>
  );
}

export default function LabsApp() {
  return (
    <LabsProvider>
      <Themed />
    </LabsProvider>
  );
}
