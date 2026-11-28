import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import OperationsTable from './OperationsTable';
import { operationService } from '../services/operationService';
import { pocketService } from '../services/pocketService';
import { operation, pocket as pocketFixture } from '../test/factories';
import { renderWithProviders } from '../test/render';
import type { Operation } from '../types/api';

vi.mock('../services/operationService');
vi.mock('../services/pocketService');

const base = operation({ id: 1, portfolio_id: 10 });

const operations: Operation[] = [
  base,
  {
    ...base,
    id: 2,
    operation_type: 'fee',
    amount: 12.5,
    operation_date: '2024-03-05',
    notes: 'opłata roczna',
  },
  { ...base, id: 3, operation_type: 'dividend', amount: 30, operation_date: '2024-02-01' },
];

const pocket = pocketFixture({ id: 10, name: 'IKE' });

// Finds the table row by the text of one of its cells.
const rowOf = (text: string): HTMLElement => {
  const row = screen.getAllByRole('row').find((candidate) => within(candidate).queryByText(text));
  if (!row) throw new Error(`No table row contains "${text}"`);
  return row;
};

describe('OperationsTable', () => {
  beforeEach(() => {
    vi.mocked(pocketService.getPockets).mockResolvedValue([]);
  });

  it('shows the sign of each cash effect, a fee takes cash away', () => {
    renderWithProviders(<OperationsTable operations={operations} />);
    expect(within(rowOf('opłata roczna')).getByText(/^−12,50$/)).toBeInTheDocument();
    expect(within(rowOf('Dywidenda')).getByText(/^\+30,00$/)).toBeInTheDocument();
  });

  it('shows a dash, not 0, where a cash operation has no quantity or price', () => {
    renderWithProviders(<OperationsTable operations={[base]} />);
    const cells = within(screen.getAllByRole('row')[1]).getAllByRole('cell');
    // Date, type, ticker, quantity, price, fee, amount, notes, actions.
    expect(cells[2]).toHaveTextContent('—');
    expect(cells[3]).toHaveTextContent('—');
    expect(cells[4]).toHaveTextContent('—');
  });

  it('lists the newest operation first', () => {
    renderWithProviders(<OperationsTable operations={operations} />);
    const dates = screen
      .getAllByRole('row')
      .slice(1)
      .map((row) => within(row).getAllByRole('cell')[0].textContent);
    expect(dates).toEqual(['05.03.2024', '01.03.2024', '01.02.2024']);
  });

  it('shows the portfolio name in the all-operations view', async () => {
    vi.mocked(pocketService.getPockets).mockResolvedValue([pocket]);
    renderWithProviders(<OperationsTable operations={[base]} showPocket />);
    expect(await screen.findByText('IKE')).toBeInTheDocument();
  });

  it('shows the error instead of an empty list when loading failed', () => {
    renderWithProviders(<OperationsTable operations={[]} error={new Error('boom')} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Nie udało się wczytać operacji: boom');
    expect(screen.queryByText('Brak operacji')).not.toBeInTheDocument();
  });

  it('shows an empty state', () => {
    renderWithProviders(<OperationsTable operations={[]} />);
    expect(screen.getByText('Brak operacji')).toBeInTheDocument();
  });

  it('deletes only after the user confirms', async () => {
    vi.mocked(operationService.deleteOperation).mockResolvedValue(undefined);
    renderWithProviders(<OperationsTable operations={[base]} />);

    await userEvent.click(screen.getByRole('button', { name: 'Usuń operację' }));
    expect(operationService.deleteOperation).not.toHaveBeenCalled();

    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Usuń' })
    );
    expect(operationService.deleteOperation).toHaveBeenCalledWith(1);
  });

  it('does not delete when the user cancels', async () => {
    renderWithProviders(<OperationsTable operations={[base]} />);
    await userEvent.click(screen.getByRole('button', { name: 'Usuń operację' }));
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Anuluj' })
    );
    expect(operationService.deleteOperation).not.toHaveBeenCalled();
  });
});
