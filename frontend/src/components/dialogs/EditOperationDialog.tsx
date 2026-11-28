import React, { useState } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  TextField,
  Box,
  CircularProgress,
  Typography,
} from '@mui/material';
import { useUpdateOperation } from '../../hooks/useOperations';
import { getOperationTypeLabel } from '../../lib/operations';
import {
  buildChanges,
  isOperationFormValid,
  operationFields,
  toForm,
} from '../../lib/operationForm';
import type { OperationForm } from '../../lib/operationForm';
import type { Operation } from '../../types/api';

interface EditOperationDialogProps {
  operation: Operation;
  onClose: () => void;
}

// Mounted only while open, so the form starts from the current operation on every opening.
const EditOperationDialog: React.FC<EditOperationDialogProps> = ({ operation, onClose }) => {
  const [form, setForm] = useState<OperationForm>(() => toForm(operation));
  const updateOperationMutation = useUpdateOperation();

  const { isTrade, hasAmount, hasFx } = operationFields(operation.operation_type);
  const isPending = updateOperationMutation.isPending;
  const isValid = isOperationFormValid(operation.operation_type, form);

  const updateField =
    (field: keyof OperationForm) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setForm((prev) => ({ ...prev, [field]: e.target.value }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!isValid) {
      return;
    }

    const changes = buildChanges(operation, form);
    if (Object.keys(changes).length === 0) {
      onClose();
      return;
    }

    try {
      await updateOperationMutation.mutateAsync({ id: operation.id, data: changes });
      onClose();
    } catch {
      // Error is handled by the mutation
    }
  };

  const numberProps = { type: 'number', required: true, fullWidth: true, disabled: isPending };

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <form onSubmit={handleSubmit}>
        <DialogTitle>
          Edytuj operację
          <Typography variant="body2" color="text.secondary">
            {getOperationTypeLabel(operation.operation_type)}
            {operation.asset ? ` · ${operation.asset.ticker}` : ''}
          </Typography>
        </DialogTitle>
        <DialogContent>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
            {isTrade && (
              <>
                <TextField
                  {...numberProps}
                  label="Ilość"
                  value={form.quantity}
                  onChange={updateField('quantity')}
                  inputProps={{ step: 'any', min: '0' }}
                />
                <TextField
                  {...numberProps}
                  label="Cena"
                  value={form.price}
                  onChange={updateField('price')}
                  inputProps={{ step: 'any', min: '0' }}
                />
              </>
            )}

            {hasAmount && (
              <TextField
                {...numberProps}
                label="Kwota"
                value={form.amount}
                onChange={updateField('amount')}
                inputProps={{ step: '0.01', min: '0' }}
              />
            )}

            <TextField
              {...numberProps}
              label="Prowizja"
              value={form.fee}
              onChange={updateField('fee')}
              inputProps={{ step: '0.01', min: '0' }}
            />

            {hasFx && (
              <TextField
                {...numberProps}
                label="Kurs wymiany"
                value={form.fxRate}
                onChange={updateField('fxRate')}
                inputProps={{ step: 'any', min: '0' }}
                helperText="Kurs waluty waloru wobec waluty portfela"
              />
            )}

            <TextField
              label="Data operacji"
              type="date"
              value={form.operationDate}
              onChange={updateField('operationDate')}
              required
              fullWidth
              disabled={isPending}
              InputLabelProps={{ shrink: true }}
            />

            <TextField
              label="Notatki"
              value={form.notes}
              onChange={updateField('notes')}
              multiline
              rows={3}
              fullWidth
              disabled={isPending}
            />
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={isPending}>
            Anuluj
          </Button>
          <Button type="submit" variant="contained" disabled={isPending || !isValid}>
            {isPending ? <CircularProgress size={24} /> : 'Zapisz'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
};

export default EditOperationDialog;
