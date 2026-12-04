"""Importing an XTB report end to end: real HTTP, real database, a synthetic
report built in memory (no bank file). Needs a database migrated to head."""

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.utils import utc_today
from app.infrastructure.tests.xtb_report import (
    COMPLETE_CASH_TOTAL,
    COMPLETE_ROWS,
    COMPLETE_TOTAL_DEPOSITED,
    build_xtb_report,
    cash_row,
    closed_row,
    transfer_out_row,
)
from app.modules.assets import wiring as assets_wiring
from app.modules.assets.models import Asset, AssetClass, Currency
from app.modules.assets.tests.fakes import FakeMarketDataProvider
from app.modules.portfolios import entrypoints
from app.modules.portfolios.models import (
    ImportBatch,
    Operation,
    Portfolio,
    PortfolioDaily,
)

D = Decimal
COMPLETE_STATUSES = ["ok"] * 8
_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@pytest.fixture
def xtb_assets(
    integration_session: Session, seeded_currency: Currency
) -> dict[str, Asset]:
    """The app's assets for the report's `.PL` tickers (`.WA` in the app);
    existing ones are reused."""
    asset_class = integration_session.scalar(select(AssetClass).order_by(AssetClass.id))
    if asset_class is None:
        pytest.fail("Integration database needs at least one asset class")
    assets: dict[str, Asset] = {}
    for ticker in ("DNP.WA", "ETFBM40TR.WA"):
        asset = integration_session.scalar(select(Asset).where(Asset.ticker == ticker))
        if asset is None:
            asset = Asset(
                ticker=ticker,
                name=ticker,
                asset_class_id=asset_class.id,
                currency_id=seeded_currency.id,
            )
            integration_session.add(asset)
            integration_session.flush()
        assets[ticker] = asset
    return assets


class Api:
    def __init__(self, client: TestClient, headers: dict[str, str]) -> None:
        self.client = client
        self.headers = headers

    def portfolio(
        self, name: str, currency_id: int, start_date: str | None = None
    ) -> int:
        body: dict[str, Any] = {"name": name, "base_currency_id": currency_id}
        if start_date is not None:
            body["start_date"] = start_date
        response = self.client.post("/portfolios/", headers=self.headers, json=body)
        assert response.status_code == 201, response.text
        return int(response.json()["id"])

    def set_start_date(self, portfolio_id: int, start_date: str) -> Any:
        return self.client.patch(
            f"/portfolios/{portfolio_id}",
            headers=self.headers,
            json={"start_date": start_date},
        )

    def preview(self, portfolio_id: int, content: bytes) -> Any:
        """What importing the file would do; stores nothing."""
        return self.client.post(
            f"/portfolios/{portfolio_id}/imports/preview",
            headers=self.headers,
            files={"file": ("report.xlsx", content, _XLSX)},
        )

    def import_file(self, portfolio_id: int, content: bytes) -> Any:
        return self.client.post(
            f"/portfolios/{portfolio_id}/imports",
            headers=self.headers,
            files={"file": ("report.xlsx", content, _XLSX)},
        )

    def action(self, portfolio_id: int, batch_id: int, name: str) -> Any:
        return self.client.post(
            f"/portfolios/{portfolio_id}/imports/{batch_id}/{name}",
            headers=self.headers,
        )

    def detail(self, portfolio_id: int) -> dict[str, Any]:
        response = self.client.get(f"/portfolios/{portfolio_id}", headers=self.headers)
        assert response.status_code == 200, response.text
        return dict(response.json())


@pytest.fixture
def api(integration_client: TestClient, auth_headers: dict[str, str]) -> Api:
    return Api(integration_client, auth_headers)


@pytest.fixture
def portfolio_id(api: Api, integration_data: Any, seeded_currency: Currency) -> int:
    return api.portfolio(integration_data.value("imp"), seeded_currency.id)


def _statuses(body: dict[str, Any]) -> list[str]:
    return [row["row_status"] for row in body["rows"]]


