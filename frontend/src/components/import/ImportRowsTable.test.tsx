import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ImportRowsTable } from './ImportRowsTable';
import type { ImportRow } from '../../types/api';

const row = (rowNumber: number, externalRef: string): ImportRow => ({
  id: null,
  row_number: rowNumber,
  row_status: 'ok',
  message: null,
  payload: { operation_type: 'deposit', external_ref: externalRef },
  asset_id: null,
  operation_id: null,
});

describe('ImportRowsTable', () => {
  it('shows "Saldo otwarcia" instead of a negative row number', () => {
    render(<ImportRowsTable rows={[row(-2, 'opening:2024-01-04:cash'), row(7, 'src:7')]} />);

    expect(screen.getByText('Saldo otwarcia')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
    expect(screen.queryByText('-2')).not.toBeInTheDocument();
  });
});
