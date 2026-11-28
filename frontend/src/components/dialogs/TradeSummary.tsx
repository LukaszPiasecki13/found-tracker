import { Box, Typography } from '@mui/material';
import type { TradeSide, TradeTotals } from '../../lib/trade';
import { formatMoney, formatNumber } from '../../utils/formatMoney';

interface TradeSummaryProps {
  side: TradeSide;
  totals: TradeTotals;
  fee: number;
  fxRate: number;
  assetCurrency: string;
  pocketCurrency: string;
}

const Row = ({ label, value }: { label: string; value: string }) => (
  <Box display="flex" justifyContent="space-between" mb={1}>
    <Typography variant="body2">{label}</Typography>
    <Typography variant="body2" fontWeight="bold">
      {value}
    </Typography>
  </Box>
);

/**
 * Preview of what a buy or sell does to the portfolio's cash, computed like the backend
 * ledger: the fee is in the asset's currency and is converted with the trade value.
 */
export default function TradeSummary({
  side,
  totals,
  fee,
  fxRate,
  assetCurrency,
  pocketCurrency,
}: TradeSummaryProps) {
  const isBuy = side === 'buy';
  const needsConversion = assetCurrency !== pocketCurrency;
  const palette = isBuy ? 'success' : 'warning';
  const asset = (value: number) => formatMoney(value, assetCurrency, 'code');

  return (
    <Box
      data-testid="trade-summary"
      sx={{
        p: 2,
        bgcolor: `${palette}.light`,
        borderRadius: 1,
        border: 1,
        borderColor: `${palette}.main`,
      }}
    >
      <Typography variant="subtitle2" gutterBottom color={`${palette}.dark`}>
        Podsumowanie transakcji
      </Typography>

      <Row
        label={isBuy ? 'Wartość aktywów:' : 'Wartość sprzedaży:'}
        value={asset(totals.grossAssetCurrency)}
      />
      <Row label={isBuy ? '+ Prowizja:' : '− Prowizja:'} value={asset(fee)} />
      {needsConversion && (
        <>
          <Row label={`Razem w ${assetCurrency}:`} value={asset(totals.netAssetCurrency)} />
          <Row label="Kurs wymiany:" value={formatNumber(fxRate, 4)} />
        </>
      )}

      <Box sx={{ borderTop: 1, borderColor: `${palette}.dark`, pt: 1, mt: 1 }}>
        <Box display="flex" justifyContent="space-between">
          <Typography variant="body1" fontWeight="bold">
            {isBuy ? 'Łączny koszt:' : 'Kwota do otrzymania:'}
          </Typography>
          <Typography
            variant="h6"
            fontWeight="bold"
            color={`${palette}.dark`}
            data-testid="trade-total"
          >
            {formatMoney(totals.totalPortfolioCurrency, pocketCurrency, 'code')}
          </Typography>
        </Box>
      </Box>
    </Box>
  );
}
