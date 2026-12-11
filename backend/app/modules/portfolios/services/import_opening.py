"""The opening balance of an import into a portfolio with a start date.

Rows of the file dated before the start are not recorded. What they left behind
- the cash and the open FIFO lots - is booked instead as a few synthetic rows
(one deposit and one buy per lot) dated at the start boundary, so the portfolio
starts with the same cash and positions the file's own history would have left.
The rows carry stable `external_ref`s (`opening:<start date>:...`), so a later
file that extends the first never records a second opening.
"""

import hashlib
from collections.abc import Mapping, Sequence
from datetime import date, datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from app.modules.portfolios.domain import (
    ImportRowStatus,
    LedgerState,
    OpeningBalance,
    opening_balance,
    precedes_start,
    start_boundary,
)
from app.modules.portfolios.models import ImportRow, Operation
from app.modules.portfolios.services.import_mapping import (
    app_ticker,
    order_rows_for_replay,
    preview_drafts,
    pseudo_asset_ids,
)
from app.modules.portfolios.services.operations import (
    OPENING_REF_PREFIX,
    OperationService,
)

SKIP_REASON = "before_start_date"
_BEFORE_START = "Before the portfolio start date"
_STORED_DIFFERS = "Opening balance differs from the stored one"
_ALREADY_OPENED = "Portfolio already has an opening balance"
_ALREADY_RECORDED = "Already recorded"

_CENT = Decimal("0.01")
_NINE_PLACES = Decimal("0.000000001")
_ZERO = Decimal("0")


def _plain(value: Decimal) -> str:
    return format(value, "f")


def _before(row: ImportRow, start_date: date) -> bool:
    moment = datetime.fromisoformat(row.payload["operation_date"])
    return precedes_start(moment, start_date)


def state_of(
    operations: OperationService, rows: Sequence[ImportRow], pseudo_ids: dict[str, int]
) -> LedgerState:
    """The state the `ok` rows leave when replayed alone, from an empty
    portfolio. Raises OperationRejectedError (`row_number` names the row)."""
    return operations.replay_state(preview_drafts(rows, pseudo_ids))


def _asset_key(row: ImportRow, pseudo_ids: Mapping[str, int]) -> tuple[int, str] | None:
    """The asset a row trades (its id, or the placeholder of an asset still to be
    created) and a stable identifier; `None` for a row without an asset."""
    ticker = row.payload.get("ticker")
    if ticker:
        name = app_ticker(ticker, row.payload.get("exchange_hint"))
        asset_id = row.asset_id if row.asset_id is not None else pseudo_ids[name]
        return asset_id, name
    isin = row.payload.get("isin")
    if isin and row.asset_id is not None:
        return row.asset_id, isin
    return None


def _opening_payload(
    start_date: date, external_ref: str, **fields: Any
) -> dict[str, Any]:
    """The keys `row_payload` writes, with the values of an opening row."""
    payload: dict[str, Any] = {
        "operation_type": "deposit",
        "operation_date": start_boundary(start_date).isoformat(),
        "amount": "0",
        "quantity": "0",
        "price": "0",
        "fee": "0",
        "fx_rate": "1",
        "ticker": None,
        "exchange_hint": None,
        "notes": "Opening balance",
        "external_ref": external_ref,
        "asset_class": None,
        "ratio": None,
        "isin": None,
        "price_currency": None,
        "security_reference": None,
        "asset_resolution_message": None,
    }
    payload.update(fields)
    return payload


def _opening_row(
    number: int, payload: dict[str, Any], asset_id: int | None
) -> ImportRow:
    return ImportRow(
        row_number=number,
        row_status=ImportRowStatus.OK.value,
        message=None,
        payload=payload,
        dedup_key=hashlib.sha256(payload["external_ref"].encode()).hexdigest(),
        asset_id=asset_id,
    )


