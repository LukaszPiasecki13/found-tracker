"""`ImportService` with mocked repository and services and fake parsers: the
upload -> review -> confirm -> revert pipeline, without a file format or a
database. The service must work for any `ImportParser` (AC-15)."""

from collections.abc import Sequence
from datetime import UTC, date, datetime
from decimal import Decimal
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock

import pytest
from sqlalchemy.exc import IntegrityError

from app.core.import_parser import (
    ImportExpectations,
    ImportParseError,
    ParsedRow,
    ParseIssue,
    ParseResult,
)
from app.core.security_reference import (
    ResolvedSecurityReference,
    SecurityListing,
    SecurityReferenceQuery,
    SecurityReferenceUnavailableError,
)
from app.modules.portfolios.domain import LedgerState, PortfolioLedger, PositionState
from app.modules.portfolios.exceptions import (
    ConcurrentChangeError,
    ImportAlreadyUploadedError,
    ImportBatchHasEditsError,
    ImportBatchNotFoundError,
    ImportBatchStateInvalidError,
    ImportCommitRejectedError,
    ImportFileTooLargeError,
    ImportParserUnknownError,
    ImportUnresolvedRowsError,
    OperationRejectedError,
)
from app.modules.portfolios.models import ImportRow
from app.modules.portfolios.services.import_mapping import (
    app_ticker,
    dedup_key,
    derived_fx_rate,
    row_payload,
)
from app.modules.portfolios.services.imports import (
    MAX_IMPORT_FILE_BYTES,
    ImportService,
)
from app.modules.portfolios.services.operations import OperationService

D = Decimal
WHEN = datetime(2026, 1, 10, 10, tzinfo=UTC)
PORTFOLIO_ID = 1
OWNER_ID = 7
DNP = SimpleNamespace(id=50, ticker="DNP.WA", archived_at=None)


def _row(number: int, operation_type: str = "deposit", **values: Any) -> ParsedRow:
    fields: dict[str, Any] = {
        "row_number": number,
        "operation_type": operation_type,
        "operation_date": WHEN,
        "amount": D("100"),
        "external_ref": f"fake:{number}",
    }
    fields.update(values)
    return ParsedRow(**fields)


def _buy(number: int = 7, **values: Any) -> ParsedRow:
    fields: dict[str, Any] = {
        "ticker": "DNP.PL",
        "exchange_hint": "PL",
        "quantity": D("10"),
        "price": D("40"),
        "amount": D("400"),
    }
    fields.update(values)
    return _row(number, "buy", **fields)


class FakeParser:
    """A second bank: nothing of `ImportService` knows its format."""

    def __init__(
        self,
        parser_id: str = "fake",
        accepts: str = ".fake",
        result: ParseResult | None = None,
    ) -> None:
        self.parser_id = parser_id
        self._accepts = accepts
        self.result = result or ParseResult(rows=[])
        self.parsed: list[bytes] = []

    def sniff(self, filename: str, content: bytes) -> bool:
        return filename.endswith(self._accepts)

    def parse(self, content: bytes) -> ParseResult:
        self.parsed.append(content)
        return self.result


class FakeSecurityReferenceProvider:
    def __init__(
        self,
        references: dict[SecurityReferenceQuery, tuple[SecurityListing, ...]],
    ) -> None:
        self.references = references
        self.queries: list[SecurityReferenceQuery] = []
        self.failure: SecurityReferenceUnavailableError | None = None

    def find_many(
        self, queries: Sequence[SecurityReferenceQuery]
    ) -> dict[SecurityReferenceQuery, tuple[SecurityListing, ...]]:
        self.queries.extend(queries)
        if self.failure is not None:
            raise self.failure
        return {query: self.references.get(query, ()) for query in queries}


@pytest.fixture
def parser() -> FakeParser:
    return FakeParser()


@pytest.fixture
def operations() -> MagicMock:
    mock = MagicMock()
    mock.existing_external_refs.return_value = set()
    mock.opening_operations.return_value = []
    mock.preview_state.return_value = LedgerState()
    return mock


@pytest.fixture
def assets() -> MagicMock:
    mock = MagicMock()
    mock.find_by_ticker.side_effect = lambda ticker: DNP if ticker == "DNP.WA" else None
    mock.find_by_isin.return_value = None
    mock.find_by_id.return_value = DNP
    return mock


@pytest.fixture
def portfolios() -> MagicMock:
    mock = MagicMock()
    mock.get_owned.return_value = SimpleNamespace(start_date=None)
    return mock


@pytest.fixture
def service(
    import_repo: MagicMock,
    operations: MagicMock,
    assets: MagicMock,
    portfolios: MagicMock,
    parser: FakeParser,
) -> ImportService:
    import_repo.find_by_sha256.return_value = None

    def create(**values: Any) -> SimpleNamespace:
        batch = _create_batch(**values)
        import_repo.get_owned.return_value = batch
        return batch

    import_repo.create.side_effect = create
    import_repo.update.side_effect = lambda entity: entity
    return ImportService(import_repo, operations, assets, portfolios, [parser])


def _batch(**values: Any) -> SimpleNamespace:
    fields: dict[str, Any] = {
        "id": 9,
        "owner_id": OWNER_ID,
        "portfolio_id": PORTFOLIO_ID,
        "parser_id": "fake",
        "filename": "report.fake",
        "sha256": "0" * 64,
        "status": "draft",
        "payload": {},
        "rows": [],
        "created_at": WHEN,
    }
    fields.update(values)
    return SimpleNamespace(**fields)


def _create_batch(**values: Any) -> SimpleNamespace:
    """`ImportRepository.create`: the stored batch, its rows numbered."""
    for index, row in enumerate(values["rows"], 1):
        row.id = index
    return _batch(**{**values, "id": 9})


def _stored_row(
    number: int, status: str = "ok", asset_id: int | None = None, **payload: Any
) -> ImportRow:
    parsed = _row(number, **payload)
    from app.modules.portfolios.services.import_mapping import row_payload

    row = ImportRow(
        row_number=number,
        row_status=status,
        payload=row_payload(parsed),
        asset_id=asset_id,
    )
    row.id = number
    return row


def _upload(service: ImportService, name: str = "report.fake") -> Any:
    return service.confirm(PORTFOLIO_ID, OWNER_ID, name, b"content")


def _preview(service: ImportService, name: str = "report.fake") -> Any:
    return service.preview(PORTFOLIO_ID, OWNER_ID, name, b"content")


def _statuses(response: Any) -> dict[int, str]:
    return {row.row_number: row.row_status for row in response.rows}


# --- upload ---


# --- confirm ---


# --- revert ---


def test_revert_removes_the_operations_and_unlinks_the_rows(
    service: ImportService,
    operations: MagicMock,
    import_repo: MagicMock,
    session: MagicMock,
) -> None:
    rows = [_stored_row(1, "ok")]
    rows[0].operation_id = 101
    batch = _batch(status="committed", rows=rows)
    import_repo.get_owned.return_value = batch

    service.revert(9, PORTFOLIO_ID, OWNER_ID)

    operations.revert_import_batch_core.assert_called_once_with(
        9, PORTFOLIO_ID, OWNER_ID
    )
    # The batch (its file and rows) goes with the operations.
    import_repo.delete.assert_called_once_with(batch)
    session.commit.assert_called_once()


def test_revert_of_edited_operations_is_refused_and_nothing_changes(
    service: ImportService,
    operations: MagicMock,
    import_repo: MagicMock,
    session: MagicMock,
) -> None:
    batch = _batch(status="committed", rows=[_stored_row(1, "ok")])
    import_repo.get_owned.return_value = batch
    operations.revert_import_batch_core.side_effect = ImportBatchHasEditsError([101])

    with pytest.raises(ImportBatchHasEditsError) as exc_info:
        service.revert(9, PORTFOLIO_ID, OWNER_ID)

    assert exc_info.value.operation_ids == [101]
    assert batch.status == "committed"
    session.rollback.assert_called_once()


