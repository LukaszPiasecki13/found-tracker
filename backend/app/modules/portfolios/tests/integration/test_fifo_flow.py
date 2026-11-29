"""FIFO cost basis end to end (business ADR-0002): real HTTP, real database.

The golden test of the ADR over the API: 10 shares at 100 and 10 at 120 (5 fee
each), then 15 sold at 130 with a fee of 6. FIFO realizes 336.50 and leaves a cost of
602.50 (unrealized 47.50 at 130); the total, 384.00, is the same as with an average.
"""

from contextlib import nullcontext
from datetime import UTC, datetime
from decimal import Decimal
from functools import partial
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.conftest import IntegrationData
from app.modules.assets.models import Asset, AssetClass, Currency
from app.modules.portfolios import entrypoints
from app.modules.portfolios.models import Lot, LotConsumption, Position

D = Decimal


def _when(day: int) -> str:
    return datetime(2025, 1, day, 12, tzinfo=UTC).isoformat()


class Scenario:
    """A PLN portfolio holding a PLN asset quoted at 130."""

    def __init__(
        self,
        client: TestClient,
        headers: dict[str, str],
        session: Session,
        data: IntegrationData,
    ) -> None:
        self.client, self.headers, self.session = client, headers, session
        pln = session.scalar(select(Currency).where(Currency.code == "PLN"))
        assert pln is not None, "the integration database needs PLN"
        asset_class = session.scalar(select(AssetClass).order_by(AssetClass.id))
        assert asset_class is not None
        self.asset = Asset(
            ticker=data.value("fifo")[:20].upper(),
            name="FIFO asset",
            asset_class_id=asset_class.id,
            currency_id=pln.id,
            current_price=D("130"),
            exchange="",
            sector="",
        )
        session.add(self.asset)
        session.flush()
        created = client.post(
            "/portfolios/",
            headers=headers,
            json={"name": data.value("p"), "base_currency_id": pln.id},
        )
        assert created.status_code == 201, created.text
        self.portfolio_id = int(created.json()["id"])
        self.operations: dict[str, int] = {}

    def operation(self, label: str, **payload: Any) -> None:
        response = self.client.post(
            "/portfolios/operations",
            headers=self.headers,
            json={"portfolio_id": self.portfolio_id, **payload},
        )
        assert response.status_code == 201, response.text
        self.operations[label] = int(response.json()["id"])

    def trade(
        self, label: str, kind: str, day: int, qty: int, price: int, fee: int
    ) -> None:
        self.operation(
            label,
            operation_type=kind,
            asset_id=self.asset.id,
            quantity=qty,
            price=price,
            fee=fee,
            operation_date=_when(day),
        )

    def golden(self) -> None:
        self.operation(
            "deposit", operation_type="deposit", amount=5000, operation_date=_when(1)
        )
        self.trade("buy1", "buy", 2, 10, 100, 5)
        self.trade("buy2", "buy", 3, 10, 120, 5)
        self.trade("sell", "sell", 4, 15, 130, 6)

    def detail(self) -> dict[str, Any]:
        response = self.client.get(
            f"/portfolios/{self.portfolio_id}", headers=self.headers
        )
        assert response.status_code == 200, response.text
        body: dict[str, Any] = response.json()
        return body


def _scenario(
    integration_client: TestClient,
    integration_session: Session,
    integration_data: IntegrationData,
    auth_headers: dict[str, str],
) -> Scenario:
    return Scenario(
        integration_client, auth_headers, integration_session, integration_data
    )


def test_the_golden_test_over_the_api(
    integration_client: TestClient,
    integration_session: Session,
    integration_data: IntegrationData,
    auth_headers: dict[str, str],
) -> None:
    scenario = _scenario(
        integration_client, integration_session, integration_data, auth_headers
    )
    scenario.golden()

    detail = scenario.detail()

    [position] = detail["positions"]
    assert position["quantity"] == 5
    assert position["cost_basis"] == 602.5  # 5 shares of the 120 lot at 120.50
    assert position["unrealized_pnl"] == 47.5  # 650 - 602.5
    assert detail["realized_pnl"] == 336.5
    assert detail["total_profit_loss"] == 384  # realized + unrealized, any method
    # The moving average is information only (ADR-0002 point 5).
    assert position["average_buy_price"] == 110.5


