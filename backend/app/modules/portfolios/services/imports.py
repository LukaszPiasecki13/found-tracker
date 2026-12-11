"""File imports (ADR-0018): upload a bank's export, review what it would record,
commit it as operations, or revert it.

`ImportService` knows no file format: a parser (a `core.import_parser` adapter
picked from the registry by `sniff`) turns bytes into source-neutral rows, and
everything here - resolving assets, validating, deduplicating, recording - works
on those. A new source is a new adapter plus an entry in the registry built in
`wiring.py`; nothing in this module changes.

Commit and revert are one transaction each (ADR-0008): `ImportService` holds it
and calls the no-commit cores of `OperationService`.
"""

from collections.abc import Sequence

from sqlalchemy.exc import IntegrityError

from app.core.import_parser import ImportParser
from app.core.security_reference import (
    ResolvedSecurityReference,
    SecurityReferenceProvider,
)
from app.modules.assets.services.assets import AssetService
from app.modules.portfolios.domain import (
    ImportRowStatus,
    ImportStatus,
)
from app.modules.portfolios.exceptions import (
    ConcurrentChangeError,
    ImportAlreadyUploadedError,
    ImportBatchNotFoundError,
    ImportBatchStateInvalidError,
    ImportFileTooLargeError,
    ImportUnresolvedRowsError,
)
from app.modules.portfolios.models import ImportBatch, ImportRow, Portfolio
from app.modules.portfolios.repositories.imports import ImportRepository
from app.modules.portfolios.schemas.imports import (
    ImportBatchResponse,
    ImportBatchSummaryResponse,
    ImportPreviewResponse,
    ImportRowResponse,
)
from app.modules.portfolios.services.import_mapping import (
    app_ticker,
    draft_from_payload,
    order_rows_for_replay,
)
from app.modules.portfolios.services.import_preparation import (
    ImportPreparer,
    PreparedImport,
)
from app.modules.portfolios.services.import_reconciliation import ImportReconciler
from app.modules.portfolios.services.operations import OperationDraft, OperationService
from app.modules.portfolios.services.portfolios import PortfolioService

MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024
_BLOCKING = frozenset({ImportRowStatus.UNRECOGNIZED, ImportRowStatus.ERROR})


