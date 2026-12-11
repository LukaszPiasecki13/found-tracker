"""CSV export adapter from DM BOŚ (Polish bank) for ImportParser port.

Operations parsed from legacy and current BOŚ CSV exports.
Uses only stdlib (csv, re, datetime, decimal).
Encoding: UTF-8 with BOM or Windows-1250 fallback.
"""

import re
from csv import DictReader
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation
from hashlib import md5

from app.core.import_parser import (
    ImportExpectations,
    ImportParseError,
    ImportParser,
    ParsedRow,
    ParseIssue,
    ParseResult,
)
from app.infrastructure.import_parsers.bos_currency import (
    BASE_CURRENCY,
    Conversion,
    ExchangeResult,
    ForeignCash,
    ForeignRow,
    value_foreign_cash,
)

# The export names no exchange, so each listed ticker gets the suffix its Yahoo
# symbol needs (verified for every instrument in the example file). Other tickers,
# e.g. US stocks, stay bare.
_EXCHANGE_BY_TICKER: dict[str, str] = {
    "PZU": "PL",
    "XTB": "PL",
    "DNP": "PL",
    "ETFBM40TR": "PL",
    "ETFBS80TR": "PL",
    "SXR8": "DE",
    "LYMS": "DE",
    "DTLA": "L",
    "ANXU": "L",
}


_BASE_CURRENCY = BASE_CURRENCY
# "Wymiana waluty PLN/USD 3.6118": one conversion, listed as two rows (one per leg).
_EXCHANGE_TITLE = re.compile(r"^Wymiana waluty\s+[A-Z]+/[A-Z]+\s+[\d,.]+$")
_GROSZ = Decimal("0.01")
_LEGACY_COLUMNS = {
    "Data",
    "Rachunek",
    "Waluta",
    "Tytuł operacji",
    "Wartość",
}
_HISTORY_COLUMNS = {"data", "tytuł operacji", "szczegóły", "kwota"}
_HISTORY_CURRENCY_COLUMNS = _HISTORY_COLUMNS | {"waluta"}


def _listing(ticker: str) -> tuple[str, str | None]:
    """The source ticker with its exchange suffix, and the exchange code."""
    exchange = _EXCHANGE_BY_TICKER.get(ticker)
    if exchange is None:
        return ticker, None
    return f"{ticker}.{exchange}", exchange


