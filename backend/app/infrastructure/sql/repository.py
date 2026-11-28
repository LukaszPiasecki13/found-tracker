"""Shared SQL repository transaction boundary (ADR-0001)."""

from collections.abc import Generator
from contextlib import contextmanager

from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session


class SQLRepository:
    """Own SQLAlchemy access so services never depend on Session.

    Repository methods only `add`/`flush`; the commit boundary is the
    service's `with self._repo.transaction():`.
    """

    def __init__(self, session: Session):
        self.session = session

    @contextmanager
    def transaction(self) -> Generator[None]:
        """Commit the enclosed unit of work, rolling back on any exception.

        Replaces the try/except/rollback/raise block that every write path
        would otherwise repeat verbatim. A failing commit (a unique index hit at
        flush, a serialization failure) is rolled back too, so the session is
        usable again for the caller's follow-up reads (`_raise_if_taken`).
        """
        try:
            yield
            self.commit()
        except Exception:
            self.rollback()
            raise

    @contextmanager
    def recover_on_db_error(self) -> Generator[None]:
        """For reads outside `transaction()` whose failure the caller tolerates:
        a failed statement (a statement timeout, a lock) leaves the database
        transaction aborted, and every later query of the session would fail
        with it. Roll back on a database error, then re-raise it. Commits
        nothing."""
        try:
            yield
        except SQLAlchemyError:
            self.rollback()
            raise

    @contextmanager
    def savepoint(self) -> Generator[None]:
        """Nested transaction: an exception rolls back only the enclosed work.

        For a unit inside an already-open `transaction()` that must not poison
        the others.
        """
        with self.session.begin_nested():
            yield

    def flush(self) -> None:
        self.session.flush()

    def commit(self) -> None:
        self.session.commit()

    def rollback(self) -> None:
        self.session.rollback()

    def refresh(self, entity: object) -> None:
        self.session.refresh(entity)

    def persist[T](self, entity: T) -> T:
        """Write the entity's pending changes and reload it, so values the
        database rounded or generated (`updated_at`, ...) are in the object."""
        self.flush()
        self.refresh(entity)
        return entity

    def save_new[T](self, entity: T) -> T:
        """Add a new entity to the session, then `persist` it."""
        self.session.add(entity)
        return self.persist(entity)
