"""The cursor of the price and rate changes read so far (ADR-0016 item 4)."""

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from app.infrastructure.sql.repository import SQLRepository
from app.modules.portfolios.models import MarketCursor

_ROW_ID = 1


class MarketCursorRepository(SQLRepository):
    """Repository for the one `MarketCursor` row; the service decides the
    transaction, and the lock lasts until it ends."""

    def lock(self) -> MarketCursor:
        """The cursor row, locked until the transaction ends so two processes never
        turn the same changes into marks at once. The row is created on first use:
        `INSERT ... ON CONFLICT DO NOTHING` first (two first callers cannot both
        insert), then `SELECT ... FOR UPDATE`."""
        self.session.execute(
            insert(MarketCursor)
            .values(id=_ROW_ID, last_change_id=0)
            .on_conflict_do_nothing(index_elements=[MarketCursor.id])
        )
        stmt = (
            select(MarketCursor)
            .where(MarketCursor.id == _ROW_ID)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return self.session.execute(stmt).scalar_one()

    def advance(self, last_change_id: int) -> None:
        """Move the cursor to `last_change_id`; it never moves back."""
        cursor = self.lock()
        if last_change_id > cursor.last_change_id:
            cursor.last_change_id = last_change_id
        self.flush()

    def current(self) -> int:
        """The cursor's position without locking it (0 when never used)."""
        value = self.session.scalar(
            select(MarketCursor.last_change_id).where(MarketCursor.id == _ROW_ID)
        )
        return int(value or 0)
