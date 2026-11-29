"""Operations on `portfolios` that run outside an HTTP request (ADR-0002): the
one-off rebuild of the derived state of every portfolio.

Run it once after the migration that added the FIFO lots (business ADR-0002):
positions stored before it have no cost from lots yet and are valued at their
average until their portfolio is rebuilt. Idempotent.

    python -m app.modules.portfolios.entrypoints
"""

from app.core.dependencies import SessionScope, session_scope
from app.modules.portfolios.wiring import build_operation_service


def rebuild_all_portfolios(scope: SessionScope = session_scope) -> int:
    """Rebuild cash, positions and FIFO lots of every portfolio from its operations;
    returns how many were rebuilt."""
    with scope() as session:
        return build_operation_service(session).rebuild_all()


if __name__ == "__main__":
    print(f"Rebuilt {rebuild_all_portfolios()} portfolios")
