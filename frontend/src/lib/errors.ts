import axios from 'axios';
import type { ApiError } from '../types/api';

// User-facing messages by the backend's stable error `code` (ADR-0007). The `detail`
// text is English and only a fallback; a code missing here falls back to the status.
export const ERROR_MESSAGES: Record<string, string> = {
  // Auth and account
  INVALID_CREDENTIALS: 'Nieprawidłowy e-mail lub hasło',
  EMAIL_ALREADY_REGISTERED: 'Ten adres e-mail jest już zarejestrowany',
  REGISTRATION_DISABLED: 'Rejestracja nowych kont jest wyłączona',
  PASSWORD_TOO_LONG: 'Hasło jest za długie',
  INACTIVE_USER: 'Konto jest nieaktywne',
  USER_NOT_FOUND: 'Nie znaleziono użytkownika',
  MISSING_CREDENTIALS: 'Sesja wygasła — zaloguj się ponownie',
  INVALID_ACCESS_TOKEN: 'Sesja wygasła — zaloguj się ponownie',
  INVALID_REFRESH_TOKEN: 'Sesja wygasła — zaloguj się ponownie',
  ADMIN_REQUIRED: 'Ta operacja wymaga uprawnień administratora',
  RATE_LIMIT_EXCEEDED: 'Zbyt wiele prób, spróbuj ponownie za chwilę',

  // Portfolios and operations
  PORTFOLIO_NOT_FOUND: 'Nie znaleziono portfela',
  PORTFOLIO_ALREADY_EXISTS: 'Portfel o tej nazwie już istnieje',
  PORTFOLIO_CURRENCY_LOCKED: 'Walutę portfela można zmienić tylko przed pierwszą operacją',
  PORTFOLIO_START_DATE_LOCKED: 'Datę startu portfela można zmienić tylko przed pierwszą operacją',
  OPERATION_BEFORE_START_DATE: 'Data operacji jest sprzed daty startu portfela',
  MIXED_BASE_CURRENCIES: 'Portfele mają różne waluty bazowe — nie można ich zsumować',
  OPERATION_NOT_FOUND: 'Nie znaleziono operacji',
  RATE_MISSING: 'Brak kursu waluty jednego z portfeli — nie można policzyć widoku zbiorczego',
  INVALID_OPERATION: 'Operacja jest niezgodna z regułami portfela',
  OPERATION_REQUIRES_ASSET: 'Wybierz walor dla tej operacji',
  OPERATION_FORBIDS_ASSET: 'Ten typ operacji nie dotyczy waloru',
  INSUFFICIENT_CASH: 'Za mało środków na koncie portfela',
  INSUFFICIENT_QUANTITY: 'Nie masz tylu jednostek do sprzedaży',
  POSITION_NOT_FOUND: 'Brak otwartej pozycji dla tego waloru',
  CONCURRENT_CHANGE: 'Dane zmieniły się w międzyczasie, spróbuj ponownie',
  DATE_IN_FUTURE: 'Data nie może być z przyszłości',
  INVALID_DATE: 'Nieprawidłowa data',
  INVALID_DATE_RANGE: 'Nieprawidłowy zakres dat (maksymalnie około 10 lat)',
  INVALID_VECTORS: 'Nieprawidłowy zestaw danych do wykresu',
  UNSUPPORTED_INTERVAL: 'Nieobsługiwany interwał danych',
  VALIDATION_ERROR: 'Nieprawidłowe dane w formularzu',

  // Assets, prices and currencies
  ASSET_NOT_FOUND: 'Nie znaleziono waloru',
  ASSET_ALREADY_EXISTS: 'Walor z tym tickerem już istnieje',
  ASSET_NOT_FOUND_ON_PROVIDER: 'Dostawca notowań nie zna tego tickera',
  ASSET_HAS_HISTORY: 'Nie można usunąć waloru, który ma historię operacji',
  ASSET_ARCHIVED: 'Walor jest zarchiwizowany',
  ASSET_CLASS_NOT_FOUND: 'Nie znaleziono klasy waloru',
  ASSET_CLASS_ALREADY_EXISTS: 'Taka klasa waloru już istnieje',
  ASSET_CLASS_IN_USE: 'Klasa waloru jest używana i nie może zostać usunięta',
  CURRENCY_NOT_FOUND: 'Nie znaleziono waluty',
  BASE_CURRENCY_NOT_FOUND: 'Nie znaleziono waluty bazowej',
  CURRENCY_ALREADY_EXISTS: 'Taka waluta już istnieje',
  CURRENCY_IN_USE: 'Waluta jest używana i nie może zostać usunięta',
  PRICE_NOT_FOUND: 'Brak ceny dla tego waloru',
  PRICE_CURRENCY_MISMATCH: 'Waluta ceny nie zgadza się z walutą waloru',
  MARKET_DATA_UNAVAILABLE: 'Dostawca danych rynkowych jest chwilowo niedostępny',
  PRICE_DATA_MISSING: 'Brak cen historycznych dla jednego z walorów',

  // Bonds
  BOND_TERMS_NOT_FOUND: 'Nie znaleziono tej serii obligacji w źródle danych',
  BOND_DATA_UNAVAILABLE: 'Źródło danych o obligacjach jest chwilowo niedostępne',
  BOND_ACCRUAL_FAILED: 'Nie udało się przeliczyć narostu odsetek dla tej obligacji',
  INVALID_BOND_TERMS: 'Nieprawidłowe warunki obligacji (sprawdź daty i stopy)',
  ASSET_NOT_A_BOND: 'Ten walor nie jest obligacją',

  // Import
  IMPORT_PARSER_UNKNOWN: 'Nieznany parser importu',
  IMPORT_PARSE_FAILED: 'Nie udało się sparsować pliku',
  IMPORT_FILE_TOO_LARGE: 'Plik jest za duży (maksymalnie 10 MB)',
  IMPORT_UNRESOLVED_ROWS: 'Paczka zawiera wiersze do rozwiązania',
  IMPORT_BATCH_STATE_INVALID: 'Nieprawidłowy stan paczki importu',
  IMPORT_BATCH_HAS_EDITS: 'Paczka zawiera niezatwierdzone zmiany',
  IMPORT_ALREADY_UPLOADED: 'Ten plik został już wgrany',
  IMPORT_COMMIT_REJECTED: 'Import nie mógł być zatwierdzony',
  IMPORT_BATCH_NOT_FOUND: 'Nie znaleziono paczki importu',
};

