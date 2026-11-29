"""FX-rate history repository for data access."""

from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert

from app.infrastructure.sql.repository import SQLRepository
from app.modules.assets.constants import SOURCE_MANUAL
from app.modules.assets.models.fx_rates import FxRate


class FxRateRepository(SQLRepository):
    """Repository for `FxRate` database operations."""

    def find(
        self, from_id: int, to_id: int, rate_date: date, source: str
    ) -> FxRate | None:
        stmt = select(FxRate).where(
            FxRate.from_currency_id == from_id,
            FxRate.to_currency_id == to_id,
            FxRate.rate_date == rate_date,
            FxRate.source == source,
        )
        return self.session.execute(stmt).scalar_one_or_none()

    def upsert(
        self,
        *,
        from_id: int,
        to_id: int,
        rate_date: date,
        rate: Decimal,
        source: str,
        is_synthetic: bool = False,
    ) -> FxRate:
        """Insert the observation, or overwrite the one with the same pair, day
        and source (idempotent)."""
        row = self.find(from_id, to_id, rate_date, source)
        if row is None:
            row = FxRate(
                from_currency_id=from_id,
                to_currency_id=to_id,
                rate_date=rate_date,
                rate=rate,
                source=source,
                is_synthetic=is_synthetic,
            )
            self.session.add(row)
        else:
            row.rate = rate
            row.is_synthetic = is_synthetic
            row.fetched_at = datetime.now().astimezone()
        self.flush()
        return row

    def upsert_many(
        self,
        *,
        from_id: int,
        to_id: int,
        source: str,
        is_synthetic: bool,
        rates: dict[date, Decimal],
    ) -> int:
        """Insert or overwrite many days of one pair and source in one statement
        (the rule of `upsert`, one round trip instead of one per day). Returns how
        many days were written."""
        if not rates:
            return 0
        statement = insert(FxRate).values(
            [
                {
                    "from_currency_id": from_id,
                    "to_currency_id": to_id,
                    "rate_date": day,
                    "rate": rate,
                    "source": source,
                    "is_synthetic": is_synthetic,
                }
                for day, rate in rates.items()
            ]
        )
        statement = statement.on_conflict_do_update(
            constraint="uq_assets_fx_rate_pair_date_source",
            set_={
                "rate": statement.excluded.rate,
                "is_synthetic": statement.excluded.is_synthetic,
                "fetched_at": func.now(),
            },
        )
        self.session.execute(statement)
        self.flush()
        return len(rates)

    def list_pair(
        self,
        from_id: int,
        to_id: int,
        *,
        from_date: date | None = None,
        to_date: date | None = None,
        source: str | None = None,
    ) -> list[FxRate]:
        """Observations of one directed pair, oldest first (inclusive bounds)."""
        stmt = select(FxRate).where(
            FxRate.from_currency_id == from_id, FxRate.to_currency_id == to_id
        )
        if from_date is not None:
            stmt = stmt.where(FxRate.rate_date >= from_date)
        if to_date is not None:
            stmt = stmt.where(FxRate.rate_date <= to_date)
        if source is not None:
            stmt = stmt.where(FxRate.source == source)
        stmt = stmt.order_by(FxRate.rate_date, FxRate.source)
        return list(self.session.execute(stmt).scalars())

    def latest_day_rows(
        self, from_id: int, to_id: int, as_of: date | None = None
    ) -> list[FxRate]:
        """Every source's row on the pair's most recent day (not after `as_of`);
        empty when it has no rate that old."""
        latest = select(func.max(FxRate.rate_date)).where(
            FxRate.from_currency_id == from_id, FxRate.to_currency_id == to_id
        )
        if as_of is not None:
            latest = latest.where(FxRate.rate_date <= as_of)
        stmt = select(FxRate).where(
            FxRate.from_currency_id == from_id,
            FxRate.to_currency_id == to_id,
            FxRate.rate_date == latest.scalar_subquery(),
        )
        return list(self.session.execute(stmt).scalars())

    def currency_ids_quoted_against(self, base_id: int) -> set[int]:
        """Currencies with at least one stored rate to or from `base_id`, in
        either direction (an inverse rate quotes the currency too)."""
        direct = select(FxRate.from_currency_id).where(FxRate.to_currency_id == base_id)
        inverse = select(FxRate.to_currency_id).where(
            FxRate.from_currency_id == base_id
        )
        rows = self.session.execute(direct.union(inverse)).scalars()
        return set(rows)

    def last_fetched_at(self) -> datetime | None:
        """When any provider last wrote a rate."""
        stmt = select(func.max(FxRate.fetched_at)).where(FxRate.source != SOURCE_MANUAL)
        return self.session.execute(stmt).scalar_one_or_none()
