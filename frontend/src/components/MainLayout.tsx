import { Suspense, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Box, CircularProgress } from '@mui/material';
import { useSidebarDrawer } from '../hooks/useSidebarDrawer';
import ErrorBoundary from './ErrorBoundary';
import PortfolioSwitcher from './layout/PortfolioSwitcher';
import Sidebar from './layout/Sidebar';
import Topbar from './layout/Topbar';
import SettingsDialog from './settings/SettingsDialog';

const PageLoader = () => (
  <Box display="flex" justifyContent="center" alignItems="center" minHeight="60vh">
    <CircularProgress aria-label="Ładowanie strony" />
  </Box>
);

/**
 * App shell shared with waterworks-monitoring-platform: sidebar on the left (user menu at
 * its bottom), topbar above the content, settings in a fullscreen dialog. Pages render in
 * the `<Outlet />`; a page that crashes takes only the content area down, and moving to
 * another URL clears the error.
 */
export default function MainLayout() {
  const drawer = useSidebarDrawer();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  return (
    <Box sx={{ display: 'flex', height: '100dvh', bgcolor: 'background.default' }}>
      <Sidebar
        isOpen={drawer.isOpen}
        isDesktop={drawer.isDesktop}
        onClose={drawer.close}
        collapsed={collapsed}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
        <Topbar
          onMenuClick={drawer.toggle}
          isSidebarOpen={drawer.isOpen}
          collapsed={collapsed}
          onToggleSidebar={() => setCollapsed((c) => !c)}
          actions={<PortfolioSwitcher />}
        />
        <Box component="main" sx={{ flex: 1, minWidth: 0, overflow: 'auto', p: 3 }}>
          <ErrorBoundary variant="page" resetKey={location.pathname}>
            <Suspense fallback={<PageLoader />}>
              <Outlet />
            </Suspense>
          </ErrorBoundary>
        </Box>
      </Box>

      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </Box>
  );
}
