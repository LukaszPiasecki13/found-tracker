import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Button, Divider, ListItemText, Menu, MenuItem, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { useAccountPositions } from '../../hooks/useAccountPositions';
import { usePockets } from '../../hooks/usePockets';
import { usePortfolioView } from '../../hooks/usePortfolioView';
import { useAuth } from '../../contexts/AuthContext';
import { AGGREGATE_VIEW, saveLastView, type PortfolioView } from '../../lib/portfolioView';
import { aggregatePath, pocketPath } from '../../lib/routes';
import { NO_VALUE, formatMoney, formatNumber } from '../../utils/formatMoney';
import AddPocketDialog from '../dialogs/AddPocketDialog';

const ALL_PORTFOLIOS = 'Wszystkie portfele';

/** A balance for a menu row: whole units, the dollar as `$`, a dash when there is none. */
const formatSwitcherValue = (value: number | null | undefined, currencyCode: string) => {
  if (value == null) return NO_VALUE;
  if (currencyCode === 'USD') return `$${formatNumber(value, 0)}`;
  return formatMoney(value, currencyCode, 'symbol', 0);
};

/**
 * The portfolio switcher in the top bar: "Wszystkie portfele" first, then every portfolio
 * with its value, then "+ Dodaj portfel". The choice is a route, so it also ends up in the
 * URL and in the sidebar.
 */
export default function PortfolioSwitcher() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const view = usePortfolioView();
  const { data: pockets } = usePockets();
  // A missing rate fails the whole account view: the row then shows a dash, the menu works.
  const { data: account } = useAccountPositions();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [addOpen, setAddOpen] = useState(false);

  const choose = (next: PortfolioView) => {
    setAnchor(null);
    saveLastView(user?.id, next);
    navigate(next.kind === 'aggregate' ? aggregatePath() : pocketPath(next.name));
  };

  const isAggregate = view.kind === 'aggregate';
  const currentLabel = view.kind === 'aggregate' ? ALL_PORTFOLIOS : view.name;

  return (
    <>
      <Button
        color="inherit"
        onClick={(event) => setAnchor(event.currentTarget)}
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        aria-label={`Wybrany widok: ${currentLabel}`}
        endIcon={<ExpandMoreIcon />}
        sx={{ maxWidth: { xs: 160, sm: 280 }, textTransform: 'none', fontWeight: 600 }}
      >
        <Typography variant="body2" noWrap fontWeight="inherit">
          {currentLabel}
        </Typography>
      </Button>
      <Menu
        anchorEl={anchor}
        open={anchor !== null}
        onClose={() => setAnchor(null)}
        slotProps={{ paper: { sx: { minWidth: 260, maxWidth: '90vw' } } }}
      >
        <MenuItem selected={isAggregate} onClick={() => choose(AGGREGATE_VIEW)}>
          <ListItemText primary={ALL_PORTFOLIOS} />
          <Typography variant="body2" color="text.secondary" sx={{ ml: 2 }}>
            {formatSwitcherValue(account?.total_value, account?.currency ?? 'PLN')}
          </Typography>
        </MenuItem>
        <Divider />
        {(pockets ?? []).map((pocket) => (
          <MenuItem
            key={pocket.id}
            selected={view.kind === 'pocket' && view.name === pocket.name}
            onClick={() => choose({ kind: 'pocket', name: pocket.name })}
          >
            <ListItemText primary={pocket.name} slotProps={{ primary: { noWrap: true } }} />
            <Typography variant="body2" color="text.secondary" sx={{ ml: 2 }}>
              {formatSwitcherValue(
                pocket.rate_missing ? null : (pocket.total_value ?? pocket.cash_balance),
                pocket.base_currency.code
              )}
            </Typography>
          </MenuItem>
        ))}
        <Divider />
        <MenuItem
          onClick={() => {
            setAnchor(null);
            setAddOpen(true);
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <AddIcon fontSize="small" />
            Dodaj portfel
          </Box>
        </MenuItem>
      </Menu>
      <AddPocketDialog open={addOpen} onClose={() => setAddOpen(false)} />
    </>
  );
}
