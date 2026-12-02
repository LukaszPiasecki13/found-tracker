"""The correction log: `PriceChangeService` over its repository, and the statements
the repository issues (ADR-0016 item 4)."""

from datetime import date
from unittest.mock import MagicMock

from app.modules.assets.models.price_change import KIND_FX, KIND_PRICE, PriceChange
from app.modules.assets.repositories.price_changes import PriceChangeRepository
from app.modules.assets.services.price_changes import PriceChangeService


def test_service_lists_changes_after_a_cursor_and_reports_the_latest() -> None:
    repo = MagicMock()
    repo.list_after.return_value = ["change"]
    repo.latest_id.return_value = 7
    service = PriceChangeService(repo)

    assert service.list_after(3) == ["change"]
    assert service.list_after(3, 10) == ["change"]
    assert service.latest_id() == 7
    assert repo.list_after.call_args_list[0].args == (3, 1000)
    assert repo.list_after.call_args_list[1].args == (3, 10)


def test_add_price_writes_a_price_row_and_flushes() -> None:
    session = MagicMock()

    PriceChangeRepository(session).add_price(4, date(2026, 9, 1))

    (row,) = session.add.call_args.args
    assert isinstance(row, PriceChange)
    assert (row.kind, row.asset_id, row.changed_from) == (
        KIND_PRICE,
        4,
        date(2026, 9, 1),
    )
    assert row.from_currency_id is None
    session.flush.assert_called_once()
    session.commit.assert_not_called()


def test_add_rate_writes_an_fx_row_without_an_asset() -> None:
    session = MagicMock()

    PriceChangeRepository(session).add_rate(1, 2, date(2026, 9, 1))

    (row,) = session.add.call_args.args
    assert (row.kind, row.from_currency_id, row.to_currency_id) == (KIND_FX, 1, 2)
    assert row.asset_id is None
    session.commit.assert_not_called()


def test_latest_id_is_zero_without_changes() -> None:
    session = MagicMock()
    session.scalar.return_value = None

    assert PriceChangeRepository(session).latest_id() == 0
