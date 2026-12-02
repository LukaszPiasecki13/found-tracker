import React, { useState } from 'react';
import {
  Box,
  Chip,
  CircularProgress,
  IconButton,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableFooter,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import type { AccountPosition } from '../types/api';
import {
  formatMoney,
  formatPercent,
  formatPlainPercent,
  formatQuantity,
} from '../utils/formatMoney';

interface AggregatePositionsTableProps {
  positions: AccountPosition[];
  /** The account currency every amount is in. */
  currencyCode: string;
  isLoading?: boolean;
}

/** "1 portfel", "2-4 portfele", otherwise "portfeli" (11-14 take the last form). */
const portfolioCount = (count: number): string => {
  const lastDigit = count % 10;
  const lastTwo = count % 100;
  if (count === 1) return '1 portfel';
  if (lastDigit >= 2 && lastDigit <= 4 && !(lastTwo >= 12 && lastTwo <= 14)) {
    return `${count} portfele`;
  }
  return `${count} portfeli`;
};

const gainColor = (value: number) => (value >= 0 ? 'success.main' : 'error.main');

interface RowProps {
  position: AccountPosition;
  currencyCode: string;
  columnCount: number;
}

const AggregateRow: React.FC<RowProps> = ({ position, currencyCode, columnCount }) => {
  const [expanded, setExpanded] = useState(false);
  const count = position.holdings.length;
  const label = `${position.asset.ticker}: podział na portfele`;

  return (
    <>
      <TableRow hover>
        <TableCell padding="checkbox">
          <IconButton
            size="small"
            aria-label={label}
            aria-expanded={expanded}
            onClick={() => setExpanded((open) => !open)}
          >
            {expanded ? <ExpandLessIcon fontSize="small" /> : <ExpandMoreIcon fontSize="small" />}
          </IconButton>
        </TableCell>
        <TableCell>
          <Typography variant="body2" fontWeight="bold">
            {position.asset.ticker}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {position.asset.name}
          </Typography>
        </TableCell>
        <TableCell>
          <Chip label={position.asset.asset_class.name} size="small" />
        </TableCell>
        <TableCell align="right">{formatQuantity(position.quantity)}</TableCell>
        <TableCell align="right">{formatMoney(position.market_value, currencyCode)}</TableCell>
        <TableCell align="right">
          <Typography variant="body2" color={gainColor(position.unrealized_pnl)}>
            {formatMoney(position.unrealized_pnl, currencyCode)}
          </Typography>
        </TableCell>
        <TableCell align="right">
          <Typography variant="body2" fontWeight="bold" color={gainColor(position.return_pct)}>
            {formatPercent(position.return_pct)}
          </Typography>
        </TableCell>
        <TableCell align="right">{formatPlainPercent(position.weight_pct)}</TableCell>
        <TableCell>
          <Chip label={portfolioCount(count)} size="small" variant="outlined" />
        </TableCell>
      </TableRow>
      {expanded && (
        <TableRow>
          <TableCell colSpan={columnCount} sx={{ bgcolor: 'action.hover' }}>
            <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 1 }}>
              W portfelach
            </Typography>
            <Table size="small" aria-label={`${position.asset.ticker}: portfele`}>
              <TableHead>
                <TableRow>
                  <TableCell>Portfel</TableCell>
                  <TableCell align="right">Ilość</TableCell>
                  <TableCell align="right">Wartość ({currencyCode})</TableCell>
                  <TableCell align="right">Zysk/Strata ({currencyCode})</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {position.holdings.map((holding) => (
                  <TableRow key={holding.portfolio_id}>
                    <TableCell>{holding.portfolio_name}</TableCell>
                    <TableCell align="right">{formatQuantity(holding.quantity)}</TableCell>
                    <TableCell align="right">
                      {formatMoney(holding.market_value, currencyCode)}
                    </TableCell>
                    <TableCell align="right">
                      <Typography variant="body2" color={gainColor(holding.unrealized_pnl)}>
                        {formatMoney(holding.unrealized_pnl, currencyCode)}
                      </Typography>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableCell>
        </TableRow>
      )}
    </>
  );
};

/**
 * One row per asset over all portfolios, in the account currency. The row sums what the
 * portfolios hold (each portfolio keeps its own FIFO cost); the "W portfelach" detail shows
 * the split.
 */
const AggregatePositionsTable: React.FC<AggregatePositionsTableProps> = ({
  positions,
  currencyCode,
  isLoading = false,
}) => {
  if (isLoading) {
    return (
      <Box display="flex" justifyContent="center" p={4}>
        <CircularProgress />
      </Box>
    );
  }

  if (positions.length === 0) {
    return (
      <Paper sx={{ p: 4, textAlign: 'center' }}>
        <Typography color="text.secondary">Brak pozycji w żadnym portfelu</Typography>
      </Paper>
    );
  }

  const columnCount = 9;
  const totalValue = positions.reduce((sum, position) => sum + position.market_value, 0);
  const totalProfit = positions.reduce((sum, position) => sum + position.unrealized_pnl, 0);

  return (
    <TableContainer component={Paper}>
      <Table>
        <TableHead>
          <TableRow>
            <TableCell padding="checkbox" />
            <TableCell sx={{ fontWeight: 'bold' }}>Ticker</TableCell>
            <TableCell sx={{ fontWeight: 'bold' }}>Klasa</TableCell>
            <TableCell align="right" sx={{ fontWeight: 'bold' }}>
              Ilość
            </TableCell>
            <TableCell align="right" sx={{ fontWeight: 'bold' }}>
              Wartość ({currencyCode})
            </TableCell>
            <TableCell align="right" sx={{ fontWeight: 'bold' }}>
              Zysk/Strata ({currencyCode})
            </TableCell>
            <TableCell align="right" sx={{ fontWeight: 'bold' }}>
              Zwrot %
            </TableCell>
            <TableCell align="right" sx={{ fontWeight: 'bold' }}>
              Udział %
            </TableCell>
            <TableCell sx={{ fontWeight: 'bold' }}>W portfelach</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {positions.map((position) => (
            <AggregateRow
              key={position.asset_id}
              position={position}
              currencyCode={currencyCode}
              columnCount={columnCount}
            />
          ))}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell colSpan={4} sx={{ fontWeight: 'bold' }}>
              Suma
            </TableCell>
            <TableCell align="right" sx={{ fontWeight: 'bold' }}>
              {formatMoney(totalValue, currencyCode)}
            </TableCell>
            <TableCell align="right" sx={{ fontWeight: 'bold' }}>
              {formatMoney(totalProfit, currencyCode)}
            </TableCell>
            <TableCell colSpan={3} />
          </TableRow>
        </TableFooter>
      </Table>
    </TableContainer>
  );
};

export default AggregatePositionsTable;