def build_opening_rows(
    balance: OpeningBalance,
    start_date: date,
    sources: Mapping[int, ImportRow],
    asset_keys: Mapping[int, str],
) -> list[ImportRow]:
    """The rows that book `balance`: the deposit first, then a buy per lot.

    `sources` maps an asset (its id, or the placeholder of one still to be
    created) to a row of the file that traded it - its ticker, ISIN and class
    are copied - and `asset_keys` to its stable identifier. Numbers are negative
    and rise to -1, so the deposit sorts first and no number collides with the
    file's."""
    count = (1 if balance.deposit > _ZERO else 0) + len(balance.buys)
    number = -count
    rows: list[ImportRow] = []
    if balance.deposit > _ZERO:
        payload = _opening_payload(
            start_date,
            f"{OPENING_REF_PREFIX}{start_date.isoformat()}:cash",
            amount=_plain(balance.deposit),
        )
        rows.append(_opening_row(number, payload, None))
        number += 1
    for buy in balance.buys:
        source = sources[buy.asset_id].payload
        cost = (buy.quantity * buy.price * buy.fx_rate).quantize(
            _CENT, rounding=ROUND_HALF_UP
        )
        payload = _opening_payload(
            start_date,
            f"{OPENING_REF_PREFIX}{start_date.isoformat()}:"
            f"{asset_keys[buy.asset_id]}:{buy.lot_number}",
            operation_type="buy",
            amount=_plain(cost),
            quantity=_plain(buy.quantity),
            price=_plain(buy.price),
            fx_rate=_plain(buy.fx_rate),
            ticker=source["ticker"],
            exchange_hint=source.get("exchange_hint"),
            asset_class=source.get("asset_class"),
            isin=source.get("isin"),
            price_currency=source.get("price_currency"),
            security_reference=source.get("security_reference"),
            notes=f"Opening balance: lot {buy.lot_number}",
        )
        rows.append(
            _opening_row(number, payload, buy.asset_id if buy.asset_id > 0 else None)
        )
        number += 1
    return rows


def _same_values(row: ImportRow, stored: Operation) -> bool:
    """Whether a stored operation holds what the row would record, compared at
    the scale of the columns."""
    payload = row.payload
    amount = None if stored.amount is None else stored.amount.quantize(_CENT)
    return (
        amount == Decimal(payload["amount"]).quantize(_CENT)
        and stored.quantity.quantize(_NINE_PLACES)
        == Decimal(payload["quantity"]).quantize(_NINE_PLACES)
        and stored.price.quantize(_NINE_PLACES)
        == Decimal(payload["price"]).quantize(_NINE_PLACES)
        and stored.fx_rate.quantize(_NINE_PLACES)
        == Decimal(payload["fx_rate"]).quantize(_NINE_PLACES)
    )


def classify_against_stored(
    opening_rows: list[ImportRow], stored: Sequence[Operation]
) -> None:
    """Never a second opening: once the portfolio has one, no opening row is
    `ok`. A row whose ref is stored is a duplicate, any other is skipped; when the
    stored values or refs differ from the computed ones the first row says so.
    Nothing stored is changed."""
    if not stored or not opening_rows:
        return
    by_ref = {operation.external_ref: operation for operation in stored}
    refs = {row.payload["external_ref"] for row in opening_rows}
    differs = set(by_ref) != refs
    for row in opening_rows:
        operation = by_ref.get(row.payload["external_ref"])
        row.asset_id = None
        if operation is None:
            row.row_status = ImportRowStatus.SKIP.value
            row.message = _ALREADY_OPENED
            continue
        row.row_status = ImportRowStatus.DUPLICATE.value
        row.message = _ALREADY_RECORDED
        differs = differs or not _same_values(row, operation)
    if differs:
        opening_rows[0].message = _STORED_DIFFERS


def _skip_before_start(row: ImportRow) -> None:
    was = f"; was: {row.message}" if row.message else ""
    row.row_status = ImportRowStatus.SKIP.value
    row.message = f"{_BEFORE_START}{was}"
    row.asset_id = None
    row.payload = {**row.payload, "skip_reason": SKIP_REASON}


def apply_start_date(
    operations: OperationService,
    portfolio_id: int,
    owner_id: int,
    start_date: date,
    rows: list[ImportRow],
    parser_id: str,
) -> list[ImportRow]:
    """Skip every row of the file dated before the start and return the rows
    that open the portfolio instead (none when nothing came before it). The history
    is replayed in the order its source needs (`order_rows_for_replay`).

    `rows` are the rows the parser read - not the ones it could not read, which
    carry no date and keep blocking the commit. Only the `ok` ones feed the
    balance; one the importer cannot read is skipped and left out of it, so the
    balance may then fall short of what the account really held. Raises
    OperationRejectedError when the history before the start breaks a ledger rule."""
    before = [row for row in rows if _before(row, start_date)]
    if not before:
        return []
    usable = order_rows_for_replay(
        (row for row in before if row.row_status == ImportRowStatus.OK), parser_id
    )
    pseudo_ids = pseudo_asset_ids(usable)
    balance = opening_balance(state_of(operations, usable, pseudo_ids))
    sources: dict[int, ImportRow] = {}
    asset_keys: dict[int, str] = {}
    for row in usable:
        key = _asset_key(row, pseudo_ids)
        if key is not None:
            sources.setdefault(key[0], row)
            asset_keys.setdefault(key[0], key[1])
    opening = build_opening_rows(balance, start_date, sources, asset_keys)
    classify_against_stored(
        opening, operations.opening_operations(portfolio_id, owner_id)
    )
    for row in before:
        _skip_before_start(row)
    return opening
