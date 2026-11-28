import React, { useState, useEffect } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  TextField,
  Box,
  CircularProgress,
  MenuItem,
  Typography,
  Chip,
  Alert,
} from '@mui/material';
import dayjs from 'dayjs';
import { useCreateOperation } from '../../hooks/useOperations';
import { useFxRate } from '../../hooks/useFxRate';
import { usePocket } from '../../hooks/usePockets';
import { parseDecimalInput, tradePreview } from '../../lib/trade';
import { formatMoney, formatQuantity } from '../../utils/formatMoney';
import type { Position } from '../../types/api';
import TradeSummary from './TradeSummary';

interface SellAssetDialogProps {
  open: boolean;
  onClose: () => void;
  pocketId: number;
  positions: Position[];
}

const today = () => dayjs().format('YYYY-MM-DD');

const SellAssetDialog: React.FC<SellAssetDialogProps> = ({
  open,
  onClose,
  pocketId,
  positions,
}) => {
  const [selectedPositionId, setSelectedPositionId] = useState<number | ''>('');
  const [quantity, setQuantity] = useState('');
  const [price, setPrice] = useState('');
  const [fee, setFee] = useState('0');
  const [fxRate, setFxRate] = useState('1');
  const [operationDate, setOperationDate] = useState(today);
  const [notes, setNotes] = useState('');

  const { data: pocket } = usePocket(pocketId);
  const createOperationMutation = useCreateOperation();
  const isPending = createOperationMutation.isPending;

  const selectedPosition = positions.find((p) => p.id === selectedPositionId);

  // Prefill the rate with the real cross rate (asset currency -> portfolio currency); when it
  // is unknown the field stays editable and the user types the rate themselves.
  const assetCurrencyCode = selectedPosition?.asset.currency.code;
  const pocketCurrencyCode = pocket?.base_currency.code;
  const needsRate =
    !!assetCurrencyCode && !!pocketCurrencyCode && assetCurrencyCode !== pocketCurrencyCode;
  const {
    data: fxQuote,
    isError: isFxRateUnavailable,
    isLoading: isFxRateLoading,
  } = useFxRate(
    needsRate ? assetCurrencyCode : undefined,
    needsRate ? pocketCurrencyCode : undefined
  );

  useEffect(() => {
    if (!needsRate) {
      setFxRate('1');
    } else if (fxQuote) {
      setFxRate(fxQuote.rate.toString());
    } else {
      // No quote (loading or unknown): never keep the previous asset's rate or a silent 1;
      // the empty required field forces a deliberate manual entry.
      setFxRate('');
    }
  }, [needsRate, fxQuote]);

  const quantityValue = parseDecimalInput(quantity);
  const exceedsHolding =
    selectedPosition !== undefined &&
    quantityValue !== null &&
    quantityValue > selectedPosition.quantity;
  const preview = tradePreview('sell', { quantity, price, fee, fxRate });
  const canSubmit =
    !!selectedPosition && preview !== null && !exceedsHolding && !isPending && !isFxRateLoading;

  const handleClose = () => {
    setSelectedPositionId('');
    setQuantity('');
    setPrice('');
    setFee('0');
    setFxRate('1');
    setNotes('');
    setOperationDate(today());
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || !selectedPosition || !preview) return;

    const quantityNum = parseDecimalInput(quantity) ?? 0;
    const priceNum = parseDecimalInput(price) ?? 0;
    const feeNum = parseDecimalInput(fee) ?? 0;
    try {
      await createOperationMutation.mutateAsync({
        portfolio_id: pocketId,
        asset_id: selectedPosition.asset.id,
        operation_type: 'sell',
        quantity: quantityNum,
        price: priceNum,
        // In the asset's currency, like quantity, price and fee.
        amount: preview.netAssetCurrency,
        fee: feeNum,
        fx_rate: parseDecimalInput(fxRate) ?? 1,
        operation_date: operationDate,
        notes,
      });
      handleClose();
    } catch {
      // The mutation already showed the error.
    }
  };

  return (
    <Dialog open={open} onClose={handleClose} maxWidth="md" fullWidth>
      <form onSubmit={handleSubmit} noValidate>
        <DialogTitle>Sprzedaj aktywo</DialogTitle>
        <DialogContent>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
            <TextField
              select
              label="Wybierz pozycję"
              value={selectedPositionId}
              onChange={(e) => setSelectedPositionId(Number(e.target.value))}
              required
              fullWidth
              disabled={isPending}
            >
              {positions.map((position) => (
                <MenuItem key={position.id} value={position.id}>
                  {position.asset.ticker} - {position.asset.name} (dostępne:{' '}
                  {formatQuantity(position.quantity)})
                </MenuItem>
              ))}
            </TextField>

            {selectedPosition && (
              <Box sx={{ p: 2, bgcolor: 'info.light', borderRadius: 1 }}>
                <Typography variant="body2">
                  Posiadana ilość: <strong>{formatQuantity(selectedPosition.quantity)}</strong>
                </Typography>
                <Typography variant="body2">
                  Średnia cena zakupu:{' '}
                  <strong>
                    {formatMoney(
                      selectedPosition.average_buy_price,
                      selectedPosition.asset.currency.code,
                      'code'
                    )}
                  </strong>
                </Typography>
                <Typography variant="body2">
                  Aktualna cena:{' '}
                  <strong>
                    {formatMoney(
                      selectedPosition.asset.current_price,
                      selectedPosition.asset.currency.code,
                      'code'
                    )}
                  </strong>
                </Typography>
              </Box>
            )}

            <Box display="flex" gap={2}>
              <TextField
                label="Ilość"
                type="number"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                required
                fullWidth
                disabled={isPending || !selectedPosition}
                error={exceedsHolding}
                slotProps={{
                  htmlInput: { step: 'any', min: '0', max: selectedPosition?.quantity },
                }}
                helperText={
                  exceedsHolding
                    ? 'Nie możesz sprzedać więcej niż posiadasz'
                    : selectedPosition
                      ? `Maksymalnie: ${formatQuantity(selectedPosition.quantity)}`
                      : ''
                }
              />

              <TextField
                label={`Cena za jednostkę${assetCurrencyCode ? ` (${assetCurrencyCode})` : ''}`}
                type="number"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                required
                fullWidth
                disabled={isPending || !selectedPosition}
                slotProps={{ htmlInput: { step: 'any', min: '0' } }}
              />
            </Box>

            <TextField
              label={`Prowizja${assetCurrencyCode ? ` (${assetCurrencyCode})` : ''}`}
              type="number"
              value={fee}
              onChange={(e) => setFee(e.target.value)}
              fullWidth
              disabled={isPending || !selectedPosition}
              slotProps={{ htmlInput: { step: '0.01', min: '0' } }}
              helperText="W walucie waloru, tak jak cena"
            />

            {selectedPosition && pocket && (
              <Box sx={{ p: 2, bgcolor: 'background.default', borderRadius: 1 }}>
                <Typography variant="subtitle2" gutterBottom>
                  Informacje o walutach
                </Typography>
                <Box display="flex" gap={2} alignItems="center" mb={1}>
                  <Chip label={`Aktywo: ${assetCurrencyCode}`} size="small" color="primary" />
                  <Chip label={`Portfel: ${pocketCurrencyCode}`} size="small" color="secondary" />
                </Box>

                {needsRate ? (
                  <>
                    <Alert severity="info" sx={{ mb: 2 }}>
                      Wymagana konwersja walut: {assetCurrencyCode} → {pocketCurrencyCode}
                    </Alert>
                    <TextField
                      label={`Kurs wymiany (1 ${assetCurrencyCode} = ? ${pocketCurrencyCode})`}
                      type="number"
                      value={fxRate}
                      onChange={(e) => setFxRate(e.target.value)}
                      required
                      fullWidth
                      disabled={isPending}
                      slotProps={{ htmlInput: { step: 'any', min: '0' } }}
                      helperText={
                        isFxRateUnavailable
                          ? 'Brak kursu w systemie — wpisz go ręcznie'
                          : 'Podaj aktualny kurs wymiany waluty aktywa do waluty portfela'
                      }
                    />
                  </>
                ) : (
                  <Typography variant="body2" color="text.secondary">
                    Obie waluty są takie same - konwersja nie jest wymagana
                  </Typography>
                )}
              </Box>
            )}

            <TextField
              label="Data operacji"
              type="date"
              value={operationDate}
              onChange={(e) => setOperationDate(e.target.value)}
              required
              fullWidth
              disabled={isPending}
              slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: today() } }}
            />

            <TextField
              label="Notatki"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              multiline
              rows={2}
              fullWidth
              disabled={isPending}
            />

            {preview && pocket && selectedPosition && assetCurrencyCode && pocketCurrencyCode && (
              <TradeSummary
                side="sell"
                totals={preview}
                fee={parseDecimalInput(fee) ?? 0}
                fxRate={parseDecimalInput(fxRate) ?? 1}
                assetCurrency={assetCurrencyCode}
                pocketCurrency={pocketCurrencyCode}
              />
            )}
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={handleClose} disabled={isPending}>
            Anuluj
          </Button>
          <Button type="submit" variant="contained" color="warning" disabled={!canSubmit}>
            {isPending ? <CircularProgress size={24} aria-label="Zapisywanie" /> : 'Sprzedaj'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
};

export default SellAssetDialog;
