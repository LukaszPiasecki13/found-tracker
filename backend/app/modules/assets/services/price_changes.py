"""Reading the log of manual price and rate corrections (ADR-0016 item 4).

`assets` only records the changes (`PriceService`, `FxRateService`, in the
transaction of the correction); whoever derives data from the history reads them
here with a cursor of its own and decides what they invalidate. `assets` imports
nothing of its readers (ADR-0013)."""

from app.modules.assets.models.price_change import PriceChange
from app.modules.assets.repositories.price_changes import PriceChangeRepository


class PriceChangeService:
    """Read model of the correction log."""

    def __init__(self, change_repository: PriceChangeRepository) -> None:
        self._changes = change_repository

    def list_after(self, after_id: int, limit: int = 1000) -> list[PriceChange]:
        """Changes recorded after the one with id `after_id`, oldest first."""
        return self._changes.list_after(after_id, limit)

    def latest_id(self) -> int:
        """The id of the newest change (0: none yet)."""
        return self._changes.latest_id()
