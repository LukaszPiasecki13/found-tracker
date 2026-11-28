"""Small helpers shared by every layer."""

from datetime import UTC, date, datetime


def utc_today() -> date:
    """Today's calendar day in UTC - the application's one notion of "today".

    Every day the backend stores or compares (a price or rate written by a
    refresh, the day of an operation, the last day of a snapshot, the daily
    job's key) is a UTC day. A server-local `date.today()` next to UTC dates
    would disagree for an hour or two around midnight and file a write under the
    wrong day."""
    return datetime.now(UTC).date()
