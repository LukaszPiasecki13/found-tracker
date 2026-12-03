from datetime import date, datetime
from decimal import Decimal
from typing import TYPE_CHECKING

from sqlalchemy import (
    BigInteger,
    Boolean,
    Date,
    DateTime,
    ForeignKey,
    Numeric,
    SmallInteger,
    String,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.infrastructure.sql.base import Base
from app.modules.portfolios.domain import SERIES_VERSION

if TYPE_CHECKING:
    from app.modules.assets.models.currencies import Currency
    from app.modules.core_data.models.user import User
    from app.modules.portfolios.models.operation import Operation
    from app.modules.portfolios.models.position import Position


class Portfolio(Base):
    __tablename__ = "portfolios_portfolio"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, index=True)
    owner_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    base_currency_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("assets_currency.id"), nullable=False
    )

    cash_balance: Mapped[Decimal] = mapped_column(
        Numeric(18, 3), nullable=False, default=Decimal("0")
    )
    total_deposited: Mapped[Decimal] = mapped_column(
        Numeric(18, 3), nullable=False, default=Decimal("0")
    )

    # The first day the portfolio's history is tracked from; `None`: no cut-off.
    # Set while the portfolio is empty (the opening balance stands in for what
    # came before).
    start_date: Mapped[date | None] = mapped_column(Date, nullable=True)

    # Days from this one on are out of date in `portfolios_daily` (ADR-0016);
    # `None`: the stored days are current.
    dirty_from: Mapped[date | None] = mapped_column(Date, nullable=True)

    # The version of the chart series stored for this portfolio (ADR-0025): below
    # `SERIES_VERSION` they are missing or out of date and are rebuilt from the
    # first day. A portfolio that existed before the series is 0 (the server
    # default); a new one starts current.
    series_version: Mapped[int] = mapped_column(
        SmallInteger, nullable=False, default=SERIES_VERSION, server_default=text("0")
    )

    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    owner: Mapped[User] = relationship()
    base_currency: Mapped[Currency] = relationship()
    positions: Mapped[list[Position]] = relationship(
        back_populates="portfolio", cascade="all, delete-orphan"
    )
    operations: Mapped[list[Operation]] = relationship(
        back_populates="portfolio", cascade="all, delete-orphan"
    )

    __table_args__ = (
        UniqueConstraint("owner_id", "name", name="unique_portfolio_per_user"),
    )
