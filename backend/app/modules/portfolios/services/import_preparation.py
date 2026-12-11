"""Preparing an import file (ADR-0018): pick the parser, parse, and classify
every row - OK, duplicate, skipped, unrecognized - without storing anything.
`ImportService` stores what this returns, or only shows it (preview)."""

import hashlib
import logging
from collections.abc import Sequence
from dataclasses import dataclass, replace
from datetime import date
from decimal import Decimal
from typing import Any

from app.core.import_parser import ImportParser, ParsedRow, ParseResult
from app.core.security_reference import (
    SecurityReferenceProvider,
    SecurityReferenceQuery,
    SecurityReferenceUnavailableError,
)
from app.modules.assets.services.assets import AssetService
from app.modules.portfolios.domain import (
    ASSET_OPERATIONS,
    ImportRowStatus,
    OperationType,
)
from app.modules.portfolios.exceptions import ImportParserUnknownError
from app.modules.portfolios.models import ImportRow
from app.modules.portfolios.services.bos_asset_resolution import resolve_bossa_listing
from app.modules.portfolios.services.import_mapping import (
    app_ticker,
    dedup_key,
    derived_fx_rate,
    order_rows_for_replay,
    preview_drafts,
    pseudo_asset_ids,
    row_payload,
)
from app.modules.portfolios.services.import_opening import apply_start_date
from app.modules.portfolios.services.operations import OperationService

_ZERO = Decimal("0")
logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class PreparedImport:
    """A parsed and classified file, not stored anywhere."""

    parser_id: str
    digest: str
    rows: list[ImportRow]
    payload: dict[str, Any]


