import { Link as RouterLink, useLocation } from 'react-router-dom';
import {
  Box,
  Divider,
  Drawer,
  List,
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Tooltip,
  Typography,
} from '@mui/material';
import OverviewIcon from '@mui/icons-material/AccountBalance';
import HistoryIcon from '@mui/icons-material/History';
import DashboardIcon from '@mui/icons-material/Dashboard';
import ChartsIcon from '@mui/icons-material/ShowChart';
import { usePortfolioView } from '../../hooks/usePortfolioView';
import type { PortfolioView } from '../../lib/portfolioView';
import { aggregatePath, pocketPath } from '../../lib/routes';
import { TOPBAR_HEIGHT } from './Topbar';
import UserMenu from './UserMenu';

export const SIDEBAR_WIDTH = 256;
export const SIDEBAR_WIDTH_COLLAPSED = 64;

interface NavItem {
  label: string;
  path: string;
  icon: React.ReactNode;
}

const navItems: NavItem[] = [
  { label: 'Dashboard', path: '/', icon: <DashboardIcon /> },
  { label: 'Wykresy', path: '/charts', icon: <ChartsIcon /> },
];

interface SidebarProps {
  isOpen: boolean;
  isDesktop: boolean;
  onClose: () => void;
  collapsed: boolean;
  onOpenSettings: () => void;
}

/** The items that act on the selected view (all portfolios, or one). */
const viewItems = (view: PortfolioView): NavItem[] => [
  {
    label: 'Przegląd i walory',
    path: view.kind === 'aggregate' ? aggregatePath() : pocketPath(view.name),
    icon: <OverviewIcon />,
  },
  {
    label: 'Historia operacji',
    path: view.kind === 'aggregate' ? aggregatePath('history') : pocketPath(view.name, 'history'),
    icon: <HistoryIcon />,
  },
];

const itemSx = {
  minHeight: 44,
  borderRadius: 2,
  px: 1.5,
  gap: 1.5,
  '&.Mui-selected': {
    bgcolor: 'rgba(13, 155, 145, 0.1)',
    color: 'primary.dark',
    fontWeight: 600,
    '&:hover': { bgcolor: 'rgba(13, 155, 145, 0.16)' },
  },
} as const;

/**
 * Left navigation, structured like `PlatformSidebar` in waterworks-monitoring-platform:
 * a static, collapsible column from `lg` up, a drawer below it, and the user menu pinned
 * to the bottom.
 */
export default function Sidebar({
  isOpen,
  isDesktop,
  onClose,
  collapsed,
  onOpenSettings,
}: SidebarProps) {
  const location = useLocation();
  const view = usePortfolioView();

  // Only the static column collapses; the drawer always shows labels.
  const compact = isDesktop && collapsed;
  const closeDrawer = isDesktop ? undefined : onClose;

  const renderNavButton = (item: NavItem) => {
    const button = (
      <ListItemButton
        component={RouterLink}
        to={item.path}
        selected={location.pathname === item.path}
        onClick={closeDrawer}
        sx={{ ...itemSx, justifyContent: compact ? 'center' : 'flex-start' }}
      >
        <ListItemIcon sx={{ minWidth: 0, color: 'inherit', opacity: 0.7 }}>
          {item.icon}
        </ListItemIcon>
        {!compact && (
          <ListItemText
            primary={item.label}
            slotProps={{ primary: { variant: 'body2', fontWeight: 'inherit' } }}
          />
        )}
      </ListItemButton>
    );
    return compact ? (
      <Tooltip title={item.label} placement="right">
        {button}
      </Tooltip>
    ) : (
      button
    );
  };

  const content = (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', overflowY: 'auto' }}>
      <Box component="nav" sx={{ flex: 1, py: 2, px: compact ? 0.5 : 1 }}>
        {!compact && (
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{
              display: 'block',
              px: 1.5,
              py: 1,
              fontWeight: 600,
              textTransform: 'uppercase',
              letterSpacing: '0.05em',
            }}
          >
            Nawigacja
          </Typography>
        )}
        <List disablePadding sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
          {navItems.map((item) => (
            <ListItem key={item.path} disablePadding>
              {renderNavButton(item)}
            </ListItem>
          ))}
        </List>

        <Divider sx={{ my: 1.5 }} />
        {!compact && (
          <Typography
            variant="caption"
            color="text.secondary"
            noWrap
            sx={{
              display: 'block',
              px: 1.5,
              py: 1,
              fontWeight: 600,
              textTransform: 'uppercase',
              letterSpacing: '0.05em',
            }}
          >
            {view.kind === 'aggregate' ? 'Wszystkie portfele' : view.name}
          </Typography>
        )}
        <List disablePadding sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
          {viewItems(view).map((item) => (
            <ListItem key={item.path} disablePadding>
              {renderNavButton(item)}
            </ListItem>
          ))}
        </List>
      </Box>

      <UserMenu onNavigate={closeDrawer} onOpenSettings={onOpenSettings} collapsed={compact} />
    </Box>
  );

  if (isDesktop) {
    return (
      <Box
        component="aside"
        sx={{
          flex: 'none',
          width: collapsed ? SIDEBAR_WIDTH_COLLAPSED : SIDEBAR_WIDTH,
          transition: 'width 300ms',
          bgcolor: 'background.paper',
          borderRight: 1,
          borderColor: 'divider',
          overflow: 'hidden',
        }}
      >
        {content}
      </Box>
    );
  }

  // Below `lg` the drawer sits under the topbar, like in waterworks.
  return (
    <Drawer
      variant="temporary"
      open={isOpen}
      onClose={onClose}
      slotProps={{
        root: { keepMounted: true },
        backdrop: { sx: { top: TOPBAR_HEIGHT } },
        paper: {
          sx: {
            top: TOPBAR_HEIGHT,
            height: `calc(100% - ${TOPBAR_HEIGHT}px)`,
            width: SIDEBAR_WIDTH,
            maxWidth: '85vw',
            boxSizing: 'border-box',
          },
        },
      }}
    >
      {content}
    </Drawer>
  );
}
