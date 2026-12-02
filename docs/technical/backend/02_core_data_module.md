---
id: be-core-data-module
status: current
last_reviewed: 2026-12-02
type: mixed
scope: backend/core_data
applies_to:
  - backend/app/modules/core_data/**
---

# Moduł `core_data`

Dane referencyjne współdzielone przez inne moduły. W FundTrackerze (aplikacja jednoużytkownikowa, bez organizacji) moduł zawiera wyłącznie **Użytkownika** — konto, do którego przypisane są portfele. Inne moduły korzystają z jego serwisów, nigdy z repozytoriów ([ADR-0006](../adr/0006-cross-module-wylacznie-przez-serwisy.md)).

Architektura ogólna: [`01_backend-architecture.md`](./01_backend-architecture.md). Słownik: [`CONTEXT.md`](../../business/CONTEXT.md).

## 1. Model danych

| Tabela | Encja | Pola |
|---|---|---|
| `users` | `User` | `id`, `email` (unikalny, max 254), `password_hash`, `is_active`, `base_currency_id?` (waluta konta, klucz obcy do `assets_currency`; brak = PLN) |

E-mail jest normalizowany (`strip().lower()`) przed zapisem i wyszukiwaniem. Hasło nigdy nie jest zwracane — schemat odpowiedzi `UserRead` nie zawiera `password_hash`.

## 2. Endpointy

Moduł nie ma własnego `api/`. Endpointy konta (`POST /auth/register`, `GET /auth/me`, `PATCH /auth/me`) leżą w [`security`](./03_security_module.md#1-endpointy) i wołają `UserService` tego modułu — tak `core_data` nie zależy od `security` (brak cyklu modułów).

## 3. Reguły biznesowe

- E-mail unikalny (konflikt → `ConflictError`, HTTP 409, `code=EMAIL_ALREADY_REGISTERED`); porównanie po normalizacji (`strip().lower()`), sprawdzenie i zapis w jednym `transaction()`; wyścig dwóch rejestracji tego samego e-maila (unikalny indeks) daje ten sam 409, nie 500.
- Hasło hashuje `core/passwords.py` (`hash_password`, `validate_password_length`), współdzielone z `security`; `core_data` nie importuje `security`.
- Serwis wystawia dla innych modułów: `find_by_id`, `find_by_email` (zwracają `None`), `register`, `update_base_currency(user_id, base_currency_id)` — zapis waluty konta w `transaction()`; moduł nie zna `assets`, więc nieistniejącą walutę odrzuca klucz obcy (`IntegrityError` → 400 `CURRENCY_NOT_FOUND`, [ADR-0026](../adr/0026-agregacja-pozycji-konta-i-waluta-konta.md)). Repozytorium: `find_by_id`, `get_by_id` (`USER_NOT_FOUND`), `find_by_email`, `create` (tylko `add` + `flush`), `set_base_currency` (przypisanie + `flush`).
- Schematy żądań `UserCreateRequest` i `UserUpdateRequest` (`base_currency_id`: ścisły int `1…2**63-1`) mają `extra="forbid"`; odpowiedź `UserResponse` zawiera `base_currency_id` i nie zawiera `password_hash`.

## 4. Struktura

```text
core_data/
├─ services/users.py
├─ repositories/users.py
├─ schemas/users.py
├─ models/user.py
├─ dependencies.py      # get_user_service = provide(build_user_service)
├─ wiring.py            # build_user_service
└─ tests/{unit,integration}/
```

Brak `entrypoints.py` — moduł nie ma jeszcze operacji spoza HTTP (kandydat: utworzenie konta administracyjnego).

## 5. Stan vs cel

| Element | Stan | Cel | Krok |
|---|---|---|---|
| Struktura, wiring, transakcje, błędy (`ConflictError`), testy `unit/` + `integration/` | zgodne ze wzorcem | — | R-05 (domknięty) |
