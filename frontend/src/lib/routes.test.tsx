import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { usePocketNameParam } from '../hooks/usePocketNameParam';
import { aggregatePath, pocketPath, redirectTargetFrom } from './routes';

const ShowName = () => <output>{usePocketNameParam()}</output>;

const renderAt = (url: string) =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/pockets/:slug" element={<ShowName />} />
        <Route path="/pockets/:slug/history" element={<ShowName />} />
      </Routes>
    </MemoryRouter>
  );

describe('pocketPath', () => {
  it('encodes the name and appends the section', () => {
    expect(pocketPath('IKE')).toBe('/pockets/IKE');
    expect(pocketPath('Moje IKE', 'history')).toBe('/pockets/Moje%20IKE/history');
    expect(pocketPath('50% / akcje', 'history')).toBe('/pockets/50%25%20%2F%20akcje/history');
  });
});

describe('portfolio name round trip through the router', () => {
  // Names that broke the old double `decodeURIComponent`: "%" threw URIError (white
  // screen), "%20" typed literally turned into a space and the portfolio was "not found".
  it.each(['IKE', 'Moje IKE', 'Zysk 50%', 'literal %20', 'a/b', 'Q&A #1?', 'Zażółć'])(
    'reads back %j unchanged',
    (name) => {
      renderAt(pocketPath(name));
      expect(screen.getByRole('status')).toHaveTextContent(name, { normalizeWhitespace: false });
    }
  );

  it('reads the name on a sub-page too', () => {
    renderAt(pocketPath('Zysk 50%', 'history'));
    expect(screen.getByRole('status')).toHaveTextContent('Zysk 50%');
  });
});

describe('redirectTargetFrom', () => {
  it('returns the page the user was sent away from, with its query string', () => {
    expect(redirectTargetFrom({ from: { pathname: '/pockets/IKE/history', search: '?x=1' } })).toBe(
      '/pockets/IKE/history?x=1'
    );
  });

  it.each([
    ['no state', null],
    ['empty state', {}],
    ['a non-string path', { from: { pathname: 42 } }],
    ['an external-looking path', { from: { pathname: '//evil.example/x' } }],
    ['a path without a leading slash', { from: { pathname: 'evil.example' } }],
    ['the login page itself', { from: { pathname: '/login' } }],
    ['the register page', { from: { pathname: '/register' } }],
  ])('falls back to / for %s', (_label, state) => {
    expect(redirectTargetFrom(state)).toBe('/');
  });
});

describe('aggregatePath', () => {
  it('builds the all-portfolios paths', () => {
    expect(aggregatePath()).toBe('/portfolio');
    expect(aggregatePath('history')).toBe('/portfolio/history');
  });

  it('leaves a portfolio named "portfolio" under /pockets', () => {
    expect(pocketPath('portfolio')).toBe('/pockets/portfolio');
  });
});