def test_lots_and_consumptions_are_stored_per_buy_and_per_slice(
    integration_client: TestClient,
    integration_session: Session,
    integration_data: IntegrationData,
    auth_headers: dict[str, str],
) -> None:
    scenario = _scenario(
        integration_client, integration_session, integration_data, auth_headers
    )
    scenario.golden()

    lots = {
        lot.open_operation_id: lot
        for lot in integration_session.scalars(
            select(Lot).where(Lot.portfolio_id == scenario.portfolio_id)
        )
    }
    consumptions = list(
        integration_session.scalars(
            select(LotConsumption)
            .where(LotConsumption.portfolio_id == scenario.portfolio_id)
            .order_by(LotConsumption.id)
        )
    )

    assert set(lots) == {scenario.operations["buy1"], scenario.operations["buy2"]}
    first, second = lots[scenario.operations["buy1"]], lots[scenario.operations["buy2"]]
    assert (first.quantity_open, first.quantity_remaining) == (D("10"), D("0"))
    assert (second.quantity_open, second.quantity_remaining) == (D("10"), D("5"))
    assert [(c.lot_id, c.quantity) for c in consumptions] == [
        (first.id, D("10")),
        (second.id, D("5")),
    ]
    assert {c.close_operation_id for c in consumptions} == {scenario.operations["sell"]}


def test_editing_an_earlier_buy_rebuilds_the_lots(
    integration_client: TestClient,
    integration_session: Session,
    integration_data: IntegrationData,
    auth_headers: dict[str, str],
) -> None:
    scenario = _scenario(
        integration_client, integration_session, integration_data, auth_headers
    )
    scenario.golden()

    # The first buy was made at 90: its 10 shares cost 905, so the realized profit is
    # 1944 - (905 + 602.50) = 436.50.
    patched = integration_client.patch(
        f"/portfolios/operations/{scenario.operations['buy1']}",
        headers=auth_headers,
        json={"price": 90},
    )
    assert patched.status_code == 200, patched.text

    detail = scenario.detail()
    assert detail["realized_pnl"] == 436.5
    assert detail["positions"][0]["cost_basis"] == 602.5


def test_deleting_the_sell_gives_the_lots_back(
    integration_client: TestClient,
    integration_session: Session,
    integration_data: IntegrationData,
    auth_headers: dict[str, str],
) -> None:
    scenario = _scenario(
        integration_client, integration_session, integration_data, auth_headers
    )
    scenario.golden()

    deleted = integration_client.delete(
        f"/portfolios/operations/{scenario.operations['sell']}", headers=auth_headers
    )
    assert deleted.status_code == 204, deleted.text

    detail = scenario.detail()
    [position] = detail["positions"]
    assert position["quantity"] == 20
    assert position["cost_basis"] == 2210  # 1005 + 1205
    assert detail["realized_pnl"] == 0
    assert (
        integration_session.scalar(
            select(LotConsumption.id).where(
                LotConsumption.portfolio_id == scenario.portfolio_id
            )
        )
        is None
    )


def test_a_position_stored_before_the_lots_is_valued_at_its_average_until_rebuilt(
    integration_client: TestClient,
    integration_session: Session,
    integration_data: IntegrationData,
    auth_headers: dict[str, str],
) -> None:
    scenario = _scenario(
        integration_client, integration_session, integration_data, auth_headers
    )
    scenario.golden()
    # As after the migration: the cost columns are empty.
    integration_session.execute(
        update(Position)
        .where(Position.portfolio_id == scenario.portfolio_id)
        .values(cost_basis=None, cost_basis_in_portfolio=None)
    )
    integration_session.expire_all()

    before = scenario.detail()["positions"][0]
    assert before["cost_basis"] == 552.5  # 5 x the moving average of 110.50

    rebuilt = entrypoints.rebuild_all_portfolios(
        partial(nullcontext, integration_session)
    )
    integration_session.expire_all()

    assert rebuilt >= 1
    assert scenario.detail()["positions"][0]["cost_basis"] == 602.5


def test_deleting_a_portfolio_removes_its_lots_and_consumptions(
    integration_client: TestClient,
    integration_session: Session,
    integration_data: IntegrationData,
    auth_headers: dict[str, str],
) -> None:
    scenario = _scenario(
        integration_client, integration_session, integration_data, auth_headers
    )
    scenario.golden()

    deleted = integration_client.delete(
        f"/portfolios/{scenario.portfolio_id}", headers=auth_headers
    )

    assert deleted.status_code == 204, deleted.text
    for model in (Lot, LotConsumption):
        assert (
            integration_session.scalar(
                select(model.id).where(model.portfolio_id == scenario.portfolio_id)
            )
            is None
        )