def test_revert_needs_a_committed_batch(
    service: ImportService, import_repo: MagicMock
) -> None:
    import_repo.get_owned.return_value = _batch(status="draft")

    with pytest.raises(ImportBatchStateInvalidError):
        service.revert(9, PORTFOLIO_ID, OWNER_ID)


# --- reconciliation report ---


def _expecting(**expectations: Any) -> SimpleNamespace:
    payload = {
        "expectations": {
            "open_positions": {},
            "cash_total": None,
            "closed_profit": None,
            **expectations,
        }
    }
    return _batch(rows=[_stored_row(1, "ok")], payload=payload)


def _report(service: ImportService, import_repo: MagicMock, batch: Any) -> Any:
    import_repo.get_owned.return_value = batch
    return service.get_detail(9, PORTFOLIO_ID, OWNER_ID).reconciliation


def test_report_matches_when_cash_and_positions_agree_with_the_file(
    service: ImportService, operations: MagicMock, import_repo: MagicMock
) -> None:
    operations.preview_state.return_value = LedgerState(
        cash_balance=D("4300.40"),
        positions=(PositionState(DNP.id, D("6"), D("40"), D("1")),),
    )
    batch = _expecting(cash_total="4300.40", open_positions={"DNP.PL": "6"})

    report = _report(service, import_repo, batch)

    assert report.matched is True
    assert report.differences == []
    # A draft is previewed with its `ok` rows applied; nothing is stored.
    assert len(operations.preview_state.call_args.args[2]) == 1


def test_report_lists_every_difference(
    service: ImportService, operations: MagicMock, import_repo: MagicMock
) -> None:
    operations.preview_state.return_value = LedgerState(
        cash_balance=D("4000"),
        positions=(PositionState(DNP.id, D("5"), D("40"), D("1")),),
    )
    batch = _expecting(
        cash_total="4300.40", open_positions={"DNP.PL": "6", "NOPE.PL": "1"}
    )

    report = _report(service, import_repo, batch)

    assert report.matched is False
    assert {d.field: (d.expected, d.actual) for d in report.differences} == {
        "cash_balance": (D("4300.40"), D("4000")),
        "position:DNP.PL": (D("6"), D("5")),
        "position:NOPE.PL": (D("1"), None),
    }


def test_report_flags_a_position_the_file_does_not_have(
    service: ImportService, operations: MagicMock, import_repo: MagicMock
) -> None:
    operations.preview_state.return_value = LedgerState(
        positions=(PositionState(DNP.id, D("3"), D("40"), D("1")),)
    )

    report = _report(service, import_repo, _expecting())

    assert [(d.field, d.expected, d.actual) for d in report.differences] == [
        ("position:DNP.WA", D("0"), D("3"))
    ]


def test_report_of_a_committed_batch_reads_the_portfolio_as_it_is(
    service: ImportService, operations: MagicMock, import_repo: MagicMock
) -> None:
    batch = _expecting()
    batch.status = "committed"

    _report(service, import_repo, batch)

    assert operations.preview_state.call_args.args[2] == []


def test_report_carries_the_ledgers_refusal_instead_of_failing(
    service: ImportService, operations: MagicMock, import_repo: MagicMock
) -> None:
    operations.preview_state.side_effect = OperationRejectedError(
        "Insufficient cash", "INSUFFICIENT_CASH"
    )

    report = _report(service, import_repo, _expecting(cash_total="1"))

    assert (report.matched, report.ledger_error) == (False, "Insufficient cash")


# --- mapping helpers ---


@pytest.mark.parametrize(
    ("raw", "hint", "expected"),
    [
        ("DNP.PL", "PL", "DNP.WA"),
        ("dnp.pl", "PL", "dnp.WA"),
        ("AAPL.US", "US", "AAPL"),
        ("SAP.DE", "DE", "SAP.DE"),
        ("DNP", None, "DNP"),
    ],
)
def test_source_tickers_map_to_the_apps_exchange_suffix(
    raw: str, hint: str | None, expected: str
) -> None:
    assert app_ticker(raw, hint) == expected


def test_the_dedup_key_depends_on_what_makes_an_operation_the_same() -> None:
    base = _buy(1)

    assert dedup_key(base) == dedup_key(_buy(2, external_ref="other"))
    assert dedup_key(base) != dedup_key(_buy(1, quantity=D("11")))
    assert dedup_key(base) != dedup_key(
        _buy(1, operation_date=datetime(2026, 1, 11, tzinfo=UTC))
    )
    # 84 and 84.000 are the same quantity.
    assert dedup_key(_buy(1, quantity=D("84"))) == dedup_key(
        _buy(1, quantity=D("84.000"))
    )


# --- skipped rows, dividends, foreign prices ---


def test_a_domestic_trade_keeps_rate_one_despite_a_cent_of_rounding() -> None:
    assert derived_fx_rate(_buy(1, amount=D("400.01"))) == D("1")
    assert derived_fx_rate(_row(1, "deposit")) == D("1")


def test_cash_may_differ_by_a_cent_per_trade_in_the_report(
    service: ImportService, operations: MagicMock, import_repo: MagicMock
) -> None:
    operations.preview_state.return_value = LedgerState(cash_balance=D("100.03"))
    batch = _expecting(cash_total="100.00")
    batch.rows = [
        _stored_row(n, "ok", operation_type=kind)
        for n, kind in ((1, "buy"), (2, "buy"), (3, "sell"))
    ]

    report = _report(service, import_repo, batch)

    assert report.matched is True  # 3 cents off, 3 trades
    operations.preview_state.return_value = LedgerState(cash_balance=D("100.04"))
    assert _report(service, import_repo, batch).matched is False


# --- preview: nothing is stored ---


def test_preview_classifies_every_row_and_stores_nothing(
    service: ImportService,
    parser: FakeParser,
    operations: MagicMock,
    assets: MagicMock,
    import_repo: MagicMock,
    session: MagicMock,
) -> None:
    parser.result = ParseResult(
        rows=[
            _row(1, "deposit"),
            _buy(2),
            _buy(3, ticker="NOPE.PL"),
            _row(4, "withdrawal", external_ref="fake:known"),
            _row(5, "interest", amount=D("0")),
            _row(6, "mystery"),
        ],
        issues=[ParseIssue(7, "Unreadable comment", {"Type": "Stock sell"})],
    )
    operations.existing_external_refs.return_value = {"fake:known"}

    response = _preview(service)

    assert [(r.row_number, r.row_status) for r in response.rows] == [
        (1, "ok"),
        (2, "ok"),
        (3, "ok"),  # an unknown ticker: the asset is created on import
        (4, "duplicate"),
        (5, "skip"),
        (6, "unrecognized"),
        (7, "unrecognized"),
    ]
    assert response.rows[1].asset_id == DNP.id
    assert "will be created" in response.rows[2].message
    assert all(r.id is None and r.operation_id is None for r in response.rows)
    assert response.existing_batch_id is None
    # The source's `.PL` ticker is looked up as the app's `.WA` one.
    assets.find_by_ticker.assert_any_call("DNP.WA")
    # Nothing was stored: no batch, no operation, no asset, no transaction.
    import_repo.create.assert_not_called()
    import_repo.delete.assert_not_called()
    operations.record_many_core.assert_not_called()
    assets.get_or_create_by_ticker.assert_not_called()
    session.commit.assert_not_called()
    session.add.assert_not_called()


def test_a_row_the_file_repeats_is_a_duplicate_of_its_first(
    service: ImportService, parser: FakeParser
) -> None:
    # The same source id twice in one file: only the first row is recorded, or the
    # unique index on the portfolio's source ids refuses the whole commit.
    parser.result = ParseResult(
        rows=[
            _row(1, "deposit"),
            _buy(2, external_ref="fake:trade"),
            _buy(3, external_ref="fake:trade"),
            _row(4, "interest", amount=D("0"), external_ref="fake:zero"),
            _row(5, "interest", external_ref="fake:zero"),
        ]
    )

    response = _preview(service)

    assert _statuses(response) == {
        1: "ok",
        2: "ok",
        3: "duplicate",
        4: "skip",
        5: "ok",  # a skipped row records nothing, so it shadows nothing
    }
    assert response.rows[2].message == "Repeated in this file"
    assert response.rows[2].asset_id is None


