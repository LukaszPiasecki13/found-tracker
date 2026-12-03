"""Operation repository for data access. Owner-scoped reads join the
portfolio."""

from collections.abc import Collection, Sequence
from datetime import datetime
from decimal import Decimal

from sqlalchemy import Select, and_, exists, or_, select
from sqlalchemy.orm import contains_eager, joinedload, selectinload

from app.infrastructure.sql.repository import SQLRepository
from app.modules.assets.models import Asset
from app.modules.portfolios.exceptions import OperationNotFoundError
from app.modules.portfolios.models import Operation, Portfolio


def _with_asset() -> Select[tuple[Operation]]:
    """Operations with their asset (class and currency) - what the response
    and the vector metrics read."""
    return select(Operation).options(
        selectinload(Operation.asset).options(
            joinedload(Asset.currency), joinedload(Asset.asset_class)
        )
    )


class OperationRepository(SQLRepository):
    """Repository for Operation model database operations."""

    def list_by_owner(
        self, owner_id: int, portfolio_name: str | None = None
    ) -> list[Operation]:
        """The owner's operations, newest first (`operation_date`, then
        `created_at`); `portfolio_name` narrows to one portfolio. Each carries its
        portfolio and the portfolio's base currency, so reading them is no query
        per portfolio."""
        stmt = (
            _with_asset()
            .join(Portfolio, Operation.portfolio_id == Portfolio.id)
            .options(
                contains_eager(Operation.portfolio).joinedload(Portfolio.base_currency)
            )
            .where(Portfolio.owner_id == owner_id)
            .order_by(Operation.operation_date.desc(), Operation.created_at.desc())
        )
        if portfolio_name:
            stmt = stmt.where(Portfolio.name == portfolio_name)
        return list(self.session.execute(stmt).scalars())

    def list_by_portfolio(self, portfolio_id: int) -> list[Operation]:
        """The portfolio's history in the order the ledger replays it:
        `operation_date`, `created_at`, `id`; fresh from the database."""
        stmt = (
            select(Operation)
            .where(Operation.portfolio_id == portfolio_id)
            .order_by(
                Operation.operation_date.asc(),
                Operation.created_at.asc(),
                Operation.id.asc(),
            )
            .execution_options(populate_existing=True)
        )
        return list(self.session.execute(stmt).scalars())

    def list_by_portfolios(
        self, portfolio_ids: Sequence[int]
    ) -> dict[int, list[Operation]]:
        """`list_by_portfolio` of many portfolios in one query (and one for the
        assets): every requested id has an entry, empty for a portfolio without
        operations. The assets come with the operations."""
        history: dict[int, list[Operation]] = {pid: [] for pid in portfolio_ids}
        if not history:
            return history
        stmt = (
            _with_asset()
            .where(Operation.portfolio_id.in_(history))
            .order_by(
                Operation.portfolio_id,
                Operation.operation_date.asc(),
                Operation.created_at.asc(),
                Operation.id.asc(),
            )
            .execution_options(populate_existing=True)
        )
        for operation in self.session.execute(stmt).scalars():
            history[operation.portfolio_id].append(operation)
        return history

    def owner_has_operations(self, owner_id: int) -> bool:
        """Whether any of the owner's portfolios has an operation."""
        stmt = select(
            exists().where(
                Operation.portfolio_id == Portfolio.id, Portfolio.owner_id == owner_id
            )
        )
        return bool(self.session.execute(stmt).scalar())

    def portfolio_ids_with_asset(self, asset_id: int) -> list[int]:
        """The portfolios that ever traded or received income from the asset
        (any owner's: the caller is a background job, ADR-0016)."""
        stmt = (
            select(Operation.portfolio_id)
            .where(Operation.asset_id == asset_id)
            .distinct()
            .order_by(Operation.portfolio_id)
        )
        return list(self.session.scalars(stmt))

    def portfolio_ids_with_currency_pair(
        self, from_currency_id: int, to_currency_id: int
    ) -> list[int]:
        """The portfolios whose base currency is one of the pair and that hold an
        asset quoted in the other one: the ones a change of that rate moves."""
        stmt = (
            select(Operation.portfolio_id)
            .join(Portfolio, Operation.portfolio_id == Portfolio.id)
            .join(Asset, Operation.asset_id == Asset.id)
            .where(
                or_(
                    and_(
                        Portfolio.base_currency_id == from_currency_id,
                        Asset.currency_id == to_currency_id,
                    ),
                    and_(
                        Portfolio.base_currency_id == to_currency_id,
                        Asset.currency_id == from_currency_id,
                    ),
                )
            )
            .distinct()
            .order_by(Operation.portfolio_id)
        )
        return list(self.session.scalars(stmt))

    def list_by_import_batch(self, import_batch_id: int) -> list[Operation]:
        """The operations an import batch recorded."""
        stmt = (
            select(Operation)
            .where(Operation.import_batch_id == import_batch_id)
            .order_by(Operation.id.asc())
        )
        return list(self.session.execute(stmt).scalars())

    def existing_external_refs(
        self, portfolio_id: int, external_refs: Collection[str]
    ) -> set[str]:
        """Which of `external_refs` the portfolio already has an operation for."""
        if not external_refs:
            return set()
        stmt = select(Operation.external_ref).where(
            Operation.portfolio_id == portfolio_id,
            Operation.external_ref.in_(external_refs),
        )
        return {ref for ref in self.session.execute(stmt).scalars() if ref}

    def list_by_external_ref_prefix(
        self, portfolio_id: int, prefix: str
    ) -> list[Operation]:
        """The portfolio's operations whose `external_ref` starts with `prefix`
        (matched literally), in the order they were stored."""
        stmt = (
            select(Operation)
            .where(
                Operation.portfolio_id == portfolio_id,
                Operation.external_ref.startswith(prefix, autoescape=True),
            )
            .order_by(Operation.id.asc())
        )
        return list(self.session.execute(stmt).scalars())

    def find_owned(self, operation_id: int, owner_id: int) -> Operation | None:
        """The operation if it belongs to one of the owner's portfolios."""
        stmt = (
            _with_asset()
            .join(Portfolio, Operation.portfolio_id == Portfolio.id)
            .where(Operation.id == operation_id, Portfolio.owner_id == owner_id)
        )
        return self.session.execute(stmt).scalar_one_or_none()

    def get_owned(self, operation_id: int, owner_id: int) -> Operation:
        """Raises OperationNotFoundError (also for another owner's operation)."""
        operation = self.find_owned(operation_id, owner_id)
        if operation is None:
            raise OperationNotFoundError
        return operation

    def create(
        self,
        *,
        portfolio_id: int,
        asset_id: int | None,
        operation_type: str,
        quantity: Decimal,
        price: Decimal,
        amount: Decimal | None,
        fee: Decimal,
        fx_rate: Decimal,
        notes: str | None,
        operation_date: datetime,
        external_ref: str | None = None,
        import_batch_id: int | None = None,
        ratio: Decimal | None = None,
    ) -> Operation:
        """Create an operation; refreshed so stored (rounded) values and
        `created_at` are loaded."""
        operation = Operation(
            portfolio_id=portfolio_id,
            asset_id=asset_id,
            operation_type=operation_type,
            quantity=quantity,
            price=price,
            amount=amount,
            fee=fee,
            fx_rate=fx_rate,
            notes=notes,
            operation_date=operation_date,
            external_ref=external_ref,
            import_batch_id=import_batch_id,
            ratio=ratio,
        )
        return self.save_new(operation)

    def create_many(self, operations: Sequence[Operation]) -> list[Operation]:
        """Create multiple operations in one batch; operations are flushed
        together without individual refresh. Returns the list of operations."""
        self.session.add_all(operations)
        self.flush()
        return list(operations)

    def update(self, operation: Operation) -> Operation:
        """Write pending changes; refreshed so stored (rounded) values are
        loaded."""
        return self.persist(operation)

    def delete(self, operation: Operation) -> None:
        self.session.delete(operation)
        self.flush()
