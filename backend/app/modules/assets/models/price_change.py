from datetime import date, datetime

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    String,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.infrastructure.sql.base import Base

KIND_PRICE = "price"
KIND_FX = "fx"


class PriceChange(Base):
    """A manual correction of a stored price or exchange rate (ADR-0016 item 4):
    one row per change, in the order they happened (`id` only grows), that says
    from which day on stored values derived from the history are out of date. A
    reader keeps its own cursor over `id` (`portfolios_market_cursor`), so `assets`
    never learns who reads it (ADR-0013). A price change names the asset; a rate
    change names the currency pair."""

    __tablename__ = "assets_price_change"
    __table_args__ = (
        CheckConstraint(
            "(kind = 'price' AND asset_id IS NOT NULL"
            " AND from_currency_id IS NULL AND to_currency_id IS NULL)"
            " OR (kind = 'fx' AND asset_id IS NULL"
            " AND from_currency_id IS NOT NULL AND to_currency_id IS NOT NULL)",
            name="ck_assets_price_change_subject",
        ),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    kind: Mapped[str] = mapped_column(String(8), nullable=False)
    asset_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("assets_asset.id", ondelete="CASCADE"), nullable=True
    )
    from_currency_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("assets_currency.id", ondelete="CASCADE"), nullable=True
    )
    to_currency_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("assets_currency.id", ondelete="CASCADE"), nullable=True
    )
    changed_from: Mapped[date] = mapped_column(Date, nullable=False)
    recorded_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
