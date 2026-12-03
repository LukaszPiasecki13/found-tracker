import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AddPocketDialog from './AddPocketDialog';
import { pocketService } from '../../services/pocketService';
import { currency, pocket } from '../../test/factories';
import { renderWithProviders } from '../../test/render';
import { enter } from '../../test/user';

vi.mock('../../services/pocketService');

const fillRequired = async () => {
  await enter(screen.getByLabelText(/^Nazwa portfela/), 'Nowy');
  await userEvent.click(screen.getByRole('combobox', { name: /Waluta bazowa/ }));
  await userEvent.click(await screen.findByRole('option', { name: 'PLN' }));
};

describe('AddPocketDialog', () => {
  beforeEach(() => {
    vi.mocked(pocketService.getCurrencies).mockResolvedValue([currency()]);
    vi.mocked(pocketService.createPocket).mockResolvedValue(pocket());
  });

  it('sends the start date when one is given', async () => {
    renderWithProviders(<AddPocketDialog open onClose={vi.fn()} />);

    await fillRequired();
    fireEvent.change(screen.getByLabelText('Data startu'), { target: { value: '2024-01-04' } });
    await userEvent.click(screen.getByRole('button', { name: 'Dodaj' }));

    await waitFor(() =>
      expect(pocketService.createPocket).toHaveBeenCalledWith({
        name: 'Nowy',
        base_currency_id: 1,
        start_date: '2024-01-04',
      })
    );
  });

  it('leaves the field out of the request when it stays empty', async () => {
    renderWithProviders(<AddPocketDialog open onClose={vi.fn()} />);

    await fillRequired();
    await userEvent.click(screen.getByRole('button', { name: 'Dodaj' }));

    await waitFor(() =>
      expect(pocketService.createPocket).toHaveBeenCalledWith({ name: 'Nowy', base_currency_id: 1 })
    );
  });
});