class ImportPreparer:
    """Parses and classifies a file for one portfolio; touches nothing."""

    def __init__(
        self,
        operation_service: OperationService,
        asset_service: AssetService,
        parsers: Sequence[ImportParser],
        security_reference_provider: SecurityReferenceProvider | None = None,
    ) -> None:
        self._operations = operation_service
        self._assets = asset_service
        self._parsers = tuple(parsers)
        self._security_reference_provider = security_reference_provider

    def prepare(
        self,
        portfolio_id: int,
        owner_id: int,
        filename: str,
        content: bytes,
        start_date: date | None = None,
    ) -> PreparedImport:
        """The file parsed and its rows classified; with a `start_date`, the rows
        before it are skipped and the portfolio's opening balance joins them
        (`import_opening.py`). Raises ImportParserUnknownError, ImportParseError,
        OperationRejectedError (the history before the start breaks a ledger
        rule)."""
        parser = self._parser_for(filename, content)
        result = parser.parse(content)
        if parser.parser_id == "bos":
            result = replace(result, rows=self._resolve_bos_rows(result.rows))
        file_rows, unreadable = self._build_rows(portfolio_id, result)
        opening = (
            []
            if start_date is None
            else apply_start_date(
                self._operations,
                portfolio_id,
                owner_id,
                start_date,
                file_rows,
                parser.parser_id,
            )
        )
        rows = sorted(
            [*file_rows, *opening, *unreadable], key=lambda row: row.row_number
        )
        self._book_orphan_dividends_as_income(
            portfolio_id, owner_id, parser.parser_id, rows
        )
        return PreparedImport(
            parser_id=parser.parser_id,
            digest=hashlib.sha256(content).hexdigest(),
            rows=rows,
            payload=_expectations_payload(result),
        )

    def _resolve_bos_rows(self, rows: list[ParsedRow]) -> list[ParsedRow]:
        if self._security_reference_provider is None:
            return rows
        queries: list[SecurityReferenceQuery] = []
        query_by_row: dict[int, SecurityReferenceQuery] = {}
        resolved_rows: dict[int, ParsedRow] = {}
        for row in rows:
            if not row.isin or row.ticker or self._assets.find_by_isin(row.isin):
                continue
            if not row.price_currency:
                resolved_rows[row.row_number] = replace(
                    row,
                    asset_resolution_message=(
                        f"Price currency is missing for ISIN '{row.isin}'"
                    ),
                )
                continue
            query = SecurityReferenceQuery(row.isin, row.price_currency.upper())
            query_by_row[row.row_number] = query
            if query not in queries:
                queries.append(query)
        if not queries:
            return [resolved_rows.get(row.row_number, row) for row in rows]

        try:
            matches = self._security_reference_provider.find_many(queries)
        except SecurityReferenceUnavailableError:
            logger.warning(
                "OpenFIGI lookup failed during BOŚ import preparation",
                extra={"query_count": len(queries)},
                exc_info=True,
            )
            for row in rows:
                if row.row_number in query_by_row:
                    resolved_rows[row.row_number] = replace(
                        row,
                        asset_resolution_message=(
                            "OpenFIGI lookup is unavailable; retry the preview"
                        ),
                    )
        else:
            for row in rows:
                row_query = query_by_row.get(row.row_number)
                if row_query is None:
                    continue
                resolution = resolve_bossa_listing(
                    row_query, matches.get(row_query, ())
                )
                if resolution.reference is None:
                    resolved_rows[row.row_number] = replace(
                        row, asset_resolution_message=resolution.message
                    )
                    continue
                resolved_rows[row.row_number] = replace(
                    row,
                    ticker=resolution.ticker,
                    exchange_hint=resolution.exchange_hint,
                    asset_class=_asset_class_name(resolution.reference.asset_type),
                    security_reference=resolution.reference,
                )
        return [resolved_rows.get(row.row_number, row) for row in rows]

    def _parser_for(self, filename: str, content: bytes) -> ImportParser:
        for parser in self._parsers:
            if parser.sniff(filename, content):
                return parser
        raise ImportParserUnknownError

    def _build_rows(
        self, portfolio_id: int, result: ParseResult
    ) -> tuple[list[ImportRow], list[ImportRow]]:
        """The rows of the file, and apart the ones the parser could not read."""
        existing = self._operations.existing_external_refs(
            portfolio_id, [row.external_ref for row in result.rows]
        )
        # A source id the file repeats is a duplicate too: only its first row is
        # recorded (ADR-0018 §3.4), or the unique index on `external_ref` refuses
        # the whole commit.
        seen: set[str] = set()
        # The ISIN each new ticker was first seen with. A row without an ISIN (a
        # dividend names only the ticker) neither sets nor contradicts it.
        ticker_isins: dict[str, str] = {}
        rows = []
        for parsed in result.rows:
            row = self._classified(parsed, existing)
            if row.row_status == ImportRowStatus.OK and parsed.external_ref in seen:
                row.row_status = ImportRowStatus.DUPLICATE.value
                row.message = "Repeated in this file"
                row.asset_id = None
            if row.row_status == ImportRowStatus.OK:
                seen.add(parsed.external_ref)
                if row.asset_id is None and parsed.ticker and parsed.isin:
                    ticker = app_ticker(parsed.ticker, parsed.exchange_hint)
                    if ticker_isins.setdefault(ticker, parsed.isin) != parsed.isin:
                        row.row_status = ImportRowStatus.UNRECOGNIZED.value
                        row.message = (
                            f"Ticker '{ticker}' maps to multiple ISINs in this file"
                        )
            rows.append(row)
        unreadable = [
            ImportRow(
                row_number=issue.row_number,
                row_status=ImportRowStatus.UNRECOGNIZED.value,
                message=issue.message,
                payload=dict(issue.raw),
            )
            for issue in result.issues
        ]
        return (
            sorted(rows, key=lambda row: row.row_number),
            sorted(unreadable, key=lambda row: row.row_number),
        )

    def _book_orphan_dividends_as_income(
        self,
        portfolio_id: int,
        owner_id: int,
        parser_id: str,
        rows: list[ImportRow],
    ) -> None:
        """The ledger refuses a dividend without an open position (the payout
        came after the position was closed). Such a dividend is still cash the
        account received: it is booked as income without an asset, and the row
        says so."""
        ok_rows = [r for r in rows if r.row_status == ImportRowStatus.OK]
        if not any(r.payload.get("operation_type") == "dividend" for r in ok_rows):
            return
        ordered_rows = order_rows_for_replay(ok_rows, parser_id)
        drafts = preview_drafts(ordered_rows, pseudo_asset_ids(ordered_rows))
        refused = self._operations.dividends_without_position(
            portfolio_id, owner_id, drafts
        )
        for row in ok_rows:
            if row.row_number in refused:
                ticker = row.payload.get("ticker")
                row.payload = {
                    **row.payload,
                    "operation_type": OperationType.INTEREST.value,
                    "ticker": None,
                    "exchange_hint": None,
                    "asset_class": None,
                    "notes": f"Dividend {ticker}: {row.payload.get('notes', '')}",
                }
                row.asset_id = None
                row.message = (
                    f"Dividend of {ticker} booked as income: "
                    "no open position on the payout date"
                )

    def _classified(self, row: ParsedRow, existing_refs: set[str]) -> ImportRow:
        status, message, asset_id = self._classify(row, existing_refs)
        return ImportRow(
            row_number=row.row_number,
            row_status=status.value,
            message=message,
            payload=row_payload(row),
            dedup_key=dedup_key(row),
            asset_id=asset_id,
        )

    def _classify(
        self, row: ParsedRow, existing_refs: set[str]
    ) -> tuple[ImportRowStatus, str | None, int | None]:
        """What to do with a row: (status, why, asset id).

        Unknown assets in ASSET_OPERATIONS are marked OK with asset_id=None and a
        message that they will be created at commit time.
        """
        try:
            operation_type = OperationType(row.operation_type)
        except ValueError:
            message = f"Unknown operation type '{row.operation_type}'"
            return ImportRowStatus.UNRECOGNIZED, message, None
        if row.amount == _ZERO and operation_type != OperationType.SPLIT:
            return ImportRowStatus.SKIP, "Zero amount - nothing to record", None
        if row.external_ref in existing_refs:
            return ImportRowStatus.DUPLICATE, "Already recorded", None
        if operation_type not in ASSET_OPERATIONS:
            return ImportRowStatus.OK, None, None
        # Asset operation: need to check if asset exists
        if row.isin:
            asset = self._assets.find_by_isin(row.isin)
            if asset is None:
                if row.asset_resolution_message:
                    return (
                        ImportRowStatus.UNRECOGNIZED,
                        row.asset_resolution_message,
                        None,
                    )
                if row.security_reference is not None and row.ticker:
                    app_tick = app_ticker(row.ticker, row.exchange_hint)
                    ticker_asset = self._assets.find_by_ticker(app_tick)
                    if ticker_asset is not None:
                        if ticker_asset.archived_at is not None:
                            return (
                                ImportRowStatus.UNRECOGNIZED,
                                f"Asset '{app_tick}' is archived",
                                None,
                            )
                        if ticker_asset.isin is None:
                            message = (
                                f"Existing asset '{app_tick}' will be linked "
                                f"to ISIN '{row.isin}'"
                            )
                            return (
                                ImportRowStatus.OK,
                                _join(message, _row_note(row)),
                                ticker_asset.id,
                            )
                        if ticker_asset.isin != row.isin:
                            return (
                                ImportRowStatus.UNRECOGNIZED,
                                f"Ticker '{app_tick}' has ISIN "
                                f"'{ticker_asset.isin}', not '{row.isin}'",
                                None,
                            )
                        return (
                            ImportRowStatus.OK,
                            _row_note(row) or None,
                            ticker_asset.id,
                        )
                    message = f"Asset '{app_tick}' resolved from ISIN will be created"
                    return ImportRowStatus.OK, _join(message, _row_note(row)), None
                message = f"Asset with ISIN '{row.isin}' is unknown"
                return ImportRowStatus.UNRECOGNIZED, message, None
            if asset.archived_at is not None:
                message = f"Asset with ISIN '{row.isin}' is archived"
                return ImportRowStatus.UNRECOGNIZED, message, None
            return ImportRowStatus.OK, _row_note(row) or None, asset.id
        if not row.ticker:
            message = "No ticker - cannot identify the asset"
            return ImportRowStatus.UNRECOGNIZED, message, None
        app_tick = app_ticker(row.ticker, row.exchange_hint)
        asset = self._assets.find_by_ticker(app_tick)
        if asset is not None and asset.archived_at is not None:
            # Asset exists but is archived: cannot record operations
            message = f"Asset '{app_tick}' is archived"
            return ImportRowStatus.UNRECOGNIZED, message, None
        if asset is None:
            # Asset does not exist: will be created at commit time
            message = f"Asset '{app_tick}' will be created"
            return ImportRowStatus.OK, _join(message, _row_note(row)), None
        # Asset exists and is not archived
        return ImportRowStatus.OK, _row_note(row) or None, asset.id


def _expectations_payload(result: ParseResult) -> dict[str, Any]:
    expectations = result.expectations
    payload: dict[str, Any] = {
        "cash_total": _text(expectations.cash_total),
        "closed_profit": _text(expectations.closed_profit),
    }
    if expectations.open_positions is not None:
        payload["open_positions"] = {
            ticker: str(quantity)
            for ticker, quantity in expectations.open_positions.items()
        }
    return {"expectations": payload}


def _asset_class_name(asset_type: str) -> str:
    return {"etf": "ETF", "bond": "Bond"}.get(asset_type, "Stock")


def _text(value: Decimal | None) -> str | None:
    return None if value is None else str(value)


def _fx_message(row: ParsedRow) -> str | None:
    rate = derived_fx_rate(row)
    if rate == 1:
        return None
    return f"Price is in another currency: rate {rate:.4f} taken from the amount"


def _row_note(row: ParsedRow) -> str:
    split = None
    if row.ratio is not None:
        split = f"Split {format(row.ratio.normalize(), 'f')}:1"
    return _join(_fx_message(row), split)


def _join(*parts: str | None) -> str:
    return "; ".join(part for part in parts if part)
