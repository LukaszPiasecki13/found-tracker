import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PortfolioOverview } from './PortfolioOverview';

const props = { totalValue: 1000, totalProfit: 100, investedCapital: 900, portfolioCount: 2 };
const text = () => document.body.textContent?.replace(/\s/g, ' ') ?? '';

describe('PortfolioOverview', () => {
  it('shows the amounts in whole złoty and the return with its sign', () => {
    render(<PortfolioOverview {...props} returnPct={11.11} />);
    expect(text()).toContain('1000 zł');
    expect(text()).toContain('+100 zł');
    expect(text()).toContain('+11,11%');
    expect(screen.getByText('(przybliżenie TWR)')).toBeInTheDocument();
  });

  it('formats the amounts in the given currency', () => {
    render(<PortfolioOverview {...props} currencyCode="USD" />);
    expect(text()).toContain('1000 USD');
    expect(text()).toContain('100 USD');
    expect(text()).not.toContain('zł');
  });

  it('shows a dash instead of a made-up 0% when there is no return', () => {
    render(<PortfolioOverview {...props} returnPct={null} />);
    expect(text()).not.toContain('0,00%');
    expect(text()).toContain('(—)');
  });

  it('colors and signs a loss', () => {
    render(<PortfolioOverview {...props} totalProfit={-250} returnPct={-5} />);
    expect(text()).toContain('-250 zł');
    expect(text()).toContain('-5,00%');
  });

  it('hides the numbers while loading', () => {
    render(<PortfolioOverview {...props} isLoading />);
    expect(text()).not.toContain('1000 zł');
  });
});