def test_confirm_records_a_repeated_row_once(
    service: ImportService, parser: FakeParser, operations: MagicMock
) -> None:
    parser.result = ParseResult(
        rows=[_buy(1, external_ref="fake:trade"), _buy(2, external_ref="fake:trade")]
    )
    operations.record_many_core.return_value = [SimpleNamespace(id=101)]

    _upload(service)

    [drafts] = [call.args[0] for call in operations.record_many_core.call_args_list]
    assert [draft.external_ref for draft in drafts] == ["fake:trade"]


def test_preview_carries_the_report_of_the_file(
    service: ImportService, parser: FakeParser, operations: MagicMock
) -> None:
    parser.result = ParseResult(
        rows=[_row(1)],
        expectations=ImportExpectations(
            open_positions={"DNP.PL": D("6")}, cash_total=D("100.00")
        ),
    )
    operations.preview_state.return_value = LedgerState(cash_balance=D("100"))

    report = _preview(service).reconciliation

    assert [(d.field, d.expected, d.actual) for d in report.differences] == [
        ("position:DNP.PL", D("6"), D("0"))
    ]
    # A preview is replayed with the rows that would be recorded.
    assert [d.row_number for d in operations.preview_state.call_args.args[2]] == [1]


def test_preview_does_not_flag_positions_when_the_file_does_not_list_them(
    service: ImportService, parser: FakeParser, operations: MagicMock
) -> None:
    """None is "the file does not say" (a history without tickers), unlike {}."""
    parser.result = ParseResult(
        rows=[_row(1)], expectations=ImportExpectations(open_positions=None)
    )
    held = SimpleNamespace(asset_id=7, quantity=D("5"))
    operations.preview_state.return_value = LedgerState(
        cash_balance=D("100"), positions=[held]
    )

    report = _preview(service).reconciliation

    assert report.matched
    assert report.differences == []


def test_preview_says_when_the_file_was_imported_before(
    service: ImportService, parser: FakeParser, import_repo: MagicMock
) -> None:
    parser.result = ParseResult(rows=[_row(1)])
    import_repo.find_by_sha256.return_value = _batch(id=5, status="committed")

    assert _preview(service).existing_batch_id == 5
    assert _preview(service).existing_batch_portfolio_id == PORTFOLIO_ID

    import_repo.find_by_sha256.return_value = _batch(id=6, status="reverted")
    preview = _preview(service)
    assert preview.existing_batch_id is None
    assert preview.existing_batch_portfolio_id is None


def test_preview_identifies_when_the_file_was_imported_in_another_portfolio(
    service: ImportService, parser: FakeParser, import_repo: MagicMock
) -> None:
    parser.result = ParseResult(rows=[_row(1)])
    import_repo.find_by_sha256.return_value = _batch(
        id=5, portfolio_id=2, status="committed"
    )

    preview = _preview(service)

    assert preview.existing_batch_id == 5
    assert preview.existing_batch_portfolio_id == 2


def test_a_dividend_without_an_open_position_is_booked_as_income(
    service: ImportService, parser: FakeParser, operations: MagicMock
) -> None:
    dividend = _row(
        3,
        "dividend",
        ticker="DNP.PL",
        exchange_hint="PL",
        amount=D("6"),
        notes="DNP.PL PLN 1.0/ SHR",
    )
    parser.result = ParseResult(rows=[_buy(2), dividend])
    operations.dividends_without_position.return_value = {3}

    response = _preview(service)

    assert [r.row_status for r in response.rows] == ["ok", "ok"]
    row = response.rows[1]
    assert row.asset_id is None
    assert (row.payload["operation_type"], row.payload["ticker"]) == ("interest", None)
    assert row.payload["notes"] == "Dividend DNP.PL: DNP.PL PLN 1.0/ SHR"
    assert "booked as income" in row.message
    drafts = operations.dividends_without_position.call_args.args[2]
    assert [d.row_number for d in drafts] == [2, 3]


def test_without_dividends_the_ledger_is_not_replayed(
    service: ImportService, parser: FakeParser, operations: MagicMock
) -> None:
    parser.result = ParseResult(rows=[_row(1), _buy(2)])

    _preview(service)

    operations.dividends_without_position.assert_not_called()


def test_a_price_in_another_currency_gets_the_rate_from_the_amount(
    service: ImportService, parser: FakeParser, assets: MagicMock
) -> None:
    # 2 x 120 USD booked as 870 PLN -> rate 3.625.
    parser.result = ParseResult(
        rows=[
            _buy(
                1,
                ticker="NVDA.US",
                exchange_hint="US",
                quantity=D("2"),
                price=D("120"),
                amount=D("870"),
            )
        ]
    )

    row = _preview(service).rows[0]

    assert row.row_status == "ok"
    assert row.payload["fx_rate"] == "3.625000000"
    assert "3.6250" in row.message
    assets.find_by_ticker.assert_any_call("NVDA")  # `.US` has no Yahoo suffix


def test_an_archived_asset_blocks_its_row(
    service: ImportService, parser: FakeParser, assets: MagicMock
) -> None:
    assets.find_by_ticker.side_effect = lambda t: SimpleNamespace(
        id=1, ticker=t, archived_at=WHEN
    )
    parser.result = ParseResult(rows=[_buy(1)])

    row = _preview(service).rows[0]

    assert (row.row_status, "archived" in row.message) == ("unrecognized", True)


def test_a_buy_without_a_ticker_is_unrecognized(
    service: ImportService, parser: FakeParser
) -> None:
    parser.result = ParseResult(rows=[_buy(1, ticker=None)])

    assert _preview(service).rows[0].row_status == "unrecognized"


def test_a_buy_with_a_known_isin_is_matched_without_a_ticker(
    service: ImportService, parser: FakeParser, assets: MagicMock
) -> None:
    asset = SimpleNamespace(id=81, archived_at=None)
    assets.find_by_isin.return_value = asset
    parser.result = ParseResult(
        rows=[
            _buy(
                1,
                ticker=None,
                exchange_hint=None,
                isin="PLPZU0000011",
            )
        ]
    )

    row = _preview(service).rows[0]

    assert row.row_status == "ok"
    assert row.asset_id == asset.id
    assert row.payload["isin"] == "PLPZU0000011"
    assets.find_by_isin.assert_called_once_with("PLPZU0000011")
    assets.find_by_ticker.assert_not_called()


def test_a_buy_with_an_unknown_isin_is_unresolved(
    service: ImportService, parser: FakeParser, assets: MagicMock
) -> None:
    parser.result = ParseResult(
        rows=[_buy(1, ticker=None, exchange_hint=None, isin="PL0000000000")]
    )

    row = _preview(service).rows[0]

    assert row.row_status == "unrecognized"
    assert "ISIN" in row.message
    assert row.asset_id is None
    assets.find_by_isin.assert_called_once_with("PL0000000000")
    assets.find_by_ticker.assert_not_called()
    with pytest.raises(ImportUnresolvedRowsError) as exc_info:
        _upload(service)
    assert exc_info.value.row_numbers == [1]


