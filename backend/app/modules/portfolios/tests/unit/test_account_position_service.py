from datetime import UTC, datetime
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from app.modules.assets.exceptions import CurrencyNotFoundError
from app.modules.portfolios.domain import PortfolioValuator
from app.modules.portfolios.exceptions import RateMissingError
from app.modules.portfolios.services.account_positions import AccountPositionService

D = Decimal
NOW = datetime(2026, 1, 2, tzinfo=UTC)

PLN = SimpleNamespace(id=1, code="PLN")
USD = SimpleNamespace(id=2, code="USD")
EUR = SimpleNamespace(id=3, code="EUR")
USD_PER_PLN = D("0.25")
PLN_PER_USD = D("4")


def _asset(asset_id: int, ticker: str, currency: SimpleNamespace, price: str):
    return SimpleNamespace(
        id=asset_id,
        ticker=ticker,
        name=f"{ticker} Inc.",
        asset_class=SimpleNamespace(id=1, name="Stock"),
        currency=SimpleNamespace(
            id=currency.id,
            code=currency.code,
            exchange_rate=D("1"),
            base_currency_id=None,
        ),
        currency_id=currency.id,
        current_price=D(price),
        exchange="",
        sector="",
        updated_at=NOW,
    )


def _position(
    position_id: int,
    portfolio_id: int,
    asset: SimpleNamespace,
    quantity: str,
    cost_in_portfolio: str,
):
    return SimpleNamespace(
        id=position_id,
        portfolio_id=portfolio_id,
        asset_id=asset.id,
        asset=asset,
        quantity=D(quantity),
        average_buy_price=D("1"),
        average_fx_rate=D("1"),
        total_fees=D("0"),
        total_dividends=D("0"),
        opened_at=NOW,
        updated_at=NOW,
        cost_basis=D(cost_in_portfolio),
        cost_basis_in_portfolio=D(cost_in_portfolio),
    )


def _portfolio(
    portfolio_id: int,
    name: str,
    currency: SimpleNamespace,
    positions: list[SimpleNamespace],
    *,
    cash: str = "0",
    deposited: str = "0",
):
    return SimpleNamespace(
        id=portfolio_id,
        name=name,
        base_currency_id=currency.id,
        base_currency=currency,
        cash_balance=D(cash),
        total_deposited=D(deposited),
        positions=positions,
    )


AAPL_USD = _asset(10, "AAPL", USD, "100")
CDR_PLN = _asset(20, "CDR", PLN, "50")


@pytest.fixture
def portfolio_repo() -> MagicMock:
    return MagicMock()


@pytest.fixture
def lots() -> MagicMock:
    repo = MagicMock()
    repo.realized_profit_by_portfolio.return_value = {}
    return repo


@pytest.fixture
def fx_builder() -> MagicMock:
    builder = MagicMock()
    builder.build_from.return_value = {
        (USD.id, PLN.id): PLN_PER_USD,
        (PLN.id, USD.id): USD_PER_PLN,
    }
    return builder


@pytest.fixture
def currencies() -> MagicMock:
    service = MagicMock()
    service.list_currencies.return_value = [PLN, USD, EUR]
    return service


@pytest.fixture
def service(
    portfolio_repo: MagicMock,
    lots: MagicMock,
    fx_builder: MagicMock,
    currencies: MagicMock,
) -> AccountPositionService:
    return AccountPositionService(
        portfolio_repo, lots, PortfolioValuator(), fx_builder, currencies
    )


def test_merges_a_holding_held_in_two_portfolios(
    service: AccountPositionService, portfolio_repo: MagicMock
) -> None:
    portfolio_repo.list_by_owner.return_value = [
        _portfolio(1, "US", USD, [_position(1, 1, AAPL_USD, "10", "800")]),
        _portfolio(2, "PL", PLN, [_position(2, 2, AAPL_USD, "5", "1600")]),
    ]

    result = service.account_positions(7, PLN.id)

    assert result.currency == "PLN"
    assert len(result.positions) == 1
    row = result.positions[0]
    assert row.asset_id == AAPL_USD.id
    assert row.quantity == D("15")
    # 10 x 100 USD at 4 = 4000 PLN; 5 x 100 USD at 4 (to PLN) = 2000 PLN.
    assert row.market_value == D("6000")
    assert row.cost_basis == D("3200") + D("1600")
    assert row.unrealized_pnl == row.market_value - row.cost_basis


