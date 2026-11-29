from decimal import Decimal

from sqlalchemy import BigInteger, ForeignKey, Index, Numeric
from sqlalchemy.orm import Mapped, mapped_column

from app.infrastructure.sql.base import Base


class Lot(Base):
    """The shares one buy opened (business ADR-0002) - derived from the operations
    and rebuilt with them, never edited: what is left of the buy, at its unit cost
    (price plus the buy's fee per share, in the asset's currency) and the broker's
    FX rate of the day. A sell takes from the oldest lots of a position first."""

    __tablename__ = "portfolios_lot"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, index=True)
    portfolio_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("portfolios_portfolio.id", ondelete="CASCADE"),
        nullable=False,
    )
    asset_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("assets_asset.id"), nullable=False
    )
    # The buy that opened the lot; one lot per buy.
    open_operation_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("portfolios_operation.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
    )
    quantity_open: Mapped[Decimal] = mapped_column(Numeric(24, 9), nullable=False)
    quantity_remaining: Mapped[Decimal] = mapped_column(Numeric(24, 9), nullable=False)
    unit_cost: Mapped[Decimal] = mapped_column(Numeric(24, 9), nullable=False)
    fx_rate: Mapped[Decimal] = mapped_column(Numeric(18, 9), nullable=False)

    __table_args__ = (Index("ix_lot_portfolio_asset", "portfolio_id", "asset_id"),)


class LotConsumption(Base):
    """The slice of one lot a sell consumed: cost and proceeds in the asset's
    currency and in the portfolio's, so the realized profit of each sold share
    is known (derived like the lots)."""

    __tablename__ = "portfolios_lot_consumption"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, index=True)
    portfolio_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("portfolios_portfolio.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    lot_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("portfolios_lot.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    close_operation_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("portfolios_operation.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    asset_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("assets_asset.id"), nullable=False
    )
    quantity: Mapped[Decimal] = mapped_column(Numeric(24, 9), nullable=False)
    cost: Mapped[Decimal] = mapped_column(Numeric(24, 9), nullable=False)
    cost_in_portfolio: Mapped[Decimal] = mapped_column(Numeric(24, 9), nullable=False)
    proceeds: Mapped[Decimal] = mapped_column(Numeric(24, 9), nullable=False)
    proceeds_in_portfolio: Mapped[Decimal] = mapped_column(
        Numeric(24, 9), nullable=False
    )
