import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { usePocketNameParam } from '../hooks/usePocketNameParam';
import { pocketPath } from './routes';

const ShowName = () => <output>{usePocketNameParam()}</output>;

const renderAt = (url: string) =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/pockets/:slug" element={<ShowName />} />
        <Route path="/pockets/:slug/charts" element={<ShowName />} />
      </Routes>
    </MemoryRouter>
  );

describe('pocketPath', () => {
  it('encodes the name and appends the section', () => {
    expect(pocketPath('IKE')).toBe('/pockets/IKE');
    expect(pocketPath('Moje IKE', 'charts')).toBe('/pockets/Moje%20IKE/charts');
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
    renderAt(pocketPath('Zysk 50%', 'charts'));
    expect(screen.getByRole('status')).toHaveTextContent('Zysk 50%');
  });
});