def test_a_holding_in_one_portfolio_is_one_row(
    service: AccountPositionService, portfolio_repo: MagicMock
) -> None:
    portfolio_repo.list_by_owner.return_value = [
        _portfolio(1, "US", USD, [_position(1, 1, AAPL_USD, "10", "800")]),
        _portfolio(2, "PL", PLN, [_position(2, 2, CDR_PLN, "4", "150")]),
    ]

    result = service.account_positions(7, PLN.id)

    assert {row.asset_id for row in result.positions} == {10, 20}
    assert [len(row.holdings) for row in result.positions] == [1, 1]


def test_totals_equal_the_sum_of_portfolios(
    service: AccountPositionService, portfolio_repo: MagicMock, lots: MagicMock
) -> None:
    portfolio_repo.list_by_owner.return_value = [
        _portfolio(
            1,
            "US",
            USD,
            [_position(1, 1, AAPL_USD, "10", "800")],
            cash="100",
            deposited="900",
        ),
        _portfolio(
            2,
            "PL",
            PLN,
            [_position(2, 2, CDR_PLN, "4", "150")],
            cash="50",
            deposited="200",
        ),
        _portfolio(3, "Cash", USD, [], cash="10", deposited="10"),
    ]
    lots.realized_profit_by_portfolio.return_value = {1: D("5"), 2: D("7")}

    result = service.account_positions(7, PLN.id)

    assert result.cash_balance == D("400") + D("50") + D("40")
    assert result.positions_value == D("4000") + D("200")
    assert result.total_value == result.cash_balance + result.positions_value
    assert result.total_deposited == D("3600") + D("200") + D("40")
    assert result.total_profit_loss == result.total_value - result.total_deposited
    assert result.realized_profit == D("20") + D("7")


def test_holdings_keep_per_portfolio_values_in_the_account_currency(
    service: AccountPositionService, portfolio_repo: MagicMock
) -> None:
    portfolio_repo.list_by_owner.return_value = [
        _portfolio(1, "US", USD, [_position(1, 1, AAPL_USD, "10", "800")]),
        _portfolio(2, "PL", PLN, [_position(2, 2, AAPL_USD, "5", "1600")]),
    ]

    row = service.account_positions(7, PLN.id).positions[0]

    by_name = {holding.portfolio_name: holding for holding in row.holdings}
    assert set(by_name) == {"US", "PL"}
    assert by_name["US"].quantity == D("10")
    assert by_name["US"].market_value == D("4000")
    assert by_name["US"].cost_basis == D("3200")
    assert by_name["PL"].quantity == D("5")
    assert sum(h.market_value for h in row.holdings) == row.market_value
    assert sum(h.cost_basis for h in row.holdings) == row.cost_basis
    assert sum(h.quantity for h in row.holdings) == row.quantity


def test_converts_with_identity_for_the_account_currency(
    service: AccountPositionService,
    portfolio_repo: MagicMock,
    fx_builder: MagicMock,
) -> None:
    portfolio_repo.list_by_owner.return_value = [
        _portfolio(2, "PL", PLN, [_position(2, 2, CDR_PLN, "4", "150")], cash="10"),
    ]

    result = service.account_positions(7, PLN.id)

    assert result.total_value == D("210")
    fx_builder.build_from.assert_called_once()
    assert fx_builder.build_from.call_args.args[1] == {PLN.id}