class BosParser(ImportParser):
    """Reads CSV exports from DM BOŚ (Polish bank)."""

    parser_id: str = "bos"

    def sniff(self, filename: str, content: bytes) -> bool:
        """Detect if content is a BOŚ CSV file by checking filename and header.

        Returns False if file does not end with .csv, if decoding fails, or if
        the header does not match expected columns.
        Never raises.
        """
        try:
            if not filename.lower().endswith(".csv"):
                return False

            # Try UTF-8 first (with BOM), fallback to Windows-1250
            text: str
            try:
                text = content.decode("utf-8-sig")
            except UnicodeDecodeError:
                try:
                    text = content.decode("windows-1250")
                except UnicodeDecodeError:
                    return False

            lines = text.split("\n")
            if not lines:
                return False

            # Parse first line as CSV header manually
            header_fields = lines[0].strip().split(";")
            if not header_fields:
                return False

            actual_columns = set(header_fields)
            return actual_columns in (
                _LEGACY_COLUMNS,
                _HISTORY_COLUMNS,
                _HISTORY_CURRENCY_COLUMNS,
            )
        except Exception:
            return False

    def parse(self, content: bytes) -> ParseResult:
        """Parse BOŚ CSV into ParseResult with rows, issues, and expectations.

        Raises ImportParseError if the file structure is invalid (bad header).
        Individual row issues are captured in ParseIssue without exception.
        """
        # Decode content
        text: str
        try:
            try:
                text = content.decode("utf-8-sig")
            except UnicodeDecodeError:
                text = content.decode("windows-1250")
        except UnicodeDecodeError as err:
            msg = "File encoding is not UTF-8 or Windows-1250"
            raise ImportParseError(msg) from err

        lines = text.strip().split("\n")
        if not lines:
            raise ImportParseError("File is empty")

        # Parse header manually
        header_fields = lines[0].strip().split(";")
        columns = set(header_fields)
        if columns not in (
            _LEGACY_COLUMNS,
            _HISTORY_COLUMNS,
            _HISTORY_CURRENCY_COLUMNS,
        ):
            raise ImportParseError(
                "CSV header mismatch. Expected a supported BOŚ export header"
            )
        is_history_export = columns in (
            _HISTORY_COLUMNS,
            _HISTORY_CURRENCY_COLUMNS,
        )

        # Convert data lines to dict rows (skip header, handle empty lines)
        raw_rows: list[dict[str, str]] = []
        for line in lines[1:]:
            if not line.strip():
                continue
            # Use DictReader to parse each line individually
            # Use restval="" to avoid None for missing fields
            row_reader = DictReader(
                [line],
                fieldnames=header_fields,
                delimiter=";",
                restval="",
            )
            row = next(row_reader, None)
            if row is not None:
                if is_history_export:
                    title = row.get("tytuł operacji", "").strip()
                    details = row.get("szczegóły", "").strip()
                    row = {
                        "Data": row.get("data", ""),
                        "Waluta": row.get("waluta", _BASE_CURRENCY),
                        "Tytuł operacji": " ".join(
                            part for part in (title, details) if part
                        ),
                        "Wartość": row.get("kwota", ""),
                        "_history_export": "true",
                    }
                raw_rows.append(row)

        # A conversion is two rows and no operation; together they price the
        # foreign cash of every other row (see `bos_currency`).
        conversions = self._currency_exchanges(raw_rows)
        skip_indices = {
            index for pair in conversions for index in (pair.row_out, pair.row_in)
        } | self._empty_exchanges(raw_rows)
        foreign = self._value_foreign_cash(raw_rows, conversions, skip_indices)

        # Process rows
        parsed_rows: list[ParsedRow] = []
        issues: list[ParseIssue] = []
        open_positions: dict[str, Decimal] = {}

        for idx, raw_row in enumerate(raw_rows):
            if idx in skip_indices:
                continue

            row_number = idx + 2  # +1 for header, +1 for 1-based indexing
            self._process_data_row(
                raw_row,
                row_number,
                parsed_rows,
                issues,
                open_positions,
                foreign.pln_amounts.get(idx),
                tickerless=raw_row.get("_history_export") == "true",
            )
        parsed_rows.extend(
            self._exchange_result_row(result) for result in foreign.exchange_results
        )

        # Generate stable external_refs for rows without natural ID
        parsed_rows = self._stable_refs(parsed_rows)

        # Build expectations
        expectations = ImportExpectations(
            # A history export names no ticker on a trade: it says nothing
            # about what is held, which is not "nothing is held".
            open_positions=open_positions or None,
            cash_total=None,
            closed_profit=None,
        )

        return ParseResult(rows=parsed_rows, issues=issues, expectations=expectations)

    @staticmethod
    def _parse_date(date_str: str) -> datetime | None:
        """Parse supported BOŚ date formats to UTC datetime.

        Returns None if format is invalid.
        """
        for date_format in ("%Y-%m-%d", "%d.%m.%Y"):
            try:
                return datetime.strptime(date_str, date_format).replace(tzinfo=UTC)
            except ValueError:
                continue
        return None

    @staticmethod
    def _parse_amount(amount_str: str) -> Decimal | None:
        """Parse amount string (decimal separator , or .) to Decimal.

        Returns None if parsing fails or value is NaN/Infinity.
        """
        if not amount_str:
            return None
        try:
            # Normalize: replace , with .
            normalized = amount_str.replace(",", ".")
            number = Decimal(normalized)
            # Reject NaN and Infinity
            if not number.is_finite():
                return None
            return number
        except InvalidOperation:
            return None

    @staticmethod
    def _extract_ticker(title: str) -> str | None:
        """Extract ticker from transaction title.

        Example: 'Rozliczenie transakcji kupna: NAME (ISIN) TICKER QUANTITY x PRICE'
        Returns the ticker symbol or None if not found.
        """
        # Pattern: ) followed by spaces, then ticker (letters/digits/dots),
        # then space/digit
        match = re.search(r"\)\s+([A-Z0-9.]+)\s+[\d.]+\s+x", title)
        if match:
            return match.group(1)
        return None

    @staticmethod
    def _title(row: dict[str, str]) -> str:
        return row.get("Tytuł operacji", "").strip()

    @classmethod
    def _currency_exchanges(cls, rows: list[dict[str, str]]) -> list[Conversion]:
        """The conversions of the file: two rows of one day and title, in different
        currencies, one leaving (negative) and one arriving (positive). An exchange
        row without such a partner is no conversion: it is reported as unrecognized
        when the rows are processed."""
        conversions: list[Conversion] = []
        taken: set[int] = set()
        for i, row in enumerate(rows):
            if i in taken or not _EXCHANGE_TITLE.match(cls._title(row)):
                continue
            for j in range(i + 1, len(rows)):
                if j in taken:
                    continue
                conversion = cls._conversion_of(i, row, j, rows[j])
                if conversion is not None:
                    conversions.append(conversion)
                    taken.update((i, j))
                    break
        return conversions

    @classmethod
    def _empty_exchanges(cls, rows: list[dict[str, str]]) -> set[int]:
        """Exchange rows of nothing: no leg to pair and nothing to book."""
        return {
            index
            for index, row in enumerate(rows)
            if _EXCHANGE_TITLE.match(cls._title(row))
            and cls._parse_amount(row.get("Wartość", "").strip()) == 0
        }

    @classmethod
    def _conversion_of(
        cls, i: int, first: dict[str, str], j: int, second: dict[str, str]
    ) -> Conversion | None:
        """The conversion the two rows make, `None` when they are not its legs."""
        date = first.get("Data", "").strip()
        if (
            cls._title(first) != cls._title(second)
            or date != second.get("Data", "").strip()
        ):
            return None
        day = cls._parse_date(date)
        amount_first = cls._parse_amount(first.get("Wartość", "").strip())
        amount_second = cls._parse_amount(second.get("Wartość", "").strip())
        currency_first = first.get("Waluta", "").strip()
        currency_second = second.get("Waluta", "").strip()
        if (
            day is None
            or amount_first is None
            or amount_second is None
            or currency_first == currency_second
            or amount_first * amount_second >= 0
        ):
            return None
        out_leg, in_leg = sorted(
            [(i, currency_first, amount_first), (j, currency_second, amount_second)],
            key=lambda leg: leg[2],
        )
        return Conversion(
            row_out=out_leg[0],
            row_in=in_leg[0],
            day=day,
            currency_out=out_leg[1],
            amount_out=-out_leg[2],
            currency_in=in_leg[1],
            amount_in=in_leg[2],
        )

    @classmethod
    def _value_foreign_cash(
        cls,
        rows: list[dict[str, str]],
        conversions: list[Conversion],
        conversion_rows: set[int],
    ) -> ForeignCash:
        """The PLN value of every row in a foreign currency, from the conversions."""
        foreign: list[ForeignRow] = []
        for index, row in enumerate(rows):
            currency = row.get("Waluta", "").strip()
            if (
                currency == _BASE_CURRENCY
                or index in conversion_rows
                or _EXCHANGE_TITLE.match(cls._title(row))
            ):
                continue
            day = cls._parse_date(row.get("Data", "").strip())
            amount = cls._parse_amount(row.get("Wartość", "").strip())
            if day is not None and amount is not None:
                foreign.append(ForeignRow(index, day, currency, amount))
        return value_foreign_cash(conversions, foreign)

    @staticmethod
    def _exchange_result_row(result: ExchangeResult) -> ParsedRow:
        """What a conversion into PLN brought above (income) or below (cost) the PLN
        the foreign cash had cost, as a cash row without an asset."""
        return ParsedRow(
            row_number=result.row_index + 2,
            operation_type="interest" if result.amount > 0 else "fee",
            operation_date=result.day,
            amount=abs(result.amount),
            external_ref="",
            notes=f"Exchange result {result.currency}/PLN",
        )

    def _parse_operation(
        self,
        title: str,
        amount: Decimal,
        operation_date: datetime,
        currency: str,
        row_number: int,
        *,
        tickerless: bool = False,
    ) -> ParsedRow | ParseIssue | None:
        """Parse operation type and fields from title.

        Returns ParsedRow, ParseIssue, or None if pattern doesn't match.

        Regexes use atomic patterns (no nested quantifiers) to prevent ReDoS.
        """
        # Normalize whitespace to prevent ReDoS on long titles
        title = " ".join(title.split())

        # Pattern 1: Deposit "Przelew do DM BOŚ"
        if re.match(r"^Przelew do DM BOŚ$", title):
            return ParsedRow(
                row_number=row_number,
                operation_type="deposit",
                operation_date=operation_date,
                amount=abs(amount),
                external_ref="",  # Will be set by _stable_refs
                ticker=None,
                quantity=Decimal("0"),
                price=Decimal("0"),
                notes="",
            )

        # Pattern 2: Withdrawal "Zwrot nadpłaty - ..."
        match = re.match(r"^Zwrot nadpłaty\s+-\s+(.+)$", title)
        if match:
            return ParsedRow(
                row_number=row_number,
                operation_type="withdrawal",
                operation_date=operation_date,
                amount=abs(amount),
                external_ref="",
                ticker=None,
                quantity=Decimal("0"),
                price=Decimal("0"),
                notes=match.group(1),
            )

        # Try buy transaction
        if result := self._try_buy(
            title, amount, operation_date, row_number, tickerless=tickerless
        ):
            return result

        # Try sell transaction
        if result := self._try_sell(
            title, amount, operation_date, row_number, tickerless=tickerless
        ):
            return result

        # Try dividend (brutto or netto)
        if result := self._try_dividends(title, amount, operation_date, row_number):
            return result

        # Try fee
        if result := self._try_fee(title, amount, operation_date, row_number):
            return result

        # No pattern matched
        return ParseIssue(
            row_number=row_number,
            message=f"Unrecognized operation type: {title}",
            raw={"title": title},
        )

    def _process_data_row(
        self,
        raw_row: dict[str, str],
        row_number: int,
        parsed_rows: list[ParsedRow],
        issues: list[ParseIssue],
        open_positions: dict[str, Decimal],
        pln_amount: Decimal | None,
        *,
        tickerless: bool = False,
    ) -> None:
        """Process a single CSV row; update parsed_rows, issues, and positions.
        `pln_amount` is the row's amount in PLN when it is in a foreign currency
        (`None`: the file gives no rate to value it)."""
        # Parse date
        date_str = raw_row.get("Data", "").strip()
        operation_date = self._parse_date(date_str)
        if operation_date is None:
            issues.append(
                ParseIssue(
                    row_number=row_number,
                    message=f"Invalid date format: {date_str}",
                    raw=raw_row,
                )
            )
            return

        # Parse amount
        amount_str = raw_row.get("Wartość", "").strip()
        amount = self._parse_amount(amount_str)
        if amount is None:
            issues.append(
                ParseIssue(
                    row_number=row_number,
                    message=f"Invalid amount format: {amount_str}",
                    raw=raw_row,
                )
            )
            return

        currency = raw_row.get("Waluta", "").strip()
        title = self._title(raw_row)
        # An exchange row that got here has no partner: `_parse_operation` reports it.
        if currency != _BASE_CURRENCY and not _EXCHANGE_TITLE.match(title):
            # The amount is in the row's currency (USD, EUR); the portfolio books PLN.
            if pln_amount is None:
                issues.append(
                    ParseIssue(
                        row_number=row_number,
                        message=f"No PLN rate for {currency} in the file",
                        raw=raw_row,
                    )
                )
                return
            amount = pln_amount

        # Try to match operation type
        result = self._parse_operation(
            title,
            amount,
            operation_date,
            currency,
            row_number,
            tickerless=tickerless,
        )
        if isinstance(result, ParseIssue):
            issues.append(result)
        elif result is not None:
            parsed_row = result
            parsed_rows.append(parsed_row)

            # Track open positions for buy/sell
            if parsed_row.operation_type in ("buy", "sell"):
                ticker = parsed_row.ticker
                if ticker:
                    current = open_positions.get(ticker, Decimal("0"))
                    if parsed_row.operation_type == "buy":
                        open_positions[ticker] = current + parsed_row.quantity
                    else:  # sell
                        open_positions[ticker] = current - parsed_row.quantity

    def _try_buy(
        self,
        title: str,
        amount: Decimal,
        operation_date: datetime,
        row_number: int,
        *,
        tickerless: bool = False,
    ) -> ParsedRow | ParseIssue | None:
        """Try to parse buy transaction."""
        if tickerless:
            match = re.match(
                r"^Rozliczenie transakcji kupna:\s*(.+?) "
                r"\(([A-Z0-9]{12})\) ([\d,.]+) x ([\d,.]+) "
                r"([A-Z]{3}) nr (\S+)$",
                title,
            )
            if match:
                return self._build_trade_row(
                    "buy",
                    None,
                    match.group(3).replace(",", "."),
                    match.group(4).replace(",", "."),
                    match.group(6),
                    amount,
                    operation_date,
                    row_number,
                    title,
                    isin=match.group(2),
                    price_currency=match.group(5),
                )
            return None

        # Try full format first: NAME (ISIN) TICKER QTY x PRICE
        match = re.match(
            r"^Rozliczenie transakcji kupna: ([^(]+) \(([A-Z0-9]{12})\) "
            r"([A-Z0-9.]+) ([\d,.]+) x ([\d,.]+) ([A-Z]+).*nr (\S+)$",
            title,
        )
        if match and len(match.groups()) == 7:
            ticker = match.group(3)
            qty_str = match.group(4).replace(",", ".")
            price_str = match.group(5).replace(",", ".")
            ref = match.group(7)
            return self._build_trade_row(
                "buy",
                ticker,
                qty_str,
                price_str,
                ref,
                amount,
                operation_date,
                row_number,
                title,
                price_currency=match.group(6),
            )

        # Try short format: NAME (ISIN) QTY x PRICE (ticker = name)
        match = re.match(
            r"^Rozliczenie transakcji kupna: ([A-Z0-9.]+) \(([A-Z0-9]{12})\) "
            r"([\d,.]+) x ([\d,.]+) ([A-Z]+).*nr (\S+)$",
            title,
        )
        if match:
            ticker = match.group(1).strip()
            qty_str = match.group(3).replace(",", ".")
            price_str = match.group(4).replace(",", ".")
            ref = match.group(6)
            return self._build_trade_row(
                "buy",
                ticker,
                qty_str,
                price_str,
                ref,
                amount,
                operation_date,
                row_number,
                title,
                price_currency=match.group(5),
            )

        return None

    def _try_sell(
        self,
        title: str,
        amount: Decimal,
        operation_date: datetime,
        row_number: int,
        *,
        tickerless: bool = False,
    ) -> ParsedRow | ParseIssue | None:
        """Try to parse sell transaction."""
        if tickerless:
            match = re.match(
                r"^Rozliczenie transakcji sprzedaży:\s*(.+?) "
                r"\(([A-Z0-9]{12})\) ([\d,.]+) x ([\d,.]+) "
                r"([A-Z]{3}) nr (\S+)$",
                title,
            )
            if match:
                return self._build_trade_row(
                    "sell",
                    None,
                    match.group(3).replace(",", "."),
                    match.group(4).replace(",", "."),
                    match.group(6),
                    amount,
                    operation_date,
                    row_number,
                    title,
                    isin=match.group(2),
                    price_currency=match.group(5),
                )
            return None

        # Try full format first: NAME (ISIN) TICKER QTY x PRICE
        match = re.match(
            r"^Rozliczenie transakcji sprzedaży: ([^(]+) \(([A-Z0-9]{12})\) "
            r"([A-Z0-9.]+) ([\d,.]+) x ([\d,.]+) ([A-Z]+).*nr (\S+)$",
            title,
        )
        if match and len(match.groups()) == 7:
            ticker = match.group(3)
            qty_str = match.group(4).replace(",", ".")
            price_str = match.group(5).replace(",", ".")
            ref = match.group(7)
            return self._build_trade_row(
                "sell",
                ticker,
                qty_str,
                price_str,
                ref,
                amount,
                operation_date,
                row_number,
                title,
                price_currency=match.group(6),
            )

        # Try short format: NAME (ISIN) QTY x PRICE (ticker = name)
        match = re.match(
            r"^Rozliczenie transakcji sprzedaży: ([A-Z0-9.]+) \(([A-Z0-9]{12})\) "
            r"([\d,.]+) x ([\d,.]+) ([A-Z]+).*nr (\S+)$",
            title,
        )
        if match:
            ticker = match.group(1).strip()
            qty_str = match.group(3).replace(",", ".")
            price_str = match.group(4).replace(",", ".")
            ref = match.group(6)
            return self._build_trade_row(
                "sell",
                ticker,
                qty_str,
                price_str,
                ref,
                amount,
                operation_date,
                row_number,
                title,
                price_currency=match.group(5),
            )

        return None

    def _build_trade_row(
        self,
        operation_type: str,
        ticker: str | None,
        qty_str: str,
        price_str: str,
        ref: str,
        amount: Decimal,
        operation_date: datetime,
        row_number: int,
        title: str,
        *,
        isin: str | None = None,
        price_currency: str | None = None,
    ) -> ParsedRow | ParseIssue:
        """Build a trade (buy/sell) row after successful regex match."""
        try:
            qty = Decimal(qty_str)
            price = Decimal(price_str)
        except InvalidOperation:
            msg = f"Invalid quantity or price in {operation_type} transaction: {title}"
            return ParseIssue(
                row_number=row_number,
                message=msg,
                raw={"title": title},
            )

        symbol, exchange = (None, None) if ticker is None else _listing(ticker)
        return ParsedRow(
            row_number=row_number,
            operation_type=operation_type,
            operation_date=operation_date,
            amount=abs(amount),
            external_ref=f"bos:{ref}",
            ticker=symbol,
            exchange_hint=exchange,
            isin=isin,
            price_currency=price_currency,
            quantity=qty,
            price=price,
            notes="",
        )

    def _try_dividends(
        self,
        title: str,
        amount: Decimal,
        operation_date: datetime,
        row_number: int,
    ) -> ParsedRow | ParseIssue | None:
        """Try to parse dividend transaction (brutto or netto)."""
        # Dividend brutto "Wypłata dywidendy TICKER"
        match = re.match(r"^Wypłata dywidendy\s+([A-Z0-9]+)$", title)
        if match:
            ticker = match.group(1)
            symbol, exchange = _listing(ticker)
            return ParsedRow(
                row_number=row_number,
                operation_type="dividend",
                operation_date=operation_date,
                amount=abs(amount),
                external_ref="",
                ticker=symbol,
                exchange_hint=exchange,
                quantity=Decimal("0"),
                price=Decimal("0"),
                notes=f"Dividend {ticker}",
            )

        # Dividend netto "Wypłata dywidendy netto TICKER TAX% CURRENCY"
        match = re.match(
            r"^Wypłata dywidendy netto\s+([A-Z0-9]+)\s+([\d]+)%\s+([A-Z]+)$",
            title,
        )
        if match:
            ticker = match.group(1)
            tax_percent = match.group(2)
            div_currency = match.group(3)
            symbol, exchange = _listing(ticker)
            return ParsedRow(
                row_number=row_number,
                operation_type="dividend",
                operation_date=operation_date,
                amount=abs(amount),
                external_ref="",
                ticker=symbol,
                exchange_hint=exchange,
                quantity=Decimal("0"),
                price=Decimal("0"),
                notes=(f"Dividend netto {ticker} {tax_percent}% {div_currency}"),
            )

        return None

    def _try_fee(
        self,
        title: str,
        amount: Decimal,
        operation_date: datetime,
        row_number: int,
    ) -> ParsedRow | ParseIssue | None:
        """Try to parse fee transaction."""
        match = re.match(r"^Opłata za transakcję\s+\(([A-Z]+)\)$", title)
        if match:
            exchange = match.group(1)
            return ParsedRow(
                row_number=row_number,
                operation_type="fee",
                operation_date=operation_date,
                amount=abs(amount),
                external_ref="",
                ticker=None,
                quantity=Decimal("0"),
                price=Decimal("0"),
                notes=f"Fee: {exchange}",
            )

        return None

    @staticmethod
    def _stable_refs(rows: list[ParsedRow]) -> list[ParsedRow]:
        """Generate stable external_ref for rows without natural ID.

        Rows with empty external_ref get a hash-based stable ref computed from
        operation date, title (from notes/type combo), and amount.
        Duplicates on the same day get a counter suffix.

        Returns list of ParsedRow with external_ref filled in.
        """
        # Count existing natural refs by prefix
        result: list[ParsedRow] = []

        # Now generate refs for rows without them
        ref_counts: dict[str, int] = {}  # hash -> counter

        for row in rows:
            if row.external_ref:
                result.append(row)
                continue

            # Build stable hash from date + type + amount + notes
            date_str = row.operation_date.date().isoformat()
            key_str = f"{date_str}:{row.operation_type}:{row.amount}:{row.notes}"
            key_hash = md5(key_str.encode()).hexdigest()[:8]

            # Count occurrences of this hash on this day
            count = ref_counts.get(key_hash, 0)
            ref_counts[key_hash] = count + 1

            if count > 0:
                stable_ref = f"bos:syn:{key_hash}:{count}"
            else:
                stable_ref = f"bos:syn:{key_hash}"

            # Update row with new ref
            new_row = row.__class__(
                row_number=row.row_number,
                operation_type=row.operation_type,
                operation_date=row.operation_date,
                amount=row.amount,
                external_ref=stable_ref,
                ticker=row.ticker,
                exchange_hint=row.exchange_hint,
                quantity=row.quantity,
                price=row.price,
                fee=row.fee,
                notes=row.notes,
                asset_class=row.asset_class,
                ratio=row.ratio,
                isin=row.isin,
            )
            result.append(new_row)

        return result