def test_a_bos_unknown_isin_resolves_to_its_unique_supported_listing(
    import_repo: MagicMock,
    operations: MagicMock,
    assets: MagicMock,
    portfolios: MagicMock,
    parser: FakeParser,
) -> None:
    parser.parser_id = "bos"
    query = SecurityReferenceQuery("US67066G1040", "USD")
    provider = FakeSecurityReferenceProvider(
        {
            query: (
                SecurityListing(
                    ticker="NVDA",
                    name="NVIDIA Corporation",
                    exchange_code="UW",
                    security_type="Common Stock",
                ),
                SecurityListing(
                    ticker="NVDA",
                    name="NVIDIA Corporation",
                    exchange_code="LN",
                    security_type="Common Stock",
                ),
            )
        }
    )
    parser.result = ParseResult(
        rows=[
            _buy(
                1,
                ticker=None,
                exchange_hint=None,
                isin=query.isin,
                price_currency=query.currency,
            )
        ]
    )
    service = ImportService(
        import_repo, operations, assets, portfolios, [parser], provider
    )

    row = _preview(service).rows[0]

    assert row.row_status == "ok"
    assert "will be created" in row.message
    assert (row.payload["ticker"], row.payload["exchange_hint"]) == ("NVDA", "US")
    assert row.payload["security_reference"] == {
        "name": "NVIDIA Corporation",
        "currency": "USD",
        "exchange": "NASDAQ",
        "mic": "XNAS",
        "country": "US",
        "asset_type": "stock",
    }
    assert provider.queries == [query]
    assets.find_by_ticker.assert_any_call("NVDA")


def test_a_bos_unknown_isin_reuses_existing_ticker_without_isin(
    import_repo: MagicMock,
    operations: MagicMock,
    assets: MagicMock,
    portfolios: MagicMock,
    parser: FakeParser,
) -> None:
    parser.parser_id = "bos"
    query = SecurityReferenceQuery("US02079K3059", "USD")
    existing_asset = SimpleNamespace(
        id=82,
        ticker="GOOGL",
        isin=None,
        archived_at=None,
    )
    assets.find_by_ticker.side_effect = lambda ticker: (
        existing_asset if ticker == "GOOGL" else None
    )
    provider = FakeSecurityReferenceProvider(
        {
            query: (
                SecurityListing("GOOGL", "Alphabet Inc. Class A", "UW", "Common Stock"),
            )
        }
    )
    parser.result = ParseResult(
        rows=[
            _buy(
                1,
                ticker=None,
                exchange_hint=None,
                isin=query.isin,
                price_currency=query.currency,
            )
        ]
    )
    service = ImportService(
        import_repo, operations, assets, portfolios, [parser], provider
    )

    row = _preview(service).rows[0]

    assert row.row_status == "ok"
    assert row.asset_id == existing_asset.id


def test_a_bos_unknown_isin_rejects_existing_ticker_with_another_isin(
    import_repo: MagicMock,
    operations: MagicMock,
    assets: MagicMock,
    portfolios: MagicMock,
    parser: FakeParser,
) -> None:
    parser.parser_id = "bos"
    query = SecurityReferenceQuery("US02079K3059", "USD")
    existing_asset = SimpleNamespace(
        id=83,
        ticker="GOOGL",
        isin="US0000000000",
        archived_at=None,
    )
    assets.find_by_ticker.side_effect = lambda ticker: (
        existing_asset if ticker == "GOOGL" else None
    )
    provider = FakeSecurityReferenceProvider(
        {
            query: (
                SecurityListing("GOOGL", "Alphabet Inc. Class A", "UW", "Common Stock"),
            )
        }
    )
    parser.result = ParseResult(
        rows=[
            _buy(
                1,
                ticker=None,
                exchange_hint=None,
                isin=query.isin,
                price_currency=query.currency,
            )
        ]
    )
    service = ImportService(
        import_repo, operations, assets, portfolios, [parser], provider
    )

    row = _preview(service).rows[0]

    assert row.row_status == "unrecognized"
    assert "US0000000000" in row.message
    assert query.isin in row.message


def test_bos_uses_the_known_london_listing_for_a_multi_exchange_isin(
    import_repo: MagicMock,
    operations: MagicMock,
    assets: MagicMock,
    portfolios: MagicMock,
    parser: FakeParser,
) -> None:
    parser.parser_id = "bos"
    query = SecurityReferenceQuery("LU1135865084", "USD")
    provider = FakeSecurityReferenceProvider(
        {
            query: (
                SecurityListing("SP5C", "Amundi Core S&P 500", "LN", "ETP"),
                SecurityListing("SP5C", "Amundi Core S&P 500", "SE", "ETP"),
            )
        }
    )
    parser.result = ParseResult(
        rows=[
            _buy(
                1,
                ticker=None,
                exchange_hint=None,
                isin=query.isin,
                price_currency=query.currency,
            )
        ]
    )
    service = ImportService(
        import_repo, operations, assets, portfolios, [parser], provider
    )

    row = _preview(service).rows[0]

    assert row.row_status == "ok"
    assert (row.payload["ticker"], row.payload["exchange_hint"]) == ("SP5C.L", "L")
    assert row.payload["security_reference"]["exchange"] == "London Stock Exchange"
    assert row.payload["security_reference"]["asset_type"] == "etf"


def test_bos_does_not_preview_two_isins_as_one_new_ticker(
    import_repo: MagicMock,
    operations: MagicMock,
    assets: MagicMock,
    portfolios: MagicMock,
    parser: FakeParser,
) -> None:
    parser.parser_id = "bos"
    first = SecurityReferenceQuery("US67066G1040", "USD")
    second = SecurityReferenceQuery("US02079K3059", "USD")
    listing = SecurityListing("NVDA", "NVIDIA Corporation", "UW", "Common Stock")
    provider = FakeSecurityReferenceProvider({first: (listing,), second: (listing,)})
    parser.result = ParseResult(
        rows=[
            _buy(
                1,
                ticker=None,
                exchange_hint=None,
                isin=first.isin,
                price_currency="USD",
            ),
            _buy(
                2,
                ticker=None,
                exchange_hint=None,
                isin=second.isin,
                price_currency="USD",
            ),
        ]
    )
    service = ImportService(
        import_repo, operations, assets, portfolios, [parser], provider
    )

    rows = _preview(service).rows

    assert [row.row_status for row in rows] == ["ok", "unrecognized"]
    assert "maps to multiple ISINs" in rows[1].message


def test_bos_dividend_without_isin_is_not_a_second_isin_of_its_ticker(
    import_repo: MagicMock,
    operations: MagicMock,
    assets: MagicMock,
    portfolios: MagicMock,
    parser: FakeParser,
) -> None:
    """A BOŚ dividend names only the ticker, the trades of the same share carry
    the ISIN: into an empty database both must still import (the asset is new)."""
    parser.parser_id = "bos"
    query = SecurityReferenceQuery("US67066G1040", "USD")
    listing = SecurityListing("NVDA", "NVIDIA Corporation", "UW", "Common Stock")
    provider = FakeSecurityReferenceProvider({query: (listing,)})
    parser.result = ParseResult(
        rows=[
            # The export lists the newest operation first: dividends on both sides.
            _row(1, "dividend", ticker="NVDA", exchange_hint=None, amount=D("5")),
            _buy(
                2,
                ticker=None,
                exchange_hint=None,
                isin=query.isin,
                price_currency="USD",
            ),
            _row(3, "dividend", ticker="NVDA", exchange_hint=None, amount=D("5")),
        ]
    )
    service = ImportService(
        import_repo, operations, assets, portfolios, [parser], provider
    )

    rows = _preview(service).rows

    assert [row.row_status for row in rows] == ["ok", "ok", "ok"]


