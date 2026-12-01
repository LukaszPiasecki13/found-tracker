"""Daily rows of a portfolio (`portfolios_daily`, ADR-0016); derived data."""

from collections.abc import Iterable, Mapping, Sequence
from datetime import date

from sqlalchemy import and_, delete, or_, select

from app.infrastructure.sql.repository import SQLRepository
from app.modules.portfolios.models import PortfolioDaily


class DailyRepository(SQLRepository):
    """Repository for PortfolioDaily; the portfolio's owner is checked by the
    caller (it reads the portfolio first)."""

    def last_row(
        self, portfolio_id: int, *, before: date | None = None
    ) -> PortfolioDaily | None:
        """The latest stored day, or the latest one strictly before `before`."""
        stmt = (
            select(PortfolioDaily)
            .where(PortfolioDaily.portfolio_id == portfolio_id)
            .order_by(PortfolioDaily.day.desc())
            .limit(1)
        )
        if before is not None:
            stmt = stmt.where(PortfolioDaily.day < before)
        return self.session.execute(stmt).scalar_one_or_none()

    def last_rows(
        self,
        portfolio_ids: Sequence[int],
        *,
        before: Mapping[int, date] | None = None,
    ) -> dict[int, PortfolioDaily]:
        """`last_row` of many portfolios in one query: the latest stored day of
        each, or for an id in `before` the latest one strictly before its date.
        A portfolio without such a row is absent."""
        if not portfolio_ids:
            return {}
        limits = {
            pid: day for pid, day in (before or {}).items() if pid in portfolio_ids
        }
        unlimited = [pid for pid in portfolio_ids if pid not in limits]
        conditions = [
            and_(PortfolioDaily.portfolio_id == pid, PortfolioDaily.day < day)
            for pid, day in limits.items()
        ]
        if unlimited:
            conditions.append(PortfolioDaily.portfolio_id.in_(unlimited))
        stmt = (
            select(PortfolioDaily)
            .where(or_(*conditions))
            .distinct(PortfolioDaily.portfolio_id)
            .order_by(PortfolioDaily.portfolio_id, PortfolioDaily.day.desc())
        )
        return {row.portfolio_id: row for row in self.session.execute(stmt).scalars()}

    def list_range(
        self, portfolio_ids: Sequence[int], first_day: date, last_day: date
    ) -> dict[int, list[PortfolioDaily]]:
        """The stored days `first_day..last_day` (inclusive) of many portfolios in
        one query, each portfolio's rows in day order; every requested id has an
        entry, empty when it has no row in the range."""
        rows: dict[int, list[PortfolioDaily]] = {pid: [] for pid in portfolio_ids}
        if not portfolio_ids or first_day > last_day:
            return rows
        stmt = (
            select(PortfolioDaily)
            .where(
                PortfolioDaily.portfolio_id.in_(portfolio_ids),
                PortfolioDaily.day >= first_day,
                PortfolioDaily.day <= last_day,
            )
            .order_by(PortfolioDaily.portfolio_id, PortfolioDaily.day)
        )
        for row in self.session.scalars(stmt):
            rows[row.portfolio_id].append(row)
        return rows

    def delete_from(self, portfolio_id: int, day: date) -> None:
        """Delete the rows from `day` on (inclusive)."""
        self.session.execute(
            delete(PortfolioDaily).where(
                PortfolioDaily.portfolio_id == portfolio_id,
                PortfolioDaily.day >= day,
            )
        )

    def add_many(self, rows: Iterable[PortfolioDaily]) -> None:
        self.session.add_all(rows)
        self.flush()
