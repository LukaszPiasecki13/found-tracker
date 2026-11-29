"""Lot repository: the derived FIFO lots of a portfolio and their consumptions."""

from collections.abc import Collection, Sequence
from decimal import Decimal

from sqlalchemy import delete, func, select

from app.infrastructure.sql.repository import SQLRepository
from app.modules.portfolios.models import Lot, LotConsumption


class LotRepository(SQLRepository):
    """Lots are rewritten as a whole on every rebuild of a portfolio."""

    def clear(self, portfolio_id: int) -> None:
        """Delete the portfolio's consumptions and lots."""
        self.session.execute(
            delete(LotConsumption).where(LotConsumption.portfolio_id == portfolio_id)
        )
        self.session.execute(delete(Lot).where(Lot.portfolio_id == portfolio_id))

    def add_lots(self, lots: Sequence[Lot]) -> None:
        """Insert lots, flushed so each has its id."""
        self.session.add_all(lots)
        self.flush()

    def add_consumptions(self, consumptions: Sequence[LotConsumption]) -> None:
        self.session.add_all(consumptions)
        self.flush()

    def realized_profit_by_portfolio(
        self, portfolio_ids: Collection[int]
    ) -> dict[int, Decimal]:
        """Profit made on sold shares, in each portfolio's currency (a portfolio
        that sold nothing is absent)."""
        if not portfolio_ids:
            return {}
        stmt = (
            select(
                LotConsumption.portfolio_id,
                func.sum(
                    LotConsumption.proceeds_in_portfolio
                    - LotConsumption.cost_in_portfolio
                ),
            )
            .where(LotConsumption.portfolio_id.in_(portfolio_ids))
            .group_by(LotConsumption.portfolio_id)
        )
        return {pid: total for pid, total in self.session.execute(stmt).all()}