def test_confirm_creates_the_resolved_asset_with_broker_currency_and_isin(
    import_repo: MagicMock,
    operations: MagicMock,
    assets: MagicMock,
    portfolios: MagicMock,
    parser: FakeParser,
) -> None:
    import_repo.find_by_sha256.return_value = None

    def create(**values: Any) -> SimpleNamespace:
        batch = _create_batch(**values)
        import_repo.get_owned.return_value = batch
        return batch

    import_repo.create.side_effect = create
    import_repo.update.side_effect = lambda entity: entity
    parser.parser_id = "bos"
    query = SecurityReferenceQuery("US67066G1040", "USD")
    provider = FakeSecurityReferenceProvider(
        {
            query: (
                SecurityListing(
                    ticker="NVDA",
                    name="NVIDIA Corporation",
                    exchange_code="UW",
                    security_type="Common Stock",
                ),
            )
        }
    )
    portfolios.get_owned.return_value = SimpleNamespace(
        id=1, base_currency_id=3, start_date=None
    )
    assets.get_or_create_from_reference.return_value = SimpleNamespace(
        id=88, archived_at=None
    )
    parser.result = ParseResult(
        rows=[
            _buy(
                1,
                ticker=None,
                exchange_hint=None,
                isin=query.isin,
                price_currency=query.currency,
            )
        ]
    )
    operations.record_many_core.return_value = [SimpleNamespace(id=101)]
    service = ImportService(
        import_repo, operations, assets, portfolios, [parser], provider
    )

    _upload(service)

    assets.get_or_create_from_reference.assert_called_once_with(
        "NVDA",
        isin="US67066G1040",
        asset_class_name="Stock",
        reference=ResolvedSecurityReference(
            name="NVIDIA Corporation",
            currency="USD",
            exchange="NASDAQ",
            mic="XNAS",
            country="US",
            asset_type="stock",
        ),
    )
    assert operations.record_many_core.call_args.args[0][0].asset_id == 88


def test_confirm_links_resolved_isin_to_existing_ticker_asset_without_isin(
    import_repo: MagicMock,
    operations: MagicMock,
    assets: MagicMock,
    portfolios: MagicMock,
    parser: FakeParser,
) -> None:
    import_repo.find_by_sha256.return_value = None

    def create(**values: Any) -> SimpleNamespace:
        batch = _create_batch(**values)
        import_repo.get_owned.return_value = batch
        return batch

    import_repo.create.side_effect = create
    import_repo.update.side_effect = lambda entity: entity
    parser.parser_id = "bos"
    query = SecurityReferenceQuery("US02079K3059", "USD")
    existing_asset = SimpleNamespace(
        id=82,
        ticker="GOOGL",
        isin=None,
        archived_at=None,
    )
    assets.find_by_ticker.side_effect = lambda ticker: (
        existing_asset if ticker == "GOOGL" else None
    )
    assets.get_or_create_from_reference.return_value = existing_asset
    provider = FakeSecurityReferenceProvider(
        {
            query: (
                SecurityListing("GOOGL", "Alphabet Inc. Class A", "UW", "Common Stock"),
            )
        }
    )
    portfolios.get_owned.return_value = SimpleNamespace(
        id=1, base_currency_id=3, start_date=None
    )
    parser.result = ParseResult(
        rows=[
            _buy(
                1,
                ticker=None,
                exchange_hint=None,
                isin=query.isin,
                price_currency=query.currency,
            )
        ]
    )
    operations.record_many_core.return_value = [SimpleNamespace(id=101)]
    service = ImportService(
        import_repo, operations, assets, portfolios, [parser], provider
    )

    _upload(service)

    assets.get_or_create_from_reference.assert_called_once_with(
        "GOOGL",
        isin=query.isin,
        asset_class_name="Stock",
        reference=ResolvedSecurityReference(
            name="Alphabet Inc. Class A",
            currency="USD",
            exchange="NASDAQ",
            mic="XNAS",
            country="US",
            asset_type="stock",
        ),
    )
    assert (
        operations.record_many_core.call_args.args[0][0].asset_id == existing_asset.id
    )


def test_a_bos_ambiguous_isin_does_not_guess_a_listing(
    import_repo: MagicMock,
    operations: MagicMock,
    assets: MagicMock,
    portfolios: MagicMock,
    parser: FakeParser,
) -> None:
    parser.parser_id = "bos"
    query = SecurityReferenceQuery("LU0000000000", "USD")
    provider = FakeSecurityReferenceProvider(
        {
            query: (
                SecurityListing("FUND", "Example Fund", "LN", "ETP"),
                SecurityListing("FUND", "Example Fund", "SE", "ETP"),
            )
        }
    )
    parser.result = ParseResult(
        rows=[
            _buy(
                1,
                ticker=None,
                exchange_hint=None,
                isin=query.isin,
                price_currency=query.currency,
            )
        ]
    )
    service = ImportService(
        import_repo, operations, assets, portfolios, [parser], provider
    )

    row = _preview(service).rows[0]

    assert row.row_status == "unrecognized"
    assert "Multiple Bossa-supported listings" in row.message
    assert "FUND.L" in row.message
    assert "FUND.SW" in row.message
    assert row.payload["ticker"] is None


def test_a_bos_lookup_failure_is_visible_and_retryable(
    import_repo: MagicMock,
    operations: MagicMock,
    assets: MagicMock,
    portfolios: MagicMock,
    parser: FakeParser,
) -> None:
    parser.parser_id = "bos"
    query = SecurityReferenceQuery("US67066G1040", "USD")
    provider = FakeSecurityReferenceProvider({})
    provider.failure = SecurityReferenceUnavailableError()
    parser.result = ParseResult(
        rows=[
            _buy(
                1,
                ticker=None,
                exchange_hint=None,
                isin=query.isin,
                price_currency=query.currency,
            )
        ]
    )
    service = ImportService(
        import_repo, operations, assets, portfolios, [parser], provider
    )

    row = _preview(service).rows[0]

    assert row.row_status == "unrecognized"
    assert "OpenFIGI lookup is unavailable" in row.message


def test_preview_refuses_a_file_over_the_limit(service: ImportService) -> None:
    with pytest.raises(ImportFileTooLargeError) as exc_info:
        service.preview(
            PORTFOLIO_ID, OWNER_ID, "r.fake", b"0" * (MAX_IMPORT_FILE_BYTES + 1)
        )

    assert (exc_info.value.status_code, exc_info.value.code) == (
        413,
        "IMPORT_FILE_TOO_LARGE",
    )


def test_a_file_no_parser_reads_is_422(service: ImportService) -> None:
    with pytest.raises(ImportParserUnknownError) as exc_info:
        _preview(service, "report.csv")

    assert exc_info.value.code == "IMPORT_PARSER_UNKNOWN"


def test_a_parse_error_stores_nothing(
    service: ImportService, parser: FakeParser, import_repo: MagicMock
) -> None:
    def broken(content: bytes) -> ParseResult:
        raise ImportParseError("bad file")

    parser.parse = broken  # type: ignore[method-assign]

    with pytest.raises(ImportParseError):
        _upload(service)

    import_repo.create.assert_not_called()


def test_a_new_source_needs_no_change_in_the_service(
    import_repo: MagicMock,
    operations: MagicMock,
    assets: MagicMock,
    portfolios: MagicMock,
) -> None:
    """AC-15: the registry alone decides which parser reads a file."""
    import_repo.find_by_sha256.return_value = None
    bank_a = FakeParser("bank_a", ".a", ParseResult(rows=[_row(1)]))
    bank_b = FakeParser("bank_b", ".b", ParseResult(rows=[_row(1)]))
    service = ImportService(
        import_repo, operations, assets, portfolios, [bank_a, bank_b]
    )

    response = service.preview(PORTFOLIO_ID, OWNER_ID, "x.b", b"content")

    assert (bank_a.parsed, bank_b.parsed) == ([], [b"content"])
    assert response.parser_id == "bank_b"


def test_the_portfolio_is_the_owners(
    service: ImportService, portfolios: MagicMock, import_repo: MagicMock
) -> None:
    portfolios.get_owned.side_effect = ImportBatchNotFoundError  # any 404

    with pytest.raises(ImportBatchNotFoundError):
        _preview(service)
    with pytest.raises(ImportBatchNotFoundError):
        _upload(service)

    portfolios.get_owned.assert_called_with(PORTFOLIO_ID, OWNER_ID)
    import_repo.create.assert_not_called()


# --- confirm: the first time anything is stored ---