def test_preview_stores_nothing_import_does_and_revert_undoes_it(
    api: Api,
    portfolio_id: int,
    xtb_assets: dict[str, Asset],
    integration_session: Session,
) -> None:
    report = build_xtb_report()  # one file: its bytes decide whether it is "the same"
    previewed = api.preview(portfolio_id, report)

    assert previewed.status_code == 200, previewed.text
    preview = previewed.json()
    assert _statuses(preview) == COMPLETE_STATUSES
    assert preview["existing_batch_id"] is None
    assert preview["existing_batch_portfolio_id"] is None
    assert all(row["id"] is None for row in preview["rows"])
    # Previewed against the file's own totals.
    assert preview["reconciliation"]["matched"] is True, preview["reconciliation"]
    # Nothing of the file is stored: no batch, no row, no operation, no cash.
    integration_session.expire_all()
    assert (
        integration_session.scalars(
            select(ImportBatch).where(ImportBatch.portfolio_id == portfolio_id)
        ).all()
        == []
    )
    assert api.detail(portfolio_id)["cash_balance"] == 0
    assert (
        api.client.get(
            f"/portfolios/{portfolio_id}/imports", headers=api.headers
        ).json()
        == []
    )

    imported = api.import_file(portfolio_id, report)

    assert imported.status_code == 201, imported.text
    body = imported.json()
    assert body["status"] == "committed"
    assert all(row["operation_id"] for row in body["rows"] if row["row_status"] == "ok")
    assert body["reconciliation"]["matched"] is True
    again = api.import_file(portfolio_id, report)
    assert again.json()["id"] == body["id"]
    existing_preview = api.preview(portfolio_id, report).json()
    assert existing_preview["existing_batch_id"] == body["id"]
    assert existing_preview["existing_batch_portfolio_id"] == portfolio_id

    detail = api.detail(portfolio_id)
    assert D(str(detail["cash_balance"])) == COMPLETE_CASH_TOTAL
    assert D(str(detail["total_deposited"])) == COMPLETE_TOTAL_DEPOSITED
    held = {p["asset_id"]: p["quantity"] for p in detail["positions"]}
    assert held == {
        xtb_assets["DNP.WA"].id: 6,
        xtb_assets["ETFBM40TR.WA"].id: 2,
    }

    reverted = api.action(portfolio_id, body["id"], "revert")
    assert reverted.status_code == 200, reverted.text
    assert reverted.json()["status"] == "reverted"
    # Nothing of the import stays: no batch, no row, no file.
    gone = api.client.get(
        f"/portfolios/{portfolio_id}/imports/{body['id']}", headers=api.headers
    )
    assert gone.status_code == 404
    assert (
        api.client.get(
            f"/portfolios/{portfolio_id}/imports", headers=api.headers
        ).json()
        == []
    )
    integration_session.expire_all()
    assert (
        integration_session.scalars(
            select(ImportBatch).where(ImportBatch.portfolio_id == portfolio_id)
        ).all()
        == []
    )
    detail = api.detail(portfolio_id)
    assert (detail["cash_balance"], detail["total_deposited"]) == (0, 0)
    assert detail["positions"] == []
    remaining = integration_session.scalars(
        select(Operation).where(Operation.portfolio_id == portfolio_id)
    ).all()
    assert remaining == []


def test_a_second_file_with_the_same_source_ids_records_only_the_new_rows(
    api: Api, portfolio_id: int, xtb_assets: dict[str, Asset]
) -> None:
    assert api.import_file(portfolio_id, build_xtb_report()).status_code == 201
    extra = cash_row("Deposit", datetime(2026, 1, 28), 50, id_=8, comment="Deposit")

    second_file = build_xtb_report([*COMPLETE_ROWS, extra], cash_total=4356.40)

    second = api.preview(portfolio_id, second_file)

    assert second.status_code == 200, second.text
    assert _statuses(second.json()) == [*["duplicate"] * 8, "ok"]
    confirmed = api.import_file(portfolio_id, second_file)
    assert confirmed.status_code == 201, confirmed.text
    assert D(str(api.detail(portfolio_id)["cash_balance"])) == D("4356.40")


