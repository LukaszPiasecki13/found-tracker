from sqlalchemy import BigInteger, CheckConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.infrastructure.sql.base import Base


class MarketCursor(Base):
    """How far the portfolios have read the price and rate changes of `assets`
    (`assets_price_change.id`, ADR-0016 item 4): the one row (`id` = 1), locked
    while changes are turned into `Portfolio.dirty_from` marks."""

    __tablename__ = "portfolios_market_cursor"
    __table_args__ = (
        CheckConstraint("id = 1", name="ck_portfolios_market_cursor_one"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=False)
    last_change_id: Mapped[int] = mapped_column(
        BigInteger, nullable=False, default=0, server_default="0"
    )
