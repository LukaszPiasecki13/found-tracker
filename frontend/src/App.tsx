import { lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import CssBaseline from '@mui/material/CssBaseline';
import { theme } from './lib/theme';
import { AuthProvider } from './contexts/AuthContext';
import BackendWakeupPopup from './components/BackendWakeupPopup';
import ProtectedRoute from './components/ProtectedRoute';
import MainLayout from './components/MainLayout';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';

// Pages behind the login are split into their own chunks: the login screen does not
// download the charts library, and each page loads when first visited.
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const PocketDetailsPage = lazy(() => import('./pages/PocketDetailsPage'));
const PocketHistoryPage = lazy(() => import('./pages/PocketHistoryPage'));
const PocketChartsPage = lazy(() => import('./pages/PocketChartsPage'));
const AccountChartsPage = lazy(() => import('./pages/AccountChartsPage'));
const PocketComparisonPage = lazy(() => import('./pages/PocketComparisonPage'));
const OperationsPage = lazy(() => import('./pages/OperationsPage'));

function App() {
  return (
    <BrowserRouter>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        <BackendWakeupPopup />
        <AuthProvider>
          <Routes>
            {/* Public routes */}
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />

            {/* Protected routes share the layout; pages render in its <Outlet /> */}
            <Route
              element={
                <ProtectedRoute>
                  <MainLayout />
                </ProtectedRoute>
              }
            >
              <Route index element={<DashboardPage />} />
              <Route path="pockets/:slug" element={<PocketDetailsPage />} />
              <Route path="pockets/:slug/history" element={<PocketHistoryPage />} />
              <Route path="pockets/:slug/charts" element={<PocketChartsPage />} />
              <Route path="account/charts" element={<AccountChartsPage />} />
              <Route path="compare" element={<PocketComparisonPage />} />
              <Route path="operations" element={<OperationsPage />} />
            </Route>

            {/* Fallback */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  );
}

export default App;
