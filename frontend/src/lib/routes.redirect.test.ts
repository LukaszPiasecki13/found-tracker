import { describe, expect, it } from 'vitest';
import { redirectTargetFrom } from './routes';

describe('redirectTargetFrom', () => {
  it('returns the page the user was sent away from, with its query string', () => {
    expect(redirectTargetFrom({ from: { pathname: '/pockets/IKE/charts', search: '?x=1' } })).toBe(
      '/pockets/IKE/charts?x=1'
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