def test_confirm_stores_the_batch_and_records_the_ok_rows_in_one_transaction(
    service: ImportService,
    parser: FakeParser,
    operations: MagicMock,
    import_repo: MagicMock,
    session: MagicMock,
) -> None:
    parser.result = ParseResult(
        rows=[
            _row(1),
            _buy(2),
            _row(3, external_ref="fake:known"),
            _row(4, amount=D("0")),
        ]
    )
    operations.existing_external_refs.return_value = {"fake:known"}
    operations.record_many_core.return_value = [
        SimpleNamespace(id=101),
        SimpleNamespace(id=102),
    ]

    response = _upload(service)

    kwargs = import_repo.create.call_args.kwargs
    assert (kwargs["status"], kwargs["parser_id"], kwargs["file"]) == (
        "committed",
        "fake",
        b"content",
    )
    drafts = operations.record_many_core.call_args.args[0]
    assert [d.row_number for d in drafts] == [1, 2]
    assert operations.record_many_core.call_args.args[1:] == (PORTFOLIO_ID, OWNER_ID, 9)
    assert [(r.row_number, r.operation_id) for r in response.rows] == [
        (1, 101),
        (2, 102),
        (3, None),
        (4, None),
    ]
    assert response.status == "committed"
    session.commit.assert_called_once()


def test_confirm_refuses_unresolved_rows_and_stores_nothing(
    service: ImportService,
    parser: FakeParser,
    operations: MagicMock,
    import_repo: MagicMock,
) -> None:
    parser.result = ParseResult(
        rows=[_row(1), _row(2, "mystery")],
        issues=[ParseIssue(3, "Unreadable", {})],
    )

    with pytest.raises(ImportUnresolvedRowsError) as exc_info:
        _upload(service)

    assert exc_info.value.row_numbers == [2, 3]
    assert exc_info.value.status_code == 409
    import_repo.create.assert_not_called()
    operations.record_many_core.assert_not_called()


def test_the_same_file_again_returns_its_batch_without_parsing(
    service: ImportService, parser: FakeParser, import_repo: MagicMock
) -> None:
    import_repo.find_by_sha256.return_value = _batch(
        status="committed", rows=[_stored_row(1)]
    )

    response = _upload(service)

    assert response.id == 9
    assert parser.parsed == [b"content"]  # parsed to validate, never stored again
    import_repo.create.assert_not_called()


def test_the_same_file_in_another_portfolio_is_a_conflict(
    service: ImportService, import_repo: MagicMock
) -> None:
    import_repo.find_by_sha256.return_value = _batch(portfolio_id=2, status="committed")

    with pytest.raises(ImportAlreadyUploadedError):
        _upload(service)


def test_a_reverted_import_of_the_file_is_replaced(
    service: ImportService,
    parser: FakeParser,
    operations: MagicMock,
    import_repo: MagicMock,
) -> None:
    reverted = _batch(status="reverted")
    import_repo.find_by_sha256.return_value = reverted
    parser.result = ParseResult(rows=[_row(1)])
    operations.record_many_core.return_value = [SimpleNamespace(id=101)]

    response = _upload(service)

    import_repo.delete.assert_called_once_with(reverted)
    assert response.status == "committed"


def test_confirm_creates_missing_assets_with_the_files_class(
    service: ImportService,
    parser: FakeParser,
    operations: MagicMock,
    assets: MagicMock,
    portfolios: MagicMock,
) -> None:
    portfolios.get_owned.return_value = SimpleNamespace(
        id=1, base_currency_id=3, start_date=None
    )
    created = SimpleNamespace(id=77, archived_at=None)
    assets.get_or_create_by_ticker.return_value = created
    parser.result = ParseResult(
        rows=[
            _buy(1, ticker="NEW.PL", asset_class="ETF"),
            _buy(2, ticker="NEW.PL", asset_class="ETF"),
        ]
    )
    operations.record_many_core.return_value = [
        SimpleNamespace(id=101),
        SimpleNamespace(id=102),
    ]

    _upload(service)

    # Once per ticker, in the class of the file, quoted in the portfolio's
    # currency when the provider has no quote.
    assets.get_or_create_by_ticker.assert_called_once_with(
        "NEW.WA", asset_class_name="ETF", fallback_currency_id=3
    )
    drafts = operations.record_many_core.call_args.args[0]
    assert [d.asset_id for d in drafts] == [77, 77]


def test_confirm_refuses_an_asset_that_turns_out_archived(
    service: ImportService,
    parser: FakeParser,
    operations: MagicMock,
    assets: MagicMock,
    portfolios: MagicMock,
    session: MagicMock,
) -> None:
    portfolios.get_owned.return_value = SimpleNamespace(
        id=1, base_currency_id=3, start_date=None
    )
    assets.get_or_create_by_ticker.return_value = SimpleNamespace(
        id=77, archived_at=WHEN
    )
    parser.result = ParseResult(rows=[_buy(1, ticker="NEW.PL")])

    with pytest.raises(ImportUnresolvedRowsError):
        _upload(service)

    operations.record_many_core.assert_not_called()
    session.rollback.assert_called_once()


def test_a_ledger_rejection_rolls_everything_back(
    service: ImportService,
    parser: FakeParser,
    operations: MagicMock,
    session: MagicMock,
) -> None:
    parser.result = ParseResult(rows=[_row(1)])
    operations.record_many_core.side_effect = ImportCommitRejectedError(
        1, "Insufficient cash", "INSUFFICIENT_CASH"
    )

    with pytest.raises(ImportCommitRejectedError) as exc_info:
        _upload(service)

    assert exc_info.value.row_number == 1
    session.rollback.assert_called_once()
    session.commit.assert_not_called()


def test_a_unique_race_on_the_source_id_is_a_409(
    service: ImportService, parser: FakeParser, operations: MagicMock
) -> None:
    parser.result = ParseResult(rows=[_row(1)])
    operations.record_many_core.side_effect = IntegrityError("x", {}, Exception())

    with pytest.raises(ConcurrentChangeError):
        _upload(service)


def test_a_split_row_is_recorded_though_it_moves_no_cash(
    service: ImportService,
    parser: FakeParser,
    operations: MagicMock,
) -> None:
    split = _row(
        3,
        "split",
        ticker="DNP.PL",
        exchange_hint="PL",
        amount=D("0"),
        ratio=D("10.000000"),
        notes="Split 10:1 (XTB transfer)",
    )
    parser.result = ParseResult(rows=[_buy(2), split])
    operations.record_many_core.return_value = [
        SimpleNamespace(id=101),
        SimpleNamespace(id=102),
    ]

    response = _upload(service)

    assert _statuses(response) == {2: "ok", 3: "ok"}
    row = next(r for r in response.rows if r.row_number == 3)
    assert row.message and "Split 10:1" in row.message
    drafts = operations.record_many_core.call_args.args[0]
    assert [(d.operation_type, d.ratio) for d in drafts] == [
        ("buy", None),
        ("split", D("10.000000")),
    ]


# --- a portfolio with a start date: skipped history and the opening balance ---

START = date(2026, 1, 10)
BOUNDARY = datetime(2026, 1, 9, 23, tzinfo=UTC)
DEPOSIT_REF = "opening:2026-01-10:cash"
BUY_REF = "opening:2026-01-10:DNP.WA:1"


def _day(day: int) -> datetime:
    return datetime(2026, 1, day, tzinfo=UTC)


def _before_the_start() -> list[ParsedRow]:
    """Cash 1000, then 10 shares at 40: what is left is 600 cash and the 10 shares."""
    return [
        _row(1, "deposit", operation_date=_day(5), amount=D("1000")),
        _buy(2, operation_date=_day(6)),
    ]


def _after_the_start() -> list[ParsedRow]:
    return [
        _row(3, "interest", operation_date=_day(12), amount=D("5")),
        _buy(4, operation_date=_day(12), quantity=D("5"), amount=D("200")),
    ]


