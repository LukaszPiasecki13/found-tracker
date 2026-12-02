import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import AggregatePositionsTable from './AggregatePositionsTable';
import { accountPosition, asset } from '../test/factories';

const text = () => document.body.textContent?.replace(/\s/g, ' ') ?? '';

describe('AggregatePositionsTable', () => {
  it('shows one row per asset held in two portfolios, summed', () => {
    render(<AggregatePositionsTable positions={[accountPosition()]} currencyCode="PLN" />);

    expect(screen.getAllByText('AAPL')).toHaveLength(1);
    expect(text()).toContain('15');
    expect(text()).toContain('6000,00 zł');
    expect(text()).toContain('2 portfele');
    // The split is not shown until the row is opened.
    expect(screen.queryByText('XTB')).not.toBeInTheDocument();
  });

  it('opens the split into portfolios whose values add up to the row', async () => {
    const position = accountPosition();
    render(<AggregatePositionsTable positions={[position]} currencyCode="PLN" />);

    await userEvent.click(screen.getByRole('button', { name: 'AAPL: podział na portfele' }));

    const split = screen.getByRole('table', { name: 'AAPL: portfele' });
    expect(within(split).getByText('IKE')).toBeInTheDocument();
    expect(within(split).getByText('XTB')).toBeInTheDocument();
    expect(within(split).getByText('4000,00 zł')).toBeInTheDocument();
    expect(within(split).getByText('2000,00 zł')).toBeInTheDocument();
    const sum = position.holdings.reduce((total, holding) => total + holding.market_value, 0);
    expect(sum).toBe(position.market_value);

    await userEvent.click(screen.getByRole('button', { name: 'AAPL: podział na portfele' }));
    expect(screen.queryByText('XTB')).not.toBeInTheDocument();
  });

  it('writes the amounts in the account currency', () => {
    render(<AggregatePositionsTable positions={[accountPosition()]} currencyCode="USD" />);

    expect(text()).toContain('Wartość (USD)');
    expect(text()).toContain('6000,00 USD');
  });

  it('totals the rows', () => {
    render(
      <AggregatePositionsTable
        positions={[
          accountPosition(),
          accountPosition({
            asset_id: 4,
            asset: asset({ id: 4, ticker: 'VWCE' }),
            market_value: 1000,
            unrealized_pnl: -50,
            holdings: [],
          }),
        ]}
        currencyCode="PLN"
      />
    );

    const footer = screen.getByRole('row', { name: /Suma/ }).textContent?.replace(/\s/g, ' ');
    expect(footer).toContain('7000,00 zł');
    expect(footer).toContain('1150,00 zł');
  });

  it.each([
    [1, '1 portfel'],
    [2, '2 portfele'],
    [5, '5 portfeli'],
    [12, '12 portfeli'],
    [22, '22 portfele'],
  ])('writes %i holdings as "%s"', (count, label) => {
    const holdings = Array.from({ length: count }, (_, index) => ({
      portfolio_id: index + 1,
      portfolio_name: `P${index + 1}`,
      quantity: 1,
      market_value: 1,
      cost_basis: 1,
      unrealized_pnl: 0,
    }));
    render(
      <AggregatePositionsTable positions={[accountPosition({ holdings })]} currencyCode="PLN" />
    );

    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('says so when no portfolio holds anything', () => {
    render(<AggregatePositionsTable positions={[]} currencyCode="PLN" />);

    expect(screen.getByText('Brak pozycji w żadnym portfelu')).toBeInTheDocument();
  });

  it('shows no rows while loading', () => {
    render(<AggregatePositionsTable positions={[]} currencyCode="PLN" isLoading />);

    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    expect(screen.queryByText('Brak pozycji w żadnym portfelu')).not.toBeInTheDocument();
  });
});
