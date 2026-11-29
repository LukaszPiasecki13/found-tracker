import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import CashOperationDialog from './CashOperationDialog';
import { operationService } from '../../services/operationService';
import { operation } from '../../test/factories';
import { renderWithProviders } from '../../test/render';
import { enter } from '../../test/user';

vi.mock('../../services/operationService');

const open = () =>
  renderWithProviders(<CashOperationDialog open onClose={vi.fn()} pocketId={10} />);

describe('CashOperationDialog', () => {
  it.each(['0', '-5', '0.00'])('does not offer to submit the amount "%s"', async (amount) => {
    open();

    await enter(screen.getByLabelText(/^Kwota/), amount);

    expect(screen.getByRole('button', { name: 'Wpłać' })).toBeDisabled();
  });

  it('sends the positive amount as a number', async () => {
    vi.mocked(operationService.createOperation).mockResolvedValue(operation());
    open();

    await enter(screen.getByLabelText(/^Kwota/), '12.5');
    await userEvent.click(screen.getByRole('button', { name: 'Wpłać' }));

    expect(operationService.createOperation).toHaveBeenCalledWith(
      expect.objectContaining({ portfolio_id: 10, operation_type: 'deposit', amount: 12.5 })
    );
  });
});