def test_account_currency_absent_from_the_portfolios_is_still_converted_to(
    service: AccountPositionService, portfolio_repo: MagicMock
) -> None:
    portfolio_repo.list_by_owner.return_value = [
        _portfolio(2, "PL", PLN, [_position(2, 2, CDR_PLN, "4", "150")]),
    ]

    result = service.account_positions(7, USD.id)

    assert result.currency == "USD"
    assert result.positions_value == D("200") * USD_PER_PLN


@pytest.mark.parametrize("base_currency_id", [None, 999])
def test_falls_back_to_pln_without_an_account_currency(
    service: AccountPositionService,
    portfolio_repo: MagicMock,
    base_currency_id: int | None,
) -> None:
    portfolio_repo.list_by_owner.return_value = []

    assert service.account_positions(7, base_currency_id).currency == "PLN"


def test_missing_pln_currency_raises_currency_not_found(
    service: AccountPositionService,
    portfolio_repo: MagicMock,
    currencies: MagicMock,
) -> None:
    currencies.list_currencies.return_value = [USD]
    portfolio_repo.list_by_owner.return_value = []

    with pytest.raises(CurrencyNotFoundError):
        service.account_positions(7, None)


def test_returns_an_empty_view_for_an_owner_without_portfolios(
    service: AccountPositionService, portfolio_repo: MagicMock
) -> None:
    portfolio_repo.list_by_owner.return_value = []

    result = service.account_positions(7, PLN.id)

    assert result.positions == []
    assert result.total_value == D("0")
    assert result.cash_balance == D("0")
    assert result.total_deposited == D("0")
    assert result.realized_profit == D("0")


def test_empty_portfolio_without_a_rate_raises_rate_missing(
    service: AccountPositionService, portfolio_repo: MagicMock
) -> None:
    portfolio_repo.list_by_owner.return_value = [_portfolio(1, "EUR", EUR, [])]

    with pytest.raises(RateMissingError):
        service.account_positions(7, PLN.id)


def test_empty_portfolio_in_the_account_currency_needs_no_rate(
    service: AccountPositionService,
    portfolio_repo: MagicMock,
    fx_builder: MagicMock,
) -> None:
    fx_builder.build_from.return_value = {}
    portfolio_repo.list_by_owner.return_value = [_portfolio(1, "PL", PLN, [], cash="5")]

    assert service.account_positions(7, PLN.id).total_value == D("5")


def test_rate_missing_portfolio_raises_rate_missing(
    service: AccountPositionService, portfolio_repo: MagicMock
) -> None:
    eur_asset = _asset(30, "EUR1", EUR, "10")
    portfolio_repo.list_by_owner.return_value = [
        _portfolio(1, "EUR", EUR, [_position(1, 1, eur_asset, "1", "10")]),
    ]

    with pytest.raises(RateMissingError):
        service.account_positions(7, PLN.id)


def test_rate_missing_position_raises_rate_missing(
    service: AccountPositionService, portfolio_repo: MagicMock
) -> None:
    eur_asset = _asset(30, "EUR1", EUR, "10")
    portfolio_repo.list_by_owner.return_value = [
        _portfolio(
            1,
            "PL",
            PLN,
            [
                _position(1, 1, CDR_PLN, "4", "150"),
                _position(2, 1, eur_asset, "1", "10"),
            ],
        ),
    ]

    with pytest.raises(RateMissingError):
        service.account_positions(7, PLN.id)


def test_rows_are_largest_value_first_with_weights_of_the_total(
    service: AccountPositionService, portfolio_repo: MagicMock
) -> None:
    portfolio_repo.list_by_owner.return_value = [
        _portfolio(
            1,
            "PL",
            PLN,
            [
                _position(1, 1, CDR_PLN, "4", "150"),
                _position(2, 1, _asset(40, "BIG", PLN, "1000"), "1", "900"),
            ],
            cash="800",
        ),
    ]

    result = service.account_positions(7, PLN.id)

    assert [row.asset.ticker for row in result.positions] == ["BIG", "CDR"]
    assert result.positions[0].weight_pct == D("50")
    assert result.positions[0].return_pct == D("11.1111")