def test_commit_creates_an_asset_the_app_does_not_know_yet(
    api: Api,
    portfolio_id: int,
    xtb_assets: dict[str, Asset],
    integration_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # No provider quote: the asset falls back to the portfolio's currency.
    monkeypatch.setattr(
        assets_wiring, "build_market_data_provider", lambda: FakeMarketDataProvider()
    )
    rows = [
        *COMPLETE_ROWS[:1],
        cash_row(
            "Stock purchase",
            datetime(2026, 1, 11),
            -10,
            id_=20,
            ticker="ZZZUNKNOWN.PL",
            comment="OPEN BUY 1 @ 10.000",
            position_id="900",
        ),
    ]

    report = build_xtb_report(rows, cash_total=None)

    previewed = api.preview(portfolio_id, report)

    assert _statuses(previewed.json()) == ["ok", "ok"]
    # A preview creates no asset.
    assert (
        integration_session.scalar(select(Asset).where(Asset.ticker == "ZZZUNKNOWN.WA"))
        is None
    )
    confirmed = api.import_file(portfolio_id, report)
    assert confirmed.status_code == 201, confirmed.text
    created = integration_session.scalar(
        select(Asset).where(Asset.ticker == "ZZZUNKNOWN.WA")
    )
    assert created is not None
    assert created.asset_class.name == "Stock"
    assert confirmed.json()["rows"][1]["asset_id"] == created.id


def test_a_history_the_ledger_refuses_stores_nothing(
    api: Api,
    portfolio_id: int,
    xtb_assets: dict[str, Asset],
    integration_session: Session,
) -> None:
    sell_without_buy = cash_row(
        "Stock sell",
        datetime(2026, 1, 11),
        100,
        id_=30,
        ticker="DNP.PL",
        comment="CLOSE BUY 2/2 @ 50.000",
        position_id="901",
    )
    report = build_xtb_report([COMPLETE_ROWS[0], sell_without_buy], cash_total=None)
    previewed = api.preview(portfolio_id, report)
    assert previewed.status_code == 200, previewed.text
    assert "Row 7" in previewed.json()["reconciliation"]["ledger_error"]

    refused = api.import_file(portfolio_id, report)

    assert refused.status_code == 400
    assert refused.json()["code"] == "IMPORT_COMMIT_REJECTED"
    assert "Row 7" in refused.json()["detail"]
    integration_session.expire_all()
    stored = integration_session.scalars(
        select(Operation).where(Operation.portfolio_id == portfolio_id)
    ).all()
    assert stored == []
    assert api.detail(portfolio_id)["cash_balance"] == 0


def test_revert_is_refused_once_an_operation_was_edited_by_hand(
    api: Api, portfolio_id: int, xtb_assets: dict[str, Asset]
) -> None:
    committed = api.import_file(portfolio_id, build_xtb_report()).json()
    batch = committed
    edited_id = committed["rows"][5]["operation_id"]  # the sell row
    patched = api.client.patch(
        f"/portfolios/operations/{edited_id}",
        headers=api.headers,
        json={"notes": "checked by hand"},
    )
    assert patched.status_code == 200, patched.text

    refused = api.action(portfolio_id, batch["id"], "revert")

    assert refused.status_code == 409
    assert refused.json()["code"] == "IMPORT_BATCH_HAS_EDITS"
    assert str(edited_id) in refused.json()["detail"]
    assert D(str(api.detail(portfolio_id)["cash_balance"])) == COMPLETE_CASH_TOTAL


def test_a_file_no_parser_reads_is_422(api: Api, portfolio_id: int) -> None:
    response = api.client.post(
        f"/portfolios/{portfolio_id}/imports",
        headers=api.headers,
        files={"file": ("notes.txt", b"hello", "text/plain")},
    )

    assert response.status_code == 422
    assert response.json()["code"] == "IMPORT_PARSER_UNKNOWN"


def test_another_users_portfolio_is_not_found(
    api: Api, integration_client: TestClient
) -> None:
    response = api.preview(10**9, build_xtb_report())

    assert response.status_code == 404
    assert response.json()["code"] == "PORTFOLIO_NOT_FOUND"


def test_foreign_trade_dividend_and_other_cash_of_a_real_looking_account(
    api: Api,
    portfolio_id: int,
    xtb_assets: dict[str, Asset],
    integration_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        assets_wiring, "build_market_data_provider", lambda: FakeMarketDataProvider()
    )
    rows = [
        cash_row("Deposit", datetime(2026, 1, 1), 10000, id_=1),
        # 2 x 120 USD booked as 870 PLN.
        cash_row(
            "Stock purchase",
            datetime(2026, 1, 2),
            -870,
            id_=2,
            ticker="ZZFOREIGN.US",
            comment="OPEN BUY 2 @ 120.00",
            position_id="800",
        ),
        cash_row(
            "Dividend",
            datetime(2026, 1, 3),
            1.5,
            id_=3,
            ticker="ZZFOREIGN.US",
            comment="ZZFOREIGN.US USD 0.25/ SHR",
            position_id="800",
        ),
        cash_row(
            "Withholding tax",
            datetime(2026, 1, 3, 1),
            -0.2,
            id_=4,
            ticker="ZZFOREIGN.US",
            comment="WHT 15%",
            position_id="800",
        ),
        cash_row(
            "Stock sell",
            datetime(2026, 1, 4),
            870,
            id_=5,
            ticker="ZZFOREIGN.US",
            comment="CLOSE BUY 2 @ 120.00",
            position_id="800",
        ),
        # Paid after the position was closed: skipped, not a failed import.
        cash_row(
            "Dividend",
            datetime(2026, 1, 5),
            1.5,
            id_=6,
            ticker="ZZFOREIGN.US",
            comment="late payout",
            position_id="800",
        ),
        cash_row("Swap", datetime(2026, 1, 6), -3, id_=7, ticker="BITCOIN"),
    ]

    report = build_xtb_report(
        rows, cash_total=10000 - 870 + 1.5 - 0.2 + 870 + 1.5 - 3, open_positions={}
    )

    previewed = api.preview(portfolio_id, report)

    assert previewed.status_code == 200, previewed.text
    body = previewed.json()
    assert _statuses(body) == ["ok"] * 7
    by_row = {r["row_number"]: r for r in body["rows"]}
    assert "Withholding tax" in by_row[9]["payload"]["notes"]
    assert by_row[9]["payload"]["operation_type"] == "fee"
    assert "booked as income" in by_row[11]["message"]  # no position left
    assert body["reconciliation"]["matched"] is True, body["reconciliation"]

    confirmed = api.import_file(portfolio_id, report)

    assert confirmed.status_code == 201, confirmed.text
    created = integration_session.scalar(
        select(Asset).where(Asset.ticker == "ZZFOREIGN")
    )
    assert created is not None
    operations = integration_session.scalars(
        select(Operation).where(Operation.portfolio_id == portfolio_id)
    ).all()
    assert len(operations) == 7
    assert D(str(api.detail(portfolio_id)["cash_balance"])) == D("9999.80")


def test_a_split_found_in_the_position_sheets_makes_the_later_sells_valid(
    api: Api,
    portfolio_id: int,
    xtb_assets: dict[str, Asset],
    integration_session: Session,
) -> None:
    """XTB books a 10:1 split as a position transfer with no cash row: the 2
    shares bought become the 20 that the two sells close."""
    bought = datetime(2026, 1, 2, 10)
    moved = datetime(2026, 1, 5, 7)
    opened = datetime(2026, 1, 5, 7, 30)
    sold = datetime(2026, 1, 10, 10)
    rows = [
        cash_row("Deposit", datetime(2026, 1, 1, 9), 1000, id_=1, comment="Deposit"),
        cash_row(
            "Stock purchase",
            bought,
            -200,
            id_=2,
            ticker="DNP.PL",
            comment="OPEN BUY 2 @ 100.000",
            position_id="200",
        ),
        cash_row(
            "Stock sell",
            sold,
            180,
            id_=3,
            ticker="DNP.PL",
            comment="CLOSE BUY 15/15 @ 12.000",
            position_id="300",
        ),
        cash_row(
            "Stock sell",
            sold,
            60,
            id_=4,
            ticker="DNP.PL",
            comment="CLOSE BUY 5/5 @ 12.000",
            position_id="301",
        ),
    ]
    report = build_xtb_report(
        rows,
        cash_total=1040,
        open_positions={},
        closed_rows=[
            transfer_out_row("DNP.PL", 2, bought, moved, "200"),
            closed_row("DNP.PL", 15, opened, sold, "300"),
            closed_row("DNP.PL", 5, opened, sold, "301"),
        ],
    )

    previewed = api.preview(portfolio_id, report)

    assert previewed.status_code == 200, previewed.text
    body = previewed.json()
    assert _statuses(body) == ["ok"] * 5
    split = next(r for r in body["rows"] if r["payload"]["operation_type"] == "split")
    assert D(split["payload"]["ratio"]) == 10
    assert "Split 10:1" in split["message"]
    assert body["reconciliation"]["matched"] is True, body["reconciliation"]

    imported = api.import_file(portfolio_id, report)

    assert imported.status_code == 201, imported.text
    detail = api.detail(portfolio_id)
    assert D(str(detail["cash_balance"])) == D("1040")
    assert detail["positions"] == []
    stored = integration_session.scalars(
        select(Operation).where(
            Operation.portfolio_id == portfolio_id,
            Operation.operation_type == "split",
        )
    ).all()
    assert [(op.asset_id, op.ratio) for op in stored] == [
        (xtb_assets["DNP.WA"].id, D("10"))
    ]


# --- a portfolio with a start date: earlier history becomes an opening balance ---

# 2026-01-12 starts at 2026-01-11T23:00Z (midnight in Warsaw). Before it the
# report holds the 5000 deposit and the 10 DNP shares bought for 400.
START_DATE = "2026-01-12"
OPENING_AT = datetime(2026, 1, 11, 23, tzinfo=UTC)


@pytest.fixture
def started_id(api: Api, integration_data: Any, seeded_currency: Currency) -> int:
    name = integration_data.value("start")
    return api.portfolio(name, seeded_currency.id, START_DATE)


def _is_opening(operation: Operation) -> bool:
    return (operation.external_ref or "").startswith("opening:")


def _operations(session: Session, portfolio_id: int) -> list[Operation]:
    session.expire_all()
    return list(
        session.scalars(
            select(Operation)
            .where(Operation.portfolio_id == portfolio_id)
            .order_by(Operation.operation_date, Operation.id)
        )
    )


def test_import_with_a_start_date_commits_the_opening_and_reconciles(
    api: Api,
    started_id: int,
    xtb_assets: dict[str, Asset],
    integration_session: Session,
) -> None:
    report = build_xtb_report()

    previewed = api.preview(started_id, report)

    assert previewed.status_code == 200, previewed.text
    preview = previewed.json()
    assert [row["row_status"] for row in preview["rows"]] == [
        "ok",
        "ok",
        "skip",
        "skip",
        *["ok"] * 6,
    ]
    assert preview["reconciliation"]["matched"] is True, preview["reconciliation"]
    imported = api.import_file(started_id, report)
    assert imported.status_code == 201, imported.text
    assert imported.json()["reconciliation"]["matched"] is True

    operations = _operations(integration_session, started_id)
    assert operations[0].operation_type == "deposit"
    assert operations[0].operation_date == OPENING_AT
    opening = [op for op in operations if _is_opening(op)]
    assert len(opening) == 2
    detail = api.detail(started_id)
    assert detail["start_date"] == START_DATE
    assert D(str(detail["cash_balance"])) == COMPLETE_CASH_TOTAL
    assert D(str(detail["total_deposited"])) == COMPLETE_TOTAL_DEPOSITED
    held = {p["asset_id"]: p["quantity"] for p in detail["positions"]}
    assert held == {
        xtb_assets["DNP.WA"].id: 6,
        xtb_assets["ETFBM40TR.WA"].id: 2,
    }


def test_a_file_extending_the_first_records_only_the_new_rows(
    api: Api,
    started_id: int,
    xtb_assets: dict[str, Asset],
    integration_session: Session,
) -> None:
    assert api.import_file(started_id, build_xtb_report()).status_code == 201
    extra = cash_row("Deposit", datetime(2026, 1, 28), 50, id_=9, comment="Deposit")
    second_file = build_xtb_report([*COMPLETE_ROWS, extra], cash_total=4356.40)

    second = api.preview(started_id, second_file)

    statuses = _statuses(second.json())
    assert statuses[:2] == ["duplicate", "duplicate"]
    assert statuses[2:4] == ["skip", "skip"]
    assert statuses.count("ok") == 1
    assert api.import_file(started_id, second_file).status_code == 201
    operations = _operations(integration_session, started_id)
    opening = [op for op in operations if _is_opening(op)]
    assert len(opening) == 2
    assert D(str(api.detail(started_id)["cash_balance"])) == D("4356.40")


def test_a_manual_operation_before_the_start_is_400_with_a_code(
    api: Api, started_id: int
) -> None:
    before = api.client.post(
        "/portfolios/operations",
        headers=api.headers,
        json={
            "portfolio_id": started_id,
            "operation_type": "deposit",
            "amount": 10,
            "operation_date": "2026-01-11T22:59:59",
        },
    )
    at_start = api.client.post(
        "/portfolios/operations",
        headers=api.headers,
        json={
            "portfolio_id": started_id,
            "operation_type": "deposit",
            "amount": 10,
            "operation_date": "2026-01-11T23:00:00",
        },
    )

    assert before.status_code == 400, before.text
    assert before.json()["code"] == "OPERATION_BEFORE_START_DATE"
    assert at_start.status_code == 201, at_start.text


def test_revert_then_set_the_start_date_and_reimport(
    api: Api,
    portfolio_id: int,
    xtb_assets: dict[str, Asset],
    integration_session: Session,
) -> None:
    report = build_xtb_report()
    first = api.import_file(portfolio_id, report)
    assert first.status_code == 201, first.text
    locked = api.set_start_date(portfolio_id, START_DATE)
    assert locked.status_code == 409
    assert locked.json()["code"] == "PORTFOLIO_START_DATE_LOCKED"

    assert api.action(portfolio_id, first.json()["id"], "revert").status_code == 200
    assert api.set_start_date(portfolio_id, START_DATE).status_code == 200
    again = api.import_file(portfolio_id, report)

    assert again.status_code == 201, again.text
    assert again.json()["reconciliation"]["matched"] is True
    detail = api.detail(portfolio_id)
    assert D(str(detail["cash_balance"])) == COMPLETE_CASH_TOTAL
    assert D(str(detail["total_deposited"])) == COMPLETE_TOTAL_DEPOSITED
    operations = _operations(integration_session, portfolio_id)
    assert operations[0].operation_date == OPENING_AT


def _daily_span(session: Session, portfolio_id: int) -> tuple[date, date, int]:
    """The first and last day stored for the portfolio and how many days."""
    session.expire_all()
    first, last, count = session.execute(
        select(
            func.min(PortfolioDaily.day),
            func.max(PortfolioDaily.day),
            func.count(),
        ).where(PortfolioDaily.portfolio_id == portfolio_id)
    ).one()
    return first, last, count


def test_the_series_starts_at_the_opening_after_a_reimport(
    api: Api,
    portfolio_id: int,
    xtb_assets: dict[str, Asset],
    integration_session: Session,
    _offline_market_data: Any,
) -> None:
    day = date(2026, 1, 1)
    while day <= utc_today() + timedelta(days=1):
        for ticker in xtb_assets:
            _offline_market_data.history.setdefault(ticker, {})[day] = D("40")
        day += timedelta(days=1)
    owner_id = integration_session.scalar(
        select(Portfolio.owner_id).where(Portfolio.id == portfolio_id)
    )
    report = build_xtb_report()
    first = api.import_file(portfolio_id, report)
    assert first.status_code == 201, first.text
    entrypoints.refresh_snapshots(owner_id)
    before = _daily_span(integration_session, portfolio_id)
    assert before[0] == date(2026, 1, 10)

    assert api.action(portfolio_id, first.json()["id"], "revert").status_code == 200
    assert api.set_start_date(portfolio_id, START_DATE).status_code == 200
    assert api.import_file(portfolio_id, report).status_code == 201
    entrypoints.refresh_snapshots(owner_id)

    # The opening is midnight in Warsaw: the 11th in UTC. Nothing of the first
    # import's earlier days is left, and the days run without a gap.
    first_day, last_day, count = _daily_span(integration_session, portfolio_id)
    assert first_day == date(2026, 1, 11)
    assert count == (last_day - first_day).days + 1
