import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { position } from '../test/factories';
import PositionsTable from './PositionsTable';

describe('PositionsTable', () => {
  it('shows the details of a position under its row when the row is expanded', async () => {
    render(<PositionsTable positions={[position()]} isLoading={false} currencyCode="PLN" />);
    expect(screen.queryByText('Średnia cena zakupu')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Szczegóły pozycji' }));

    expect(screen.getByText('Średnia cena zakupu')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Szczegóły pozycji' }));

    expect(screen.queryByText('Średnia cena zakupu')).not.toBeInTheDocument();
  });
});
