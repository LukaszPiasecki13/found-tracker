---
id: be-security-module
status: current
last_reviewed: 2026-12-02
type: mixed
scope: backend/security
applies_to:
  - backend/app/modules/security/**
---

# Moduł `security`

Uwierzytelnianie (logowanie, tokeny JWT access/refresh), endpointy konta (rejestracja, bieżący użytkownik) i zależności HTTP `get_current_user`, `get_current_admin`, `require_registration_enabled`. **Nie** przechowuje użytkowników — to [`core_data`](./02_core_data_module.md). Autoryzacja sprowadza się do „zalogowany użytkownik widzi tylko własne dane” (`owner_id`) plus administrator danych współdzielonych (`ADMIN_EMAILS`). Inne moduły korzystają z `security` wyłącznie przez zależności HTTP.

## 1. Endpointy

| Metoda i ścieżka | Opis |
|---|---|
| `POST /auth/login` (także `/auth/token`) | E-mail + hasło → para tokenów `{access, refresh}`; limit `5/minute` na IP |
| `POST /auth/token/refresh` (także z `/` na końcu) | Token odświeżający → nowa para tokenów; limit `10/minute` |
| `POST /auth/register` (także `/auth/register/`) | Rejestracja konta przez `core_data.UserService`; `403 REGISTRATION_DISABLED` przy `REGISTRATION_ENABLED=false`; limit `5/minute` |
| `GET /auth/me` (także `/auth/users/me/`) | Bieżący użytkownik (token dostępu), z `base_currency_id` |
| `PATCH /auth/me` | Zmiana waluty konta (`{base_currency_id}`, `extra="forbid"`) przez `core_data.UserService.update_base_currency`; nieistniejąca waluta → 400 `CURRENCY_NOT_FOUND`; limit `10/minute`; bez aliasu `/auth/users/me/` |

Endpointy konta leżą tu, a nie w `core_data` (który jest właścicielem kont), bo potrzebują `get_current_user` i bramki rejestracji: `security` zależy od `core_data`, więc odwrotny import zamknąłby cykl modułów. Test architektury sprawdza brak cykli także w warstwie HTTP (`api/`, `dependencies.py`).

## 2. Mechanizm

- **Hasła:** `bcrypt` bezpośrednio (`hash_password`, `verify_password` w `core/passwords.py`, współdzielone z `core_data`); legacy `pbkdf2_sha256` z Django jest nadal weryfikowany. Limit bcrypt 72 bajty egzekwują `LoginRequest.password` (`max_length`) i `validate_password_length` (rejestracja → `PASSWORD_TOO_LONG`). Zniekształcony hash lub brak hasha → `False`, nigdy 500.
- **Brak enumeracji kont:** nieznany użytkownik, konto nieaktywne i złe hasło dają ten sam błąd `INVALID_CREDENTIALS`; hasło jest weryfikowane przed sprawdzeniem `is_active`, a dla nieznanego użytkownika wykonywana jest atrapa weryfikacji (`burn_password_verification`), żeby czas odpowiedzi nie zdradzał istnienia ani stanu konta.
- **Tokeny:** `python-jose`, `HS256`, `iss`/`aud` walidowane przy dekodowaniu. Access: `access_token_expire_minutes` (domyślnie 30 min); refresh: `refresh_token_expire_days` (domyślnie 1 dzień), oba z `core/config.py`. Pole `type` (`access`/`refresh`) odróżnia tokeny; token niewłaściwego typu jest odrzucany po obu stronach. `sub` musi być ASCII-liczbą (`parse_user_id`), inaczej 401, nie 500; tokeny bez `exp`/`iss`/`aud` są odrzucane (`python-jose` domyślnie ich nie wymaga).
- **`get_current_user`** (`dependencies.py`): `HTTPBearer(auto_error=False)`, dekoduje token dostępu, wczytuje użytkownika przez `UserService`, odrzuca nieaktywnego. Każdy 401 z tej zależności niesie `WWW-Authenticate: Bearer` (RFC 6750).
- **Zależność biblioteczna:** `python-jose[cryptography]>=3.4.0` (progi bezpieczeństwa z CVE-2024-33663/33664/29370 — [security-checklist](../../../.claude/rules/ai-tools/security-checklist.md)).
- **Odstępstwa od security-checklist** (HS256, `localStorage`, brak rotacji refresh): [ADR-0012](../adr/0012-jwt-odstepstwa-od-checklisty.md). Rate limiting: `slowapi` w pamięci procesu (`core/rate_limit.py`), `429 RATE_LIMIT_EXCEEDED`.

## 3. Kody błędów (`errors.py`, [ADR-0007](../adr/0007-kontrakt-bledow-z-code.md))

| `code` | Status | Kiedy |
|---|---|---|
| `INVALID_CREDENTIALS` | 401 | zły e-mail/hasło/konto nieaktywne |
| `INVALID_REFRESH_TOKEN` | 401 | refresh nieczytelny, wygasły lub złego typu |
| `REFRESH_USER_NOT_FOUND` | 401 | właściciel refresh tokenu nie istnieje lub jest nieaktywny |
| `MISSING_CREDENTIALS` | 401 + challenge | brak nagłówka `Authorization: Bearer` |
| `INVALID_ACCESS_TOKEN` | 401 + challenge | access nieczytelny, złego typu lub z błędnym `sub` |
| `INACTIVE_USER` | 401 + challenge | właściciel access tokenu nie istnieje lub jest nieaktywny |
| `ADMIN_REQUIRED` | 403 | zapis danych współdzielonych przez nie-administratora |
| `REGISTRATION_DISABLED` | 403 | rejestracja wyłączona |

## 4. Układ

```text
security/
├─ api/auth.py          # logowanie, odświeżanie tokenów
├─ api/users.py         # rejestracja, bieżący użytkownik
├─ services/{auth,token}.py
├─ schemas/auth.py
├─ constants.py         # typy tokenów, limity zapytań
├─ errors.py            # InvalidCredentialsError, MissingCredentialsError, ...
├─ dependencies.py      # get_auth_service, get_token_service, get_current_user, get_current_admin, require_registration_enabled
├─ wiring.py            # build_token_service, build_auth_service
└─ tests/{unit,integration}/
```

Moduł nie ma `repositories/`, `models/` ani `entrypoints.py` (brak operacji spoza HTTP) — korzysta z `UserService` z `core_data` przez serwis ([ADR-0006](../adr/0006-cross-module-wylacznie-przez-serwisy.md)). `token.py` zostaje w `services/`: zależy od `jose`, co wyklucza go z `domain/` (DOM-1). Zależność jest jednokierunkowa: `security` → `core_data`; `core_data` nie importuje `security` (haszowanie haseł jest w `core/passwords.py`). `security/services/__init__.py` niczego nie re-eksportuje.

## 5. Stan vs cel

| Element | Stan | Cel | Krok |
|---|---|---|---|
| Struktura, wiring, błędy z `code`, `get_current_user` w `security/dependencies.py`, testy `unit/` + `integration/` | zgodne ze wzorcem | — | R-06 (domknięty) |
| Rate limiting logowania, odświeżania i rejestracji | `slowapi`, w pamięci jednego procesu | Redis przy więcej niż jednej instancji | poza planem |
| Rotacja/unieważnianie refresh tokenów (waterworks: tabela `refresh_tokens`, wykrywanie reuse) | brak — tokeny bezstanowe | patrz ADR-0012 | poza planem, po decyzji |
| Wersja `python-jose` | `3.5.0` w `requirements.txt` (próg `>=3.4.0`) | utrzymać | — |