// Statuses whose meaning does not depend on the endpoint; others fall back to `detail`.
const STATUS_MESSAGES: Record<number, string> = {
  401: 'Sesja wygasła — zaloguj się ponownie',
  403: 'Nie masz uprawnień do tej operacji',
  404: 'Nie znaleziono zasobu',
  413: 'Przesłane dane są za duże',
  429: ERROR_MESSAGES.RATE_LIMIT_EXCEEDED,
};

export const NETWORK_ERROR_MESSAGE =
  'Brak połączenia z serwerem — sprawdź połączenie i spróbuj ponownie';
export const SERVER_ERROR_MESSAGE = 'Błąd serwera — spróbuj ponownie za chwilę';
export const GENERIC_ERROR_MESSAGE = 'Coś poszło nie tak — spróbuj ponownie';

/**
 * User-facing message for any thrown value. Order: the `code` dictionary, the status
 * message, the server `detail`, a generic text. Never throws, whatever the input.
 */
export function getErrorMessage(error: unknown): string {
  if (axios.isAxiosError<ApiError>(error)) {
    const response = error.response;
    if (!response) {
      return NETWORK_ERROR_MESSAGE;
    }
    const data = response.data;
    const code = data?.code;
    if (code && ERROR_MESSAGES[code]) {
      return ERROR_MESSAGES[code];
    }
    if (STATUS_MESSAGES[response.status]) {
      return STATUS_MESSAGES[response.status];
    }
    if (response.status >= 500) {
      return SERVER_ERROR_MESSAGE;
    }
    if (typeof data?.detail === 'string' && data.detail.trim() !== '') {
      return data.detail;
    }
    if (Array.isArray(data?.detail) && data.detail.length > 0) {
      const field = data.detail[0]?.loc?.at(-1);
      return field != null
        ? `${ERROR_MESSAGES.VALIDATION_ERROR} (pole: ${String(field)})`
        : ERROR_MESSAGES.VALIDATION_ERROR;
    }
    return GENERIC_ERROR_MESSAGE;
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return GENERIC_ERROR_MESSAGE;
}

/** True for a 4xx answer: the request itself is wrong and repeating it will not help. */
export function isClientError(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return false;
  const status = error.response?.status;
  return status !== undefined && status >= 400 && status < 500;
}
