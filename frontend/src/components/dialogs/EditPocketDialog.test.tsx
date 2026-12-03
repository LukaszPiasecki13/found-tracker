import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import EditPocketDialog from './EditPocketDialog';
import { operationService } from '../../services/operationService';
import { pocketService } from '../../services/pocketService';
import { currency, operation, pocket } from '../../test/factories';
import { renderWithProviders } from '../../test/render';
import { enter } from '../../test/user';

vi.mock('../../services/pocketService');
vi.mock('../../services/operationService');

const open = (start_date: string | null = null, onClose = vi.fn()) =>
  renderWithProviders(<EditPocketDialog pocket={pocket({ start_date })} onClose={onClose} />);

const startDateField = () => screen.getByLabelText('Data startu');

describe('EditPocketDialog start date', () => {
  beforeEach(() => {
    vi.mocked(pocketService.getCurrencies).mockResolvedValue([currency()]);
    vi.mocked(pocketService.updatePocket).mockResolvedValue(pocket());
    vi.mocked(operationService.getOperations).mockResolvedValue([]);
  });

  it('shows the stored date and lets an empty portfolio change it', async () => {
    open('2024-01-04');

    expect(startDateField()).toHaveValue('2024-01-04');
    expect(startDateField()).toBeEnabled();
    fireEvent.change(startDateField(), { target: { value: '2024-02-01' } });
    await userEvent.click(screen.getByRole('button', { name: 'Zapisz' }));

    await waitFor(() =>
      expect(pocketService.updatePocket).toHaveBeenCalledWith(1, { start_date: '2024-02-01' })
    );
  });

  it('cannot save once a date that is set is cleared', () => {
    open('2024-01-04');

    fireEvent.change(startDateField(), { target: { value: '' } });

    expect(screen.getByRole('button', { name: 'Zapisz' })).toBeDisabled();
    expect(screen.getByText('Daty startu nie można usunąć')).toBeInTheDocument();
    expect(pocketService.updatePocket).not.toHaveBeenCalled();
  });

  it('saves other changes when the portfolio has no start date', async () => {
    open(null);

    await enter(screen.getByLabelText(/^Nazwa portfela/), 'Inna');
    await userEvent.click(screen.getByRole('button', { name: 'Zapisz' }));

    await waitFor(() =>
      expect(pocketService.updatePocket).toHaveBeenCalledWith(1, { name: 'Inna' })
    );
  });

  it('locks the field once the portfolio has operations', async () => {
    vi.mocked(operationService.getOperations).mockResolvedValue([operation()]);
    open('2024-01-04');

    await waitFor(() => expect(startDateField()).toBeDisabled());
    expect(screen.getByText('Datę startu można ustawić tylko w pustym portfelu')).toBeVisible();
  });

  it('closes without a request when nothing changed', async () => {
    const onClose = vi.fn();
    open('2024-01-04', onClose);

    await userEvent.click(screen.getByRole('button', { name: 'Zapisz' }));

    expect(onClose).toHaveBeenCalled();
    expect(pocketService.updatePocket).not.toHaveBeenCalled();
  });
});