@pytest.fixture
def started(portfolios: MagicMock, operations: MagicMock) -> OperationService:
    """The portfolio has a start date; the ledger the importer asks is the real one."""
    portfolios.get_owned.return_value = SimpleNamespace(
        id=1, base_currency_id=3, start_date=START
    )
    operation_repo = MagicMock()
    operation_repo.list_by_portfolio.return_value = []
    ledger = OperationService(
        MagicMock(),
        MagicMock(),
        operation_repo,
        MagicMock(),
        PortfolioLedger(),
        MagicMock(),
    )
    operations.replay_state.side_effect = ledger.replay_state
    operations.dividends_without_position.side_effect = (
        ledger.dividends_without_position
    )
    operations.preview_state.side_effect = ledger.preview_state
    return ledger


def _rows(response: Any) -> dict[int, Any]:
    return {row.row_number: row for row in response.rows}


def _stored_opening(**overrides: Any) -> list[SimpleNamespace]:
    deposit = {
        "external_ref": DEPOSIT_REF,
        "amount": D("1000.00"),
        "quantity": D("0"),
        "price": D("0"),
        "fx_rate": D("1"),
    }
    buy = {
        "external_ref": BUY_REF,
        "amount": D("400.00"),
        "quantity": D("10"),
        "price": D("40"),
        "fx_rate": D("1"),
    }
    return [SimpleNamespace(**{**deposit, **overrides}), SimpleNamespace(**buy)]


def test_rows_before_the_start_are_skipped_with_a_reason(
    service: ImportService, parser: FakeParser, started: OperationService
) -> None:
    parser.result = ParseResult(rows=[*_before_the_start(), *_after_the_start()])

    response = _preview(service)

    assert _statuses(response) == {
        -2: "ok",
        -1: "ok",
        1: "skip",
        2: "skip",
        3: "ok",
        4: "ok",
    }
    rows = _rows(response)
    for number in (1, 2):
        assert rows[number].payload["skip_reason"] == "before_start_date"
        assert rows[number].message.startswith("Before the portfolio start date")
        assert rows[number].asset_id is None
    assert "skip_reason" not in rows[3].payload
    deposit, buy = rows[-2].payload, rows[-1].payload
    assert (deposit["operation_type"], D(deposit["amount"])) == ("deposit", D("1000"))
    assert deposit["external_ref"] == DEPOSIT_REF
    assert buy["external_ref"] == BUY_REF
    assert (D(buy["quantity"]), D(buy["price"]), D(buy["fx_rate"])) == (
        D("10"),
        D("40"),
        D("1"),
    )
    assert (buy["ticker"], buy["exchange_hint"]) == ("DNP.PL", "PL")
    assert rows[-1].asset_id == DNP.id


def test_a_bos_history_before_the_start_is_replayed_oldest_first(
    service: ImportService, parser: FakeParser, started: OperationService
) -> None:
    """The export lists the newest operation first, so within a day the purchase
    stands above the deposit that paid for it; the opening balance must replay
    them the way the ledger does, not in file order."""
    parser.parser_id = "bos"
    parser.result = ParseResult(
        rows=[
            _buy(1, operation_date=_day(6)),
            _row(2, "deposit", operation_date=_day(6), amount=D("1000")),
        ]
    )

    response = _preview(service)

    assert _statuses(response) == {-2: "ok", -1: "ok", 1: "skip", 2: "skip"}
    rows = _rows(response)
    assert D(rows[-2].payload["amount"]) == D("1000")


def test_opening_rows_precede_the_file_rows_in_the_drafts(
    service: ImportService,
    parser: FakeParser,
    operations: MagicMock,
    started: OperationService,
) -> None:
    parser.result = ParseResult(rows=[*_before_the_start(), *_after_the_start()])
    operations.record_many_core.return_value = [SimpleNamespace(id=i) for i in range(4)]

    _upload(service)

    drafts = operations.record_many_core.call_args.args[0]
    assert [d.row_number for d in drafts] == [-2, -1, 3, 4]
    assert drafts[0].operation_type == "deposit"
    assert {d.operation_date for d in drafts[:2]} == {BOUNDARY}
    assert [d.external_ref for d in drafts[:2]] == [DEPOSIT_REF, BUY_REF]
    assert drafts[1].asset_id == DNP.id


def test_opening_payload_keys_match_a_parsed_row(
    service: ImportService, parser: FakeParser, started: OperationService
) -> None:
    parser.result = ParseResult(rows=[*_before_the_start(), *_after_the_start()])

    rows = _rows(_preview(service))

    expected = set(row_payload(_row(1)))
    assert set(rows[-2].payload) - {"skip_reason"} == expected
    assert set(rows[-1].payload) - {"skip_reason"} == expected


def test_isin_trade_is_kept_in_the_opening_balance(
    service: ImportService,
    parser: FakeParser,
    assets: MagicMock,
    started: OperationService,
) -> None:
    asset = SimpleNamespace(id=81, ticker="PZU.WA", archived_at=None)
    assets.find_by_isin.return_value = asset
    parser.result = ParseResult(
        rows=[
            _row(1, "deposit", operation_date=_day(5), amount=D("1000")),
            _buy(
                2,
                ticker=None,
                exchange_hint=None,
                isin="PLPZU0000011",
                operation_date=_day(6),
            ),
        ]
    )

    rows = _rows(_preview(service))

    assert rows[-1].asset_id == asset.id
    assert rows[-1].payload["ticker"] is None
    assert rows[-1].payload["isin"] == "PLPZU0000011"
    assert rows[2].row_status == "skip"


def test_a_parse_issue_still_blocks_the_commit(
    service: ImportService,
    parser: FakeParser,
    operations: MagicMock,
    started: OperationService,
) -> None:
    parser.result = ParseResult(
        rows=[*_before_the_start(), *_after_the_start()],
        issues=[ParseIssue(row_number=9, message="unreadable", raw={"a": "b"})],
    )

    assert _statuses(_preview(service))[9] == "unrecognized"
    with pytest.raises(ImportUnresolvedRowsError) as exc_info:
        _upload(service)

    assert exc_info.value.row_numbers == [9]
    operations.record_many_core.assert_not_called()


def test_unrecognized_row_before_the_start_stays_out_of_the_balance(
    service: ImportService, parser: FakeParser, started: OperationService
) -> None:
    unknown = _row(2, "bogus", operation_date=_day(6), amount=D("77"))
    parser.result = ParseResult(
        rows=[_before_the_start()[0], unknown, _buy(3, operation_date=_day(7))]
    )

    response = _preview(service)

    rows = _rows(response)
    assert rows[2].row_status == "skip"
    assert "was: Unknown operation type" in rows[2].message
    assert D(rows[-2].payload["amount"]) == D("1000")
    assert _statuses(response)[3] == "skip"


def test_a_dividend_after_the_start_sees_the_opening_position(
    service: ImportService, parser: FakeParser, started: OperationService
) -> None:
    dividend = _row(
        5,
        "dividend",
        operation_date=_day(12),
        ticker="DNP.PL",
        exchange_hint="PL",
        amount=D("6"),
    )
    parser.result = ParseResult(rows=[*_before_the_start(), dividend])

    row = _rows(_preview(service))[5]

    assert row.payload["operation_type"] == "dividend"
    assert row.asset_id == DNP.id


def test_a_dividend_of_a_position_closed_before_the_start_is_income(
    service: ImportService, parser: FakeParser, started: OperationService
) -> None:
    sell = _row(
        3,
        "sell",
        operation_date=_day(7),
        ticker="DNP.PL",
        exchange_hint="PL",
        quantity=D("10"),
        price=D("45"),
        amount=D("450"),
    )
    dividend = _row(
        5,
        "dividend",
        operation_date=_day(12),
        ticker="DNP.PL",
        exchange_hint="PL",
        amount=D("6"),
    )
    parser.result = ParseResult(rows=[*_before_the_start(), sell, dividend])

    rows = _rows(_preview(service))

    assert rows[5].payload["operation_type"] == "interest"
    assert D(rows[-1].payload["amount"]) == D("1050")
    assert -2 not in rows


