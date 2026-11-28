import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import SellAssetDialog from './SellAssetDialog';
import { operationService } from '../../services/operationService';
import { pocketService } from '../../services/pocketService';
import { fxRateService } from '../../services/fxRateService';
import { renderWithProviders } from '../../test/render';
import type { Pocket, Position } from '../../types/api';

vi.mock('../../services/operationService');
vi.mock('../../services/pocketService');
vi.mock('../../services/fxRateService');

const pln = { id: 1, code: 'PLN', exchange_rate: 4, base_currency_id: null };
const usd = { id: 2, code: 'USD', exchange_rate: 1, base_currency_id: null };

const pocket = { id: 10, name: 'IKE', base_currency: pln } as Pocket;

const position = {
  id: 5,
  asset_id: 3,
  quantity: 10,
  average_buy_price: 90,
  asset: { id: 3, ticker: 'AAPL', name: 'Apple', currency: usd, current_price: 100 },
} as Position;

const open = async () => {
  vi.mocked(pocketService.getPocket).mockResolvedValue(pocket);
  vi.mocked(fxRateService.getRate).mockResolvedValue({
    from_currency: 'USD',
    to_currency: 'PLN',
    rate: 4,
    via: 'direct',
  });
  renderWithProviders(<SellAssetDialog open onClose={vi.fn()} pocketId={10} positions={[position]} />);

  // MUI is a combobox, and appends "*" to the label of a required field.
  await userEvent.click(screen.getByRole('combobox', { name: /Wybierz pozycję/ }));
  await userEvent.click(await screen.findByRole('option', { name: /AAPL/ }));
  await userEvent.type(screen.getByLabelText(/^Ilość/), '10');
  await userEvent.type(screen.getByLabelText(/Cena za jednostkę/), '100');
  await userEvent.clear(screen.getByLabelText(/Prowizja/));
  await userEvent.type(screen.getByLabelText(/Prowizja/), '5');
};

describe('SellAssetDialog', () => {
  it('previews the proceeds like the ledger: the fee is in the asset currency', async () => {
    await open();
    // (10 * 100 - 5) * 4 = 3980 PLN; the old preview took the fee off after converting (3995).
    expect(await screen.findByTestId('trade-total')).toHaveTextContent(/3\s?980,00\s?PLN/);
  });

  it('books the amount in the asset currency, like quantity, price and fee', async () => {
    vi.mocked(operationService.createOperation).mockResolvedValue({} as never);
    await open();
    await screen.findByTestId('trade-total');

    await userEvent.click(screen.getByRole('button', { name: 'Sprzedaj' }));

    expect(operationService.createOperation).toHaveBeenCalledWith(
      expect.objectContaining({
        portfolio_id: 10,
        asset_id: 3,
        operation_type: 'sell',
        quantity: 10,
        price: 100,
        fee: 5,
        fx_rate: 4,
        amount: 995,
      })
    );
  });

  it('blocks selling more than held, without a blocking alert()', async () => {
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => undefined);
    await open();
    await userEvent.clear(screen.getByLabelText(/^Ilość/));
    await userEvent.type(screen.getByLabelText(/^Ilość/), '11');

    expect(screen.getByText('Nie możesz sprzedać więcej niż posiadasz')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sprzedaj' })).toBeDisabled();
    expect(alert).not.toHaveBeenCalled();
  });

  it('cannot be submitted before every field is valid', async () => {
    vi.mocked(pocketService.getPocket).mockResolvedValue(pocket);
    renderWithProviders(<SellAssetDialog open onClose={vi.fn()} pocketId={10} positions={[position]} />);
    expect(screen.getByRole('button', { name: 'Sprzedaj' })).toBeDisabled();
  });
});
