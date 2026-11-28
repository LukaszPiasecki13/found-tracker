import { AxiosError, AxiosHeaders } from 'axios';
import type { AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { describe, expect, it } from 'vitest';
import {
  ERROR_MESSAGES,
  GENERIC_ERROR_MESSAGE,
  NETWORK_ERROR_MESSAGE,
  SERVER_ERROR_MESSAGE,
  getErrorMessage,
  isClientError,
} from './errors';

const config = { headers: new AxiosHeaders() } as InternalAxiosRequestConfig;

const httpError = (status: number, data: unknown): AxiosError => {
  const response = { status, statusText: '', headers: {}, config, data } as AxiosResponse;
  return new AxiosError('Request failed', 'ERR_BAD_RESPONSE', config, {}, response);
};

describe('getErrorMessage', () => {
  it.each(Object.entries(ERROR_MESSAGES))('maps code %s to its Polish message', (code, message) => {
    expect(message.trim()).not.toBe('');
    expect(getErrorMessage(httpError(400, { code, detail: 'English detail' }))).toBe(message);
  });

  it('knows the code the rate limiter actually sends', () => {
    // The backend answers 429 with RATE_LIMIT_EXCEEDED (core/rate_limit.py).
    expect(getErrorMessage(httpError(429, { code: 'RATE_LIMIT_EXCEEDED', detail: 'Too many requests' }))).toBe(
      'Zbyt wiele prób, spróbuj ponownie za chwilę'
    );
  });

  it('falls back to the status message for an unknown code', () => {
    expect(getErrorMessage(httpError(403, { code: 'SOMETHING_NEW', detail: 'Forbidden' }))).toBe(
      'Nie masz uprawnień do tej operacji'
    );
  });

  it('falls back to the server detail when neither code nor status is known', () => {
    expect(getErrorMessage(httpError(409, { detail: 'Name taken' }))).toBe('Name taken');
  });

  it('names the invalid field of a 422 validation array', () => {
    const error = httpError(422, {
      detail: [{ type: 'missing', loc: ['body', 'amount'], msg: 'Field required' }],
    });
    expect(getErrorMessage(error)).toBe('Nieprawidłowe dane w formularzu (pole: amount)');
  });

  it('never shows internals of a 5xx answer', () => {
    expect(getErrorMessage(httpError(500, { detail: 'Traceback ... sqlalchemy' }))).toBe(SERVER_ERROR_MESSAGE);
  });

  it('reports a request without an answer as a connection problem', () => {
    const error = new AxiosError('Network Error', 'ERR_NETWORK', config, {});
    expect(getErrorMessage(error)).toBe(NETWORK_ERROR_MESSAGE);
  });

  it('handles an empty body', () => {
    expect(getErrorMessage(httpError(400, undefined))).toBe(GENERIC_ERROR_MESSAGE);
  });

  it('uses the message of a plain Error and a generic text for anything else', () => {
    expect(getErrorMessage(new Error('boom'))).toBe('boom');
    expect(getErrorMessage('a string')).toBe(GENERIC_ERROR_MESSAGE);
    expect(getErrorMessage(null)).toBe(GENERIC_ERROR_MESSAGE);
  });
});

describe('isClientError', () => {
  it('is true only for 4xx answers', () => {
    expect(isClientError(httpError(404, {}))).toBe(true);
    expect(isClientError(httpError(500, {}))).toBe(false);
    expect(isClientError(new AxiosError('Network Error', 'ERR_NETWORK', config, {}))).toBe(false);
    expect(isClientError(new Error('x'))).toBe(false);
  });
});
