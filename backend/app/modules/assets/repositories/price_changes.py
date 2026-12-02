"""The log of manual price and rate corrections (`assets_price_change`)."""

from datetime import date

from sqlalchemy import func, select

from app.infrastructure.sql.repository import SQLRepository
from app.modules.assets.models.price_change import KIND_FX, KIND_PRICE, PriceChange


class PriceChangeRepository(SQLRepository):
    """Repository for `PriceChange`; it never commits - the change is written in
    the transaction of the correction it records, so both stand or fall together."""

    def add_price(self, asset_id: int, day: date) -> None:
        """Record that the price of `asset_id` changed from `day` on."""
        self.session.add(
            PriceChange(kind=KIND_PRICE, asset_id=asset_id, changed_from=day)
        )
        self.flush()

    def add_rate(self, from_currency_id: int, to_currency_id: int, day: date) -> None:
        """Record that the rate of the pair changed from `day` on."""
        self.session.add(
            PriceChange(
                kind=KIND_FX,
                from_currency_id=from_currency_id,
                to_currency_id=to_currency_id,
                changed_from=day,
            )
        )
        self.flush()

    def list_after(self, after_id: int, limit: int) -> list[PriceChange]:
        """Up to `limit` changes with an id above `after_id`, oldest first."""
        stmt = (
            select(PriceChange)
            .where(PriceChange.id > after_id)
            .order_by(PriceChange.id)
            .limit(limit)
        )
        return list(self.session.scalars(stmt))

    def latest_id(self) -> int:
        """The id of the newest change, 0 when none was recorded."""
        return int(self.session.scalar(select(func.max(PriceChange.id))) or 0)