class ImportService:
    """Imports of one owner's portfolios; another owner's portfolio or batch is
    reported as not found (404)."""

    def __init__(
        self,
        import_repo: ImportRepository,
        operation_service: OperationService,
        asset_service: AssetService,
        portfolio_service: PortfolioService,
        parsers: Sequence[ImportParser],
        security_reference_provider: SecurityReferenceProvider | None = None,
    ) -> None:
        self._imports = import_repo
        self._operations = operation_service
        self._assets = asset_service
        self._portfolios = portfolio_service
        self._preparer = ImportPreparer(
            operation_service,
            asset_service,
            parsers,
            security_reference_provider,
        )
        self._reconciler = ImportReconciler(operation_service, asset_service)

    # --- Reads ---

    def list_batches(
        self, portfolio_id: int, owner_id: int
    ) -> list[ImportBatchSummaryResponse]:
        self._portfolios.get_owned(portfolio_id, owner_id)
        batches = self._imports.list_by_portfolio(portfolio_id, owner_id)
        return [ImportBatchSummaryResponse.model_validate(b) for b in batches]

    def get_detail(
        self, batch_id: int, portfolio_id: int, owner_id: int
    ) -> ImportBatchResponse:
        """The batch with its rows and the reconciliation report."""
        return self._detail(self._owned_batch(batch_id, portfolio_id, owner_id))

    # --- Writes ---

    def preview(
        self, portfolio_id: int, owner_id: int, filename: str, content: bytes
    ) -> ImportPreviewResponse:
        """What importing the file would do: its rows with statuses and the
        reconciliation report. **Nothing is stored** - not the file, not the
        rows. Raises PortfolioNotFoundError, ImportFileTooLargeError,
        ImportParserUnknownError, ImportParseError."""
        prepared = self._prepare(portfolio_id, owner_id, filename, content)
        existing = self._imports.find_by_sha256(owner_id, prepared.digest)
        existing_batch_id = None
        existing_batch_portfolio_id = None
        if existing is not None and existing.status == ImportStatus.COMMITTED:
            existing_batch_id = existing.id
            existing_batch_portfolio_id = existing.portfolio_id
        # A transient batch (never added to a session) in the `draft` state: the
        # reconciler previews a draft as it would be once recorded.
        batch = ImportBatch(
            owner_id=owner_id,
            portfolio_id=portfolio_id,
            parser_id=prepared.parser_id,
            filename=filename[-255:],
            sha256=prepared.digest,
            status=ImportStatus.DRAFT.value,
            payload=prepared.payload,
            rows=prepared.rows,
        )
        return ImportPreviewResponse(
            parser_id=prepared.parser_id,
            filename=batch.filename,
            sha256=prepared.digest,
            existing_batch_id=existing_batch_id,
            existing_batch_portfolio_id=existing_batch_portfolio_id,
            rows=[ImportRowResponse.model_validate(row) for row in prepared.rows],
            reconciliation=self._reconciler.report(batch),
        )

    def confirm(
        self, portfolio_id: int, owner_id: int, filename: str, content: bytes
    ) -> ImportBatchResponse:
        """Import the file: the batch, its rows, the operations and the assets
        they need are stored in one transaction, with one rebuild of the
        portfolio. The same file again returns its batch (idempotent). Raises
        PortfolioNotFoundError, ImportFileTooLargeError, ImportParserUnknownError,
        ImportParseError, ImportAlreadyUploadedError (another portfolio's),
        ImportUnresolvedRowsError, ImportCommitRejectedError (the ledger refuses
        the history - nothing is stored), ConcurrentChangeError."""
        prepared = self._prepare(portfolio_id, owner_id, filename, content)
        existing = self._imports.find_by_sha256(owner_id, prepared.digest)
        if existing is not None and existing.status == ImportStatus.COMMITTED:
            if existing.portfolio_id != portfolio_id:
                raise ImportAlreadyUploadedError
            return self._detail(existing)
        blocking = [r.row_number for r in prepared.rows if r.row_status in _BLOCKING]
        if blocking:
            raise ImportUnresolvedRowsError(blocking)
        try:
            with self._imports.transaction():
                if existing is not None:  # a leftover that is not committed
                    self._imports.delete(existing)
                batch = self._imports.create(
                    owner_id=owner_id,
                    portfolio_id=portfolio_id,
                    parser_id=prepared.parser_id,
                    filename=filename[-255:],
                    sha256=prepared.digest,
                    file=content,
                    status=ImportStatus.COMMITTED.value,
                    payload=prepared.payload,
                    rows=prepared.rows,
                )
                portfolio = self._portfolios.get_owned(portfolio_id, owner_id)
                self._resolve_missing_assets(batch.rows, portfolio)
                ok_rows = order_rows_for_replay(
                    (r for r in batch.rows if r.row_status == ImportRowStatus.OK),
                    batch.parser_id,
                )
                created = self._operations.record_many_core(
                    [_draft(row) for row in ok_rows], portfolio_id, owner_id, batch.id
                )
                for row, operation in zip(ok_rows, created, strict=True):
                    row.operation_id = operation.id
                self._imports.update(batch)
        except IntegrityError as err:  # a source id recorded meanwhile
            raise ConcurrentChangeError from err
        return self._detail(self._owned_batch(batch.id, portfolio_id, owner_id))

    def revert(
        self, batch_id: int, portfolio_id: int, owner_id: int
    ) -> ImportBatchResponse:
        """Delete the operations the batch recorded, rebuild the portfolio and
            delete the batch itself (file and rows included).
        Raises ImportBatchStateInvalidError, ImportBatchHasEditsError (some
        operations were edited by hand - nothing is deleted),
        OperationRejectedError."""
        batch = self._owned_batch(batch_id, portfolio_id, owner_id)
        if batch.status != ImportStatus.COMMITTED:
            raise ImportBatchStateInvalidError(batch.status)
        with self._imports.transaction():
            for row in batch.rows:
                row.operation_id = None
            self._operations.revert_import_batch_core(
                batch.id, batch.portfolio_id, owner_id
            )
            # Nothing of an undone import stays: the batch, its file and its
            # rows go with its operations. The answer says what happened.
            response = ImportBatchResponse.model_validate(batch).model_copy(
                update={"status": ImportStatus.REVERTED.value, "reconciliation": None}
            )
            self._imports.delete(batch)
        return response

    # --- Preparing a file ---

    def _prepare(
        self, portfolio_id: int, owner_id: int, filename: str, content: bytes
    ) -> PreparedImport:
        """Check ownership and size, then parse and classify; touches nothing."""
        portfolio = self._portfolios.get_owned(portfolio_id, owner_id)
        if len(content) > MAX_IMPORT_FILE_BYTES:
            raise ImportFileTooLargeError(MAX_IMPORT_FILE_BYTES)
        return self._preparer.prepare(
            portfolio_id, owner_id, filename, content, portfolio.start_date
        )

    # --- Assets ---

    def _resolve_missing_assets(
        self, rows: Sequence[ImportRow], portfolio: Portfolio
    ) -> None:
        """Create any assets that rows reference but do not yet exist in the
        database. For each OK row with asset_id=None, looks up the asset by app
        ticker and creates it if needed, using the asset_class from the payload
        or defaulting to "Stock". Raises ImportUnresolvedRowsError if a required
        asset is already archived."""
        # The rows that carry an ISIN go first: a dividend names only the ticker,
        # and it must not be the one that creates the asset without its ISIN.
        ok_rows = sorted(
            (r for r in rows if r.row_status == ImportRowStatus.OK),
            key=lambda r: r.payload.get("isin") is None,
        )
        ticker_cache: dict[str, tuple[int, str | None]] = {}
        failed_rows: list[int] = []
        for row in ok_rows:
            reference_data = row.payload.get("security_reference")
            if row.asset_id is not None and reference_data is None:
                continue
            ticker_str = row.payload.get("ticker")
            if not ticker_str:
                continue
            app_tick = app_ticker(ticker_str, row.payload.get("exchange_hint"))
            isin = row.payload.get("isin")
            if isin is not None and not isinstance(isin, str):
                failed_rows.append(row.row_number)
                continue
            if app_tick not in ticker_cache:
                asset_class_name = row.payload.get("asset_class") or "Stock"
                if reference_data is None:
                    asset = self._assets.get_or_create_by_ticker(
                        app_tick,
                        asset_class_name=asset_class_name,
                        fallback_currency_id=portfolio.base_currency_id,
                    )
                elif isinstance(reference_data, dict) and isinstance(isin, str):
                    reference = ResolvedSecurityReference(
                        name=reference_data.get("name", ticker_str),
                        currency=reference_data.get("currency", ""),
                        exchange=reference_data.get("exchange"),
                        mic=reference_data.get("mic"),
                        country=reference_data.get("country"),
                        asset_type=reference_data.get("asset_type", "stock"),
                    )
                    asset = self._assets.get_or_create_from_reference(
                        app_tick,
                        isin=isin,
                        asset_class_name=asset_class_name,
                        reference=reference,
                    )
                else:
                    failed_rows.append(row.row_number)
                    continue
                if asset.archived_at is not None:
                    failed_rows.append(row.row_number)
                else:
                    ticker_cache[app_tick] = (asset.id, isin)
            if app_tick in ticker_cache:
                asset_id, cached_isin = ticker_cache[app_tick]
                # A row without an ISIN does not contradict the ticker's ISIN.
                if None not in (cached_isin, isin) and cached_isin != isin:
                    failed_rows.append(row.row_number)
                else:
                    row.asset_id = asset_id
        if failed_rows:
            raise ImportUnresolvedRowsError(sorted(failed_rows))

    # --- Read model ---

    def _owned_batch(
        self, batch_id: int, portfolio_id: int, owner_id: int
    ) -> ImportBatch:
        batch = self._imports.get_owned(batch_id, owner_id)
        if batch.portfolio_id != portfolio_id:
            raise ImportBatchNotFoundError
        return batch

    def _detail(self, batch: ImportBatch) -> ImportBatchResponse:
        response = ImportBatchResponse.model_validate(batch)
        response.reconciliation = self._reconciler.report(batch)
        return response


def _draft(row: ImportRow) -> OperationDraft:
    return draft_from_payload(row.row_number, row.payload, row.asset_id)
