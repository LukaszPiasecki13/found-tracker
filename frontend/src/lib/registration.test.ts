import { describe, expect, it } from 'vitest';
import { validateRegistration } from './registration';

const valid = { email: 'jan@example.com', password: 'secret123', confirmPassword: 'secret123' };

describe('validateRegistration', () => {
  it('accepts a complete form', () => {
    expect(validateRegistration(valid)).toEqual({});
  });

  it('accepts surrounding spaces in the e-mail', () => {
    expect(validateRegistration({ ...valid, email: ' jan@example.com ' })).toEqual({});
  });

  it.each([
    [{ email: '' }, 'email', 'Email jest wymagany'],
    [{ email: 'jan@' }, 'email', 'Nieprawidłowy format email'],
    [{ password: '', confirmPassword: '' }, 'password', 'Hasło jest wymagane'],
    [
      { password: 'short', confirmPassword: 'short' },
      'password',
      'Hasło musi mieć co najmniej 8 znaków',
    ],
    [{ confirmPassword: 'other1234' }, 'confirmPassword', 'Hasła nie są identyczne'],
  ])('reports %j', (override, field, message) => {
    expect(validateRegistration({ ...valid, ...override })).toMatchObject({ [field]: message });
  });
});