def test_the_history_before_the_start_the_ledger_refuses_is_reported(
    service: ImportService, parser: FakeParser, started: OperationService
) -> None:
    sell = _row(
        1,
        "sell",
        operation_date=_day(5),
        ticker="DNP.PL",
        exchange_hint="PL",
        quantity=D("1"),
        price=D("40"),
        amount=D("40"),
    )
    parser.result = ParseResult(rows=[sell, *_after_the_start()])

    with pytest.raises(OperationRejectedError) as exc_info:
        _preview(service)

    assert exc_info.value.row_number == 1


def test_the_reconciliation_matches_with_the_opening_balance(
    service: ImportService, parser: FakeParser, started: OperationService
) -> None:
    parser.result = ParseResult(
        rows=[*_before_the_start(), *_after_the_start()],
        expectations=ImportExpectations(
            open_positions={"DNP.PL": D("15")}, cash_total=D("405")
        ),
    )

    report = _preview(service).reconciliation

    assert report.matched
    assert report.differences == []
    assert report.ledger_error is None


def test_the_row_at_the_start_instant_is_a_regular_row(
    service: ImportService, parser: FakeParser, started: OperationService
) -> None:
    at_start = _row(3, "interest", operation_date=BOUNDARY, amount=D("5"))
    parser.result = ParseResult(rows=[*_before_the_start(), at_start])

    rows = _rows(_preview(service))

    assert rows[3].row_status == "ok"
    assert "skip_reason" not in rows[3].payload


def test_without_a_start_date_nothing_is_skipped_and_nothing_opened(
    service: ImportService, parser: FakeParser
) -> None:
    parser.result = ParseResult(rows=[*_before_the_start(), *_after_the_start()])

    response = _preview(service)

    assert set(_statuses(response).values()) == {"ok"}
    assert sorted(_statuses(response)) == [1, 2, 3, 4]


def test_a_second_file_extending_the_first_marks_the_opening_duplicate(
    service: ImportService,
    parser: FakeParser,
    operations: MagicMock,
    started: OperationService,
) -> None:
    operations.opening_operations.return_value = _stored_opening()
    parser.result = ParseResult(rows=[*_before_the_start(), *_after_the_start()])

    response = _preview(service)

    rows = _rows(response)
    assert [rows[-2].row_status, rows[-1].row_status] == ["duplicate", "duplicate"]
    assert rows[-2].message == "Already recorded"
    assert _statuses(response)[3] == "ok"
    assert not any(r.row_status == "ok" and r.row_number < 0 for r in response.rows)


def test_a_changed_pre_start_history_warns_and_overwrites_nothing(
    service: ImportService,
    parser: FakeParser,
    operations: MagicMock,
    started: OperationService,
) -> None:
    operations.opening_operations.return_value = _stored_opening(amount=D("900.00"))
    parser.result = ParseResult(rows=[*_before_the_start(), *_after_the_start()])

    rows = _rows(_preview(service))

    assert rows[-2].message == "Opening balance differs from the stored one"
    assert rows[-2].row_status == "duplicate"
    assert rows[-1].row_status == "duplicate"


def test_an_opening_row_the_store_lacks_is_skipped_not_added(
    service: ImportService,
    parser: FakeParser,
    operations: MagicMock,
    started: OperationService,
) -> None:
    operations.opening_operations.return_value = _stored_opening()[:1]
    parser.result = ParseResult(rows=[*_before_the_start(), *_after_the_start()])

    rows = _rows(_preview(service))

    assert rows[-2].row_status == "duplicate"
    assert rows[-1].row_status == "skip"
    assert "already has an opening balance" in rows[-1].message
    assert "skip_reason" not in rows[-1].payload


def test_a_file_with_nothing_before_the_start_opens_nothing_and_does_not_warn(
    service: ImportService,
    parser: FakeParser,
    operations: MagicMock,
    started: OperationService,
) -> None:
    operations.opening_operations.return_value = _stored_opening()
    parser.result = ParseResult(rows=_after_the_start())

    response = _preview(service)

    assert sorted(_statuses(response)) == [3, 4]


def test_bos_import_replays_same_day_rows_in_reverse_source_order(
    service: ImportService,
    parser: FakeParser,
    operations: MagicMock,
) -> None:
    day = datetime(2023, 10, 10, tzinfo=UTC)
    parser.parser_id = "bos"
    parser.result = ParseResult(
        rows=[
            _row(
                111,
                "buy",
                operation_date=day,
                ticker="DNP.PL",
                exchange_hint="PL",
                quantity=D("5"),
                price=D("429.016"),
                amount=D("9826.06"),
            ),
            _row(114, "deposit", operation_date=day, amount=D("1000")),
            _row(115, "deposit", operation_date=day, amount=D("9000")),
        ],
        expectations=ImportExpectations(
            open_positions={"DNP.PL": D("5")},
            cash_total=D("173.94"),
        ),
    )
    operation_repo = MagicMock()
    operation_repo.list_by_portfolio.return_value = []
    ledger_service = OperationService(
        MagicMock(),
        MagicMock(),
        operation_repo,
        MagicMock(),
        PortfolioLedger(),
        MagicMock(),
    )
    operations.preview_state.side_effect = ledger_service.preview_state

    preview = _preview(service)

    assert preview.reconciliation is not None
    assert preview.reconciliation.ledger_error is None
    assert preview.reconciliation.matched

    operations.record_many_core.return_value = [
        SimpleNamespace(id=101),
        SimpleNamespace(id=102),
        SimpleNamespace(id=103),
    ]
    _upload(service)

    drafts = operations.record_many_core.call_args.args[0]
    assert [draft.row_number for draft in drafts] == [115, 114, 111]


def test_confirm_gives_a_dividend_without_isin_the_asset_its_trades_create(
    import_repo: MagicMock,
    operations: MagicMock,
    assets: MagicMock,
    portfolios: MagicMock,
    parser: FakeParser,
) -> None:
    """The preview accepts a BOŚ dividend that names only the ticker; the commit
    must too, and book it on the asset the trades of that ticker create."""
    import_repo.find_by_sha256.return_value = None

    def create(**values: Any) -> SimpleNamespace:
        batch = _create_batch(**values)
        import_repo.get_owned.return_value = batch
        return batch

    import_repo.create.side_effect = create
    import_repo.update.side_effect = lambda entity: entity
    parser.parser_id = "bos"
    query = SecurityReferenceQuery("US67066G1040", "USD")
    provider = FakeSecurityReferenceProvider(
        {query: (SecurityListing("NVDA", "NVIDIA", "UW", "Common Stock"),)}
    )
    portfolios.get_owned.return_value = SimpleNamespace(
        id=1, base_currency_id=3, start_date=None
    )
    assets.get_or_create_from_reference.return_value = SimpleNamespace(
        id=88, archived_at=None
    )
    parser.result = ParseResult(
        rows=[
            # The dividend comes first: it must not create the asset without ISIN.
            _row(1, "dividend", ticker="NVDA", exchange_hint=None, amount=D("5")),
            _buy(
                2,
                ticker=None,
                exchange_hint=None,
                isin=query.isin,
                price_currency=query.currency,
            ),
            _row(3, "dividend", ticker="NVDA", exchange_hint=None, amount=D("5")),
        ]
    )
    operations.record_many_core.return_value = [
        SimpleNamespace(id=101),
        SimpleNamespace(id=102),
        SimpleNamespace(id=103),
    ]
    service = ImportService(
        import_repo, operations, assets, portfolios, [parser], provider
    )

    _upload(service)

    assets.get_or_create_from_reference.assert_called_once()
    assets.get_or_create_by_ticker.assert_not_called()
    drafts = operations.record_many_core.call_args.args[0]
    assert [draft.asset_id for draft in drafts] == [88, 88, 88]
