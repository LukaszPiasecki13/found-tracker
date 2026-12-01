import type React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  AssetClassesCard,
  CostBalanceCard,
  CurrencySplitCard,
  DrawdownCard,
  FreeCashCard,
  ProfitCard,
  ReturnCard,
  ValueVsDepositsCard,
  XirrCard,
} from './PortfolioChartCards';

vi.mock('./LineChartCard', () => ({
  default: (props: { title: string; subtitle?: string; currency?: string; height?: number }) => (
    <div data-testid="line" data-currency={props.currency ?? ''} data-height={props.height ?? ''}>
      {props.title}|{props.subtitle}
    </div>
  ),
}));
vi.mock('./AreaChartCard', () => ({
  default: (props: { title: string; subtitle?: string; error?: string | null }) => (
    <div data-testid="area">
      {props.title}|{props.subtitle}|{props.error}
    </div>
  ),
}));
vi.mock('./PieChartCard', () => ({
  default: (props: { title: string; subtitle?: string }) => (
    <div data-testid="pie">
      {props.title}|{props.subtitle}
    </div>
  ),
}));

const common = { data: [], loading: false, error: null };

describe('PortfolioChartCards', () => {
  it('uses the account titles for the account scope', () => {
    render(
      <>
        <ValueVsDepositsCard scope="account" {...common} />
        <ProfitCard scope="account" {...common} />
        <CostBalanceCard {...common} />
        <FreeCashCard scope="account" {...common} />
        <ReturnCard {...common} />
        <XirrCard {...common} />
        <DrawdownCard {...common} />
      </>
    );
    const text = screen.getAllByTestId('line').map((el) => el.textContent);
    expect(text).toEqual([
      'Wartość konta i wpłaty netto|Łączna wartość wszystkich portfeli i suma wpłat minus wypłaty',
      'Zysk / Strata|Profit/loss całego konta w czasie',
      expect.stringContaining('Saldo kosztów transakcji|'),
      'Wolna gotówka|Dostępne środki pieniężne wszystkich portfeli',
      expect.stringContaining('Zwrot (%)|'),
      expect.stringContaining('XIRR (%)|'),
      expect.stringContaining('Drawdown (%)|'),
    ]);
  });

  it('uses the portfolio titles and passes the currency for the pocket scope', () => {
    render(
      <>
        <ValueVsDepositsCard scope="pocket" currency="USD" {...common} />
        <ProfitCard scope="pocket" currency="USD" {...common} />
        <FreeCashCard scope="pocket" currency="USD" {...common} />
      </>
    );
    const lines = screen.getAllByTestId('line');
    expect(lines.map((el) => el.textContent)).toEqual([
      'Wartość portfela vs Wpłaty netto|Porównanie wartości portfela z sumą wpłat',
      'Zysk / Strata|Profit/loss w czasie',
      'Wolna gotówka|Dostępne środki pieniężne',
    ]);
    expect(lines.every((el) => el.getAttribute('data-currency') === 'USD')).toBe(true);
  });

  it('draws the value card full width and tall, or half width at the height of its neighbours', () => {
    // The grid size shows only as the generated style class: the same size, the same class.
    const gridClass = (ui: React.ReactElement) => {
      const { container, unmount } = render(ui);
      const className = container.firstElementChild?.className;
      const height = screen.getByTestId('line').getAttribute('data-height');
      unmount();
      return { className, height };
    };
    const full = gridClass(<ValueVsDepositsCard scope="pocket" {...common} />);
    const compact = gridClass(<ValueVsDepositsCard scope="pocket" compact {...common} />);
    const half = gridClass(<ProfitCard scope="pocket" {...common} />);

    expect(full.height).toBe('350');
    expect(compact.height).toBe('300');
    expect(compact.className).toBe(half.className);
    expect(full.className).not.toBe(half.className);
  });

  it('still renders a card without data', () => {
    render(<ProfitCard scope="account" data={[]} loading={false} error={null} />);
    expect(screen.getByTestId('line')).toBeInTheDocument();
  });

  it('renders the stack and the currency split per scope', () => {
    render(
      <>
        <AssetClassesCard
          scope="account"
          data={{ data: [], keys: [] }}
          loading={false}
          error={null}
        />
        <AssetClassesCard
          scope="pocket"
          data={{ data: [], keys: [] }}
          loading={false}
          error={null}
        />
        <CurrencySplitCard data={[]} loading={false} error={null} />
        <CurrencySplitCard data={[]} loading={false} error={null} currency="PLN" />
      </>
    );
    const areas = screen.getAllByTestId('area').map((el) => el.textContent);
    expect(areas[0]).toBe(
      'Klasy aktywów — stos|Wartość klas aktywów wszystkich portfeli w czasie|Brak danych o klasach aktywów'
    );
    expect(areas[1]).toContain('Wartość klas aktywów w czasie (w walucie portfela)');
    const pies = screen.getAllByTestId('pie').map((el) => el.textContent);
    expect(pies).toEqual([
      'Podział na waluty|Bieżąca wartość wg waluty waloru, w walucie konta',
      'Podział na waluty|Bieżąca wartość wg waluty waloru, w PLN',
    ]);
  });
});
