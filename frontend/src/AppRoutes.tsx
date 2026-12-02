import { lazy } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import ProtectedRoute from './components/ProtectedRoute';
import MainLayout from './components/MainLayout';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';

// Pages behind the login are split into their own chunks: the login screen does not
// download the charts library, and each page loads when first visited.
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const PocketDetailsPage = lazy(() => import('./pages/PocketDetailsPage'));
const PocketHistoryPage = lazy(() => import('./pages/PocketHistoryPage'));
const AggregatePortfolioPage = lazy(() => import('./pages/AggregatePortfolioPage'));
const AggregateHistoryPage = lazy(() => import('./pages/AggregateHistoryPage'));
const ChartsPage = lazy(() => import('./pages/ChartsPage'));

export default function AppRoutes() {
  return (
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
        <Route path="charts" element={<ChartsPage />} />
        <Route path="portfolio" element={<AggregatePortfolioPage />} />
        <Route path="portfolio/history" element={<AggregateHistoryPage />} />
        <Route path="pockets/:slug" element={<PocketDetailsPage />} />
        <Route path="pockets/:slug/history" element={<PocketHistoryPage />} />
      </Route>

      {/* Fallback */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
