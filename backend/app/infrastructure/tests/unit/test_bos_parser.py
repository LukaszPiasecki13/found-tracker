"""BosParser on synthetic BOŚ CSV files built in memory - no bank file, no database."""

from datetime import UTC, datetime
from decimal import Decimal

import pytest

from app.core.import_parser import ImportParseError, ImportParser, ParseResult
from app.infrastructure.import_parsers import BosParser

D = Decimal


@pytest.fixture
def parser() -> BosParser:
    return BosParser()


def _bos_csv(rows: list[str]) -> bytes:
    """Build a BOŚ CSV content from a list of rows (without header)."""
    header = "Data;Rachunek;Waluta;Tytuł operacji;Wartość"
    content = "\n".join([header, *rows])
    return content.encode("utf-8")


def _bos_history_csv(rows: list[str]) -> bytes:
    header = "data;tytuł operacji;szczegóły;kwota"
    return "\n".join([header, *rows]).encode("windows-1250")


def _pln_pair(day: str, currency: str, rate: str, units: str = "100") -> list[str]:
    """The two rows of one PLN -> `currency` conversion of `units`, as the export
    lists them: the PLN paid is `units` x `rate`."""
    title = f"Wymiana waluty PLN/{currency} {rate}"
    paid = (D(units) * D(rate)).quantize(D("0.01"))
    return [
        f"{day};IKE 111111;PLN;{title};-{paid}",
        f"{day};IKE 111111;{currency};{title};{units}",
    ]


def _cross_pair(day: str, source: str, target: str, rate: str, out: str) -> list[str]:
    """The two rows of one `source` -> `target` conversion that spends `out`."""
    title = f"Wymiana waluty {source}/{target} {rate}"
    received = (D(out) * D(rate)).quantize(D("0.01"))
    return [
        f"{day};IKE 111111;{source};{title};-{out}",
        f"{day};IKE 111111;{target};{title};{received}",
    ]


def _usd_buy(day: str, usd: str, ref: str = "Z1") -> str:
    """A purchase paid with `usd` dollars (quantity 1, price = the amount)."""
    return (
        f"{day};IKE 111111;USD;Rozliczenie transakcji kupna: "
        f"Microsoft Corporation (US5949181045) MSFT 1.000000 x {usd} "
        f"USD nr {ref};-{usd}"
    )


def _cash(result: ParseResult) -> Decimal:
    """What the ledger's cash would be after the rows: the signed sum of their
    amounts."""
    sign = {"buy": -1, "withdrawal": -1, "fee": -1}
    return sum(
        (sign.get(row.operation_type, 1) * row.amount for row in result.rows), D(0)
    )


def test_parser_satisfies_the_port(parser: BosParser) -> None:
    port: ImportParser = parser
    assert port.parser_id == "bos"


# AC-01: sniff() tests
class TestSniff:
    def test_recognizes_bos_csv(self, parser: BosParser) -> None:
        content = _bos_csv(["10.10.2023;IKE 111111;PLN;Przelew do DM BOŚ;100"])
        assert parser.sniff("test.csv", content) is True

    def test_recognizes_current_history_export(self, parser: BosParser) -> None:
        content = _bos_history_csv(["2026-11-10;Przelew do DM BOŚ;;1000,00"])

        assert parser.sniff("test.csv", content) is True

    def test_rejects_xlsx_file(self, parser: BosParser) -> None:
        assert parser.sniff("test.xlsx", b"not a csv") is False

    def test_rejects_csv_with_wrong_header(self, parser: BosParser) -> None:
        wrong_header = "Data;Rachunek;Waluta;Operacja;Amount"
        content = (wrong_header + "\n10.10.2023;IKE;PLN;Test;100").encode("utf-8")
        assert parser.sniff("test.csv", content) is False

    def test_never_raises(self, parser: BosParser) -> None:
        """sniff() must never raise exceptions."""
        # Empty file
        assert parser.sniff("test.csv", b"") is False
        # Broken encoding
        assert parser.sniff("test.csv", b"\xff\xfe") is False
        # Non-CSV file
        assert parser.sniff("test.txt", _bos_csv([])) is False


# AC-02: Deposit
class TestDeposit:
    def test_single_deposit(self, parser: BosParser) -> None:
        content = _bos_csv(["10.10.2023;IKE 111111;PLN;Przelew do DM BOŚ;100"])
        result = parser.parse(content)

        assert len(result.rows) == 1
        assert len(result.issues) == 0
        row = result.rows[0]
        assert row.operation_type == "deposit"
        assert row.amount == D("100")
        assert row.operation_date == datetime(2023, 10, 10, tzinfo=UTC)
        assert row.ticker is None
        assert row.quantity == D("0")

    def test_current_history_export_parses_all_operation_types_in_sample(
        self, parser: BosParser
    ) -> None:
        content = _bos_history_csv(
            [
                "2026-11-10;Rozliczenie transakcji kupna:;"
                "Przykładowa spółka (PLPZU0000011) 3 x 100 PLN nr 123;-300",
                "2026-11-09;Przelew do DM BOŚ;;1000",
            ]
        )

        result = parser.parse(content)

        assert result.issues == []
        assert [row.operation_type for row in result.rows] == ["buy", "deposit"]


# AC-03: Withdrawal
class TestWithdrawal:
    def test_withdrawal(self, parser: BosParser) -> None:
        content = _bos_csv(
            [
                "4.12.2023;IKE 111111;PLN;Zwrot nadpłaty - "
                "przekroczony limit wpłat na IKE/IKZE 827212;50"
            ]
        )
        result = parser.parse(content)

        assert len(result.rows) == 1
        row = result.rows[0]
        assert row.operation_type == "withdrawal"
        assert row.amount == D("50")


# AC-04: Currency exchange pairs are not operations (they price the foreign cash)
class TestCurrencyExchanges:
    def test_single_exchange_pair_is_skipped(self, parser: BosParser) -> None:
        content = _bos_csv(
            [
                "10.10.2023;IKE 111111;PLN;Wymiana waluty PLN/EUR 4.5675;-100",
                "10.10.2023;IKE 111111;EUR;Wymiana waluty PLN/EUR 4.5675;100",
            ]
        )
        result = parser.parse(content)

        assert len(result.rows) == 0
        assert len(result.issues) == 0

    def test_multiple_exchange_pairs(self, parser: BosParser) -> None:
        content = _bos_csv(
            [
                "5.01.2024;IKE 111111;PLN;Wymiana waluty PLN/EUR 4.3320;-100",
                "5.01.2024;IKE 111111;EUR;Wymiana waluty PLN/EUR 4.3320;100",
                "6.01.2024;IKE 111111;EUR;Wymiana waluty EUR/USD 1.0941;-100",
                "6.01.2024;IKE 111111;USD;Wymiana waluty EUR/USD 1.0941;100",
                "10.10.2023;IKE 111111;PLN;Przelew do DM BOŚ;1000",
            ]
        )
        result = parser.parse(content)

        # 4 exchange rows skipped, 1 deposit parsed
        assert len(result.rows) == 1
        assert result.rows[0].operation_type == "deposit"

    def test_unpaired_exchange_generates_issue(self, parser: BosParser) -> None:
        # Per DEC-05: currency exchange pairs are skipped. Unpaired exchange
        # does not match any known pattern → ParseIssue
        content = _bos_csv(
            [
                "10.10.2023;IKE 111111;PLN;Wymiana waluty PLN/EUR 4.5675;-100",
                "10.10.2023;IKE 111111;EUR;Wymiana waluty PLN/EUR 4.5675;100",
                "10.10.2023;IKE 111111;EUR;Wymiana waluty EUR/USD 1.0941;-100",
            ]
        )
        result = parser.parse(content)

        # Paired exchange rows skipped (first 2), unpaired generates issue
        assert len(result.rows) == 0
        assert len(result.issues) == 1
        assert "unrecognized" in result.issues[0].message.lower()


# AC-05: Buy transaction
class TestBuy:
    def test_buy_transaction(self, parser: BosParser) -> None:
        content = _bos_csv(
            [
                *_pln_pair("10.10.2023", "EUR", "4.5675"),
                "10.10.2023;IKE 111111;EUR;Rozliczenie transakcji kupna: "
                "ISHARES CORE S&P 500 UCITS (IE00B5BMR087) SXR8 5.000000 x "
                "429.016000 EUR nr Z00117791368;2145.08",
            ]
        )
        result = parser.parse(content)

        assert len(result.rows) == 1
        row = result.rows[0]
        assert row.operation_type == "buy"
        assert row.ticker == "SXR8.DE"
        assert row.exchange_hint == "DE"
        assert row.price_currency == "EUR"
        assert row.quantity == D("5.000000")
        assert row.price == D("429.016000")
        assert row.external_ref == "bos:Z00117791368"
        # The EUR amount is booked in PLN at the file's conversion rate.
        assert row.amount == D("9797.65")

    def test_current_history_buy_uses_isin_without_guessing_a_ticker(
        self, parser: BosParser
    ) -> None:
        content = _bos_history_csv(
            [
                "2026-11-10;Rozliczenie transakcji kupna:;"
                "Przykładowa spółka (PLPZU0000011) 3 x 100,25 PLN nr 123; -300,75"
            ]
        )

        result = parser.parse(content)

        assert len(result.rows) == 1
        assert result.issues == []
        row = result.rows[0]
        assert row.operation_type == "buy"
        assert row.operation_date == datetime(2026, 11, 10, tzinfo=UTC)
        assert row.ticker is None
        assert row.isin == "PLPZU0000011"
        assert row.quantity == D("3")
        assert row.price == D("100.25")
        assert row.amount == D("300.75")
        assert row.external_ref == "bos:123"

    def test_history_export_with_currency_column_converts_foreign_buy_to_pln(
        self, parser: BosParser
    ) -> None:
        content = (
            "data;tytuł operacji;szczegóły;kwota;waluta\n"
            "2026-11-06;Wymiana waluty PLN/USD 4.0000;;-1600,00;PLN\n"
            "2026-11-06;Wymiana waluty PLN/USD 4.0000;;400,00;USD\n"
            "2026-11-10;Rozliczenie transakcji kupna:;"
            "Przykładowa spółka (PLPZU0000011) 10 x 100.00 USD nr Z123;-1000,00;USD"
        ).encode()

        assert parser.sniff("historia.csv", content)
        result = parser.parse(content)

        assert result.issues == []
        [row] = result.rows
        assert row.operation_type == "buy"
        assert row.isin == "PLPZU0000011"
        assert row.amount == D("4000.00")
        assert row.price == D("100.00")
        assert row.price_currency == "USD"

    def test_history_foreign_currency_without_pln_rate_is_an_issue(
        self, parser: BosParser
    ) -> None:
        content = (
            "data;tytuł operacji;szczegóły;kwota;waluta\n"
            "2026-11-10;Rozliczenie transakcji kupna:;"
            "Przykładowa spółka (PLPZU0000011) 10 x 100.00 USD nr Z123;-1000,00;USD"
        ).encode()

        result = parser.parse(content)

        assert result.rows == []
        assert len(result.issues) == 1
        assert result.issues[0].message == "No PLN rate for USD in the file"


# AC-06: Sell transaction
class TestSell:
    def test_sell_transaction(self, parser: BosParser) -> None:
        content = _bos_csv(
            [
                "25.03.2025;IKE 111111;PLN;Rozliczenie transakcji sprzedaży: "
                "DINOPL (PLDINPL00011) DNP 15.000000 x 456.100000 PLN "
                "nr 000000003502;43"
            ]
        )
        result = parser.parse(content)

        assert len(result.rows) == 1
        row = result.rows[0]
        assert row.operation_type == "sell"
        assert row.ticker == "DNP.PL"
        assert row.quantity == D("15.000000")
        assert row.price == D("456.100000")
        assert row.external_ref == "bos:000000003502"

    def test_current_history_sell_keeps_isin_without_guessing_a_ticker(
        self, parser: BosParser
    ) -> None:
        content = _bos_history_csv(
            [
                "2026-11-10;Rozliczenie transakcji sprzedaży:;"
                "Przykładowa spółka (PLPZU0000011) 3 x 105,25 PLN nr 124;315,75"
            ]
        )

        row = parser.parse(content).rows[0]

        assert row.operation_type == "sell"
        assert row.ticker is None
        assert row.isin == "PLPZU0000011"
        assert row.quantity == D("3")
        assert row.price == D("105.25")


# AC-07: Dividend brutto
class TestDividendBrutto:
    def test_dividend_brutto(self, parser: BosParser) -> None:
        content = _bos_csv(["8.10.2024;IKE 111111;PLN;Wypłata dywidendy PZU;100"])
        result = parser.parse(content)

        assert len(result.rows) == 1
        row = result.rows[0]
        assert row.operation_type == "dividend"
        assert row.ticker == "PZU.PL"
        assert row.amount == D("100")
        assert "PZU" in row.notes


# AC-08: Dividend netto
class TestDividendNetto:
    def test_dividend_netto(self, parser: BosParser) -> None:
        content = _bos_csv(
            [
                *_pln_pair("10.01.2025", "USD", "3.8"),
                "13.03.2025;IKE 111111;USD;Wypłata dywidendy netto MSFT 85% USD;100",
            ]
        )
        result = parser.parse(content)

        assert len(result.rows) == 1
        row = result.rows[0]
        assert row.operation_type == "dividend"
        assert row.ticker == "MSFT"
        assert row.amount == D("380")
        assert "85%" in row.notes
        assert "USD" in row.notes


# AC-09: Fee
class TestFee:
    def test_fee_transaction(self, parser: BosParser) -> None:
        content = _bos_csv(
            [
                *_pln_pair("22.10.2025", "USD", "3.9"),
                "22.10.2025;IKE 111111;USD;Opłata za transakcję (XNAS);-5",
            ]
        )
        result = parser.parse(content)

        assert len(result.rows) == 1
        row = result.rows[0]
        assert row.operation_type == "fee"
        assert row.ticker is None
        assert row.amount == D("19.5")
        assert "XNAS" in row.notes


# AC-10: Unparseable amount and date
class TestParseErrors:
    def test_invalid_amount(self, parser: BosParser) -> None:
        content = _bos_csv(["10.10.2023;IKE 111111;PLN;Przelew do DM BOŚ;ABC"])
        result = parser.parse(content)

        assert len(result.rows) == 0
        assert len(result.issues) == 1
        assert "invalid amount" in result.issues[0].message.lower()

    def test_invalid_date(self, parser: BosParser) -> None:
        content = _bos_csv(["INVALID;IKE 111111;PLN;Przelew do DM BOŚ;100"])
        result = parser.parse(content)

        assert len(result.rows) == 0
        assert len(result.issues) == 1
        assert "invalid date" in result.issues[0].message.lower()

    def test_parser_continues_after_error(self, parser: BosParser) -> None:
        content = _bos_csv(
            [
                "10.10.2023;IKE 111111;PLN;Przelew do DM BOŚ;ABC",
                "11.10.2023;IKE 111111;PLN;Przelew do DM BOŚ;100",
            ]
        )
        result = parser.parse(content)

        assert len(result.rows) == 1
        assert len(result.issues) == 1
        assert result.rows[0].amount == D("100")


# AC-11: Unrecognized operation type
class TestUnrecognized:
    def test_unrecognized_type_is_issue(self, parser: BosParser) -> None:
        content = _bos_csv(["10.10.2023;IKE 111111;PLN;Nieznana operacja;100"])
        result = parser.parse(content)

        assert len(result.rows) == 0
        assert len(result.issues) == 1
        assert "unrecognized" in result.issues[0].message.lower()


# AC-13: Full example.csv
class TestExampleCsv:
    def test_example_csv_parses_without_exception(self, parser: BosParser) -> None:
        # A real account export: kept out of git (personal data), so the test
        # runs only where a developer placed the file locally.
        from pathlib import Path

        fixture_path = Path(__file__).parent / "fixtures" / "example_bos.csv"
        if not fixture_path.is_file():
            pytest.skip(f"local BOS export not present: {fixture_path.name}")
        content = fixture_path.read_bytes()

        result = parser.parse(content)

        # 93 data rows - 20 currency exchange rows = 73 operations
        assert len(result.rows) == 73
        assert len(result.issues) == 0

        # Verify some operations are present
        buy_count = sum(1 for r in result.rows if r.operation_type == "buy")
        sell_count = sum(1 for r in result.rows if r.operation_type == "sell")
        deposit_count = sum(1 for r in result.rows if r.operation_type == "deposit")
        dividend_count = sum(1 for r in result.rows if r.operation_type == "dividend")
        withdrawal_count = sum(
            1 for r in result.rows if r.operation_type == "withdrawal"
        )
        fee_count = sum(1 for r in result.rows if r.operation_type == "fee")

        # Verify counts match expectations
        assert buy_count > 0, "Should have buy operations"
        assert sell_count > 0, "Should have sell operations"
        assert deposit_count > 0, "Should have deposits"
        assert dividend_count > 0, "Should have dividends"
        assert withdrawal_count > 0, "Should have withdrawals"
        assert fee_count > 0, "Should have fees"

        total = (
            buy_count
            + sell_count
            + deposit_count
            + dividend_count
            + withdrawal_count
            + fee_count
        )
        assert total == 73, f"Expected 73 operations, got {total}"


# AC-14: Stable external refs
class TestStableExternalRefs:
    def test_operations_without_natural_id_get_stable_refs(
        self, parser: BosParser
    ) -> None:
        content = _bos_csv(
            [
                "10.10.2023;IKE 111111;PLN;Przelew do DM BOŚ;100",
                "10.10.2023;IKE 111111;PLN;Przelew do DM BOŚ;200",
            ]
        )
        result = parser.parse(content)

        assert len(result.rows) == 2
        # Both should have different stable refs
        refs = [r.external_ref for r in result.rows]
        assert len(set(refs)) == 2
        assert all(ref.startswith("bos:syn:") for ref in refs)

    def test_operations_with_natural_id_keep_it(self, parser: BosParser) -> None:
        content = _bos_csv(
            [
                *_pln_pair("10.10.2023", "EUR", "4.5675"),
                "10.10.2023;IKE 111111;EUR;Rozliczenie transakcji kupna: "
                "ISHARES CORE S&P 500 UCITS (IE00B5BMR087) SXR8 5.000000 x "
                "429.016000 EUR nr Z00117791368;2145.08",
            ]
        )
        result = parser.parse(content)

        row = result.rows[0]
        assert row.external_ref == "bos:Z00117791368"


# AC-15: Open positions tracking
class TestOpenPositions:
    def test_open_positions_from_buys(self, parser: BosParser) -> None:
        content = _bos_csv(
            [
                "10.10.2023;IKE 111111;PLN;Rozliczenie transakcji kupna: "
                "PZU (PLPZU0000011) PZU 28.000000 x 47.010000 PLN "
                "nr 000000000025;10",
                "11.10.2023;IKE 111111;PLN;Rozliczenie transakcji kupna: "
                "PZU (PLPZU0000011) PZU 10.000000 x 47.500000 PLN "
                "nr 000000000026;11",
            ]
        )
        result = parser.parse(content)

        held = result.expectations.open_positions
        assert held is not None
        assert held == {"PZU.PL": D("38")}

    def test_open_positions_with_sells(self, parser: BosParser) -> None:
        content = _bos_csv(
            [
                "10.10.2023;IKE 111111;PLN;Rozliczenie transakcji kupna: "
                "PZU (PLPZU0000011) PZU 28.000000 x 47.010000 PLN "
                "nr 000000000025;10",
                "25.03.2025;IKE 111111;PLN;Rozliczenie transakcji sprzedaży: "
                "PZU (PLPZU0000011) PZU 15.000000 x 57.660000 PLN "
                "nr 000000001688;20",
            ]
        )
        result = parser.parse(content)

        held = result.expectations.open_positions
        assert held is not None
        assert held == {"PZU.PL": D("13")}

    def test_history_export_says_nothing_about_open_positions(
        self, parser: BosParser
    ) -> None:
        """Its trades carry an ISIN, not a ticker: an empty map would claim that
        nothing is held and flag every position of the portfolio."""
        content = (
            "data;tytuł operacji;szczegóły;kwota;waluta\n"
            "2026-11-10;Rozliczenie transakcji kupna:;"
            "Przykładowa spółka (PLPZU0000011) 10 x 100.00 PLN nr Z123;-1000,00;PLN"
        ).encode()

        result = parser.parse(content)

        assert [row.operation_type for row in result.rows] == ["buy"]
        assert result.expectations.open_positions is None

    def test_cash_total_and_closed_profit_are_none(self, parser: BosParser) -> None:
        content = _bos_csv(["10.10.2023;IKE 111111;PLN;Przelew do DM BOŚ;100"])
        result = parser.parse(content)

        assert result.expectations.cash_total is None
        assert result.expectations.closed_profit is None


# Edge cases
class TestEdgeCases:
    def test_bom_is_handled(self, parser: BosParser) -> None:
        header = "Data;Rachunek;Waluta;Tytuł operacji;Wartość"
        row = "10.10.2023;IKE 111111;PLN;Przelew do DM BOŚ;100"
        # BOM is part of UTF-8 encoding, will be removed by utf-8-sig
        content = (header + "\n" + row).encode("utf-8-sig")
        result = parser.parse(content)

        assert len(result.rows) == 1
        assert len(result.issues) == 0

    def test_empty_lines_are_ignored(self, parser: BosParser) -> None:
        content = _bos_csv(
            [
                "10.10.2023;IKE 111111;PLN;Przelew do DM BOŚ;100",
                "",
                "11.10.2023;IKE 111111;PLN;Przelew do DM BOŚ;200",
            ]
        )
        result = parser.parse(content)

        assert len(result.rows) == 2

    def test_amount_with_comma_separator(self, parser: BosParser) -> None:
        content = _bos_csv(
            [
                *_pln_pair("10.10.2023", "EUR", "4.5"),
                "10.10.2023;IKE 111111;EUR;Rozliczenie transakcji kupna: "
                "ISHARES (IE00B5BMR087) SXR8 5,5 x 429,016 EUR nr Z00117791368;100,50",
            ]
        )
        result = parser.parse(content)

        assert len(result.rows) == 1
        row = result.rows[0]
        assert row.quantity == D("5.5")
        assert row.price == D("429.016")
        assert row.amount == D("452.25")

    def test_invalid_file_format_raises_error(self, parser: BosParser) -> None:
        content = b"This is not a valid CSV"
        with pytest.raises(ImportParseError):
            parser.parse(content)

    def test_empty_file_raises_error(self, parser: BosParser) -> None:
        with pytest.raises(ImportParseError):
            parser.parse(b"")

    def test_missing_field_in_row_becomes_parse_issue(self, parser: BosParser) -> None:
        """Regression test for M2: missing fields give ParseIssue."""
        # CSV with only 4 fields (missing "Wartość")
        content = (
            "Data;Rachunek;Waluta;Tytuł operacji;Wartość\n"
            "10.10.2023;IKE 111111;PLN;Przelew do DM BOŚ"
        ).encode()
        result = parser.parse(content)

        # Should have 1 issue (invalid amount, not exception)
        assert len(result.rows) == 0
        assert len(result.issues) == 1
        assert "invalid amount" in result.issues[0].message.lower()

    def test_nan_amount_becomes_parse_issue(self, parser: BosParser) -> None:
        """Regression test for M3: NaN should give ParseIssue, not be accepted."""
        content = _bos_csv(["10.10.2023;IKE 111111;PLN;Przelew do DM BOŚ;NaN"])
        result = parser.parse(content)

        assert len(result.rows) == 0
        assert len(result.issues) == 1
        assert "invalid amount" in result.issues[0].message.lower()

    def test_infinity_amount_becomes_parse_issue(self, parser: BosParser) -> None:
        """Regression test for M3: Infinity should give ParseIssue, not be accepted."""
        content = _bos_csv(["10.10.2023;IKE 111111;PLN;Przelew do DM BOŚ;Infinity"])
        result = parser.parse(content)

        assert len(result.rows) == 0
        assert len(result.issues) == 1
        assert "invalid amount" in result.issues[0].message.lower()

    def test_long_title_with_many_spaces_parses_quickly(
        self, parser: BosParser
    ) -> None:
        """Regression test for M1: ReDoS vulnerability with long titles.

        Title with hundreds of spaces should parse in milliseconds (linear time),
        not exponential.
        """
        import time

        # Create a pathological title with many spaces
        long_spaces = "   " * 200  # 600 spaces
        long_title = (
            f"Rozliczenie transakcji kupna:{long_spaces}"
            f"ISHARES CORE S&P 500 UCITS (IE00B5BMR087) SXR8 5.000000 x "
            f"429.016000 EUR nr Z00117791368"
        )
        content = _bos_csv([f"10.10.2023;IKE 111111;EUR;{long_title};5"])

        # Measure parse time
        start = time.perf_counter()
        result = parser.parse(content)
        elapsed = time.perf_counter() - start

        # Should complete in reasonable time (< 100ms)
        assert elapsed < 0.1, f"Parse took {elapsed:.3f}s, expected <0.1s (ReDoS)"
        # Should either parse successfully or give ParseIssue, not hang
        assert len(result.rows) + len(result.issues) > 0


class TestUnlistedTicker:
    def test_unlisted_ticker_keeps_bare_symbol(self, parser: BosParser) -> None:
        content = _bos_csv(
            [
                *_pln_pair("10.11.2025", "USD", "3.6"),
                "10.11.2025;IKE 111111;USD;Rozliczenie transakcji kupna: "
                "Microsoft Corporation (US5949181045) MSFT 3.000000 x 502.545000 "
                "USD nr Z00271811887;1507.64",
            ]
        )
        result = parser.parse(content)

        assert len(result.rows) == 1
        assert result.rows[0].ticker == "MSFT"
        assert result.rows[0].exchange_hint is None


# Foreign-currency amounts are booked in PLN at the rate the file itself applies.
class TestForeignCurrencyAmounts:
    def test_latest_conversion_on_or_before_the_day_is_used(
        self, parser: BosParser
    ) -> None:
        content = _bos_csv(
            [
                *_pln_pair("10.01.2025", "USD", "4"),
                *_pln_pair("20.01.2025", "USD", "3.5"),
                "15.01.2025;IKE 111111;USD;Wypłata dywidendy netto MSFT 85% USD;100",
            ]
        )
        result = parser.parse(content)

        assert result.rows[0].amount == D("400")

    def test_day_before_first_conversion_uses_the_first_one(
        self, parser: BosParser
    ) -> None:
        content = _bos_csv(
            [
                "02.01.2025;IKE 111111;USD;Wypłata dywidendy netto MSFT 85% USD;100",
                *_pln_pair("10.01.2025", "USD", "4"),
            ]
        )
        result = parser.parse(content)

        assert result.rows[0].amount == D("400")

    def test_currency_without_conversion_in_file_is_an_issue(
        self, parser: BosParser
    ) -> None:
        content = _bos_csv(
            ["13.03.2025;IKE 111111;USD;Wypłata dywidendy netto MSFT 85% USD;100"]
        )
        result = parser.parse(content)

        assert result.rows == []
        assert len(result.issues) == 1
        assert "No PLN rate for USD" in result.issues[0].message

    def test_pln_amount_is_not_converted(self, parser: BosParser) -> None:
        content = _bos_csv(
            [
                *_pln_pair("10.01.2025", "USD", "4"),
                "8.10.2024;IKE 111111;PLN;Wypłata dywidendy PZU;100",
            ]
        )
        result = parser.parse(content)

        assert result.rows[0].amount == D("100")


# Foreign cash is a pool per currency: what the account's own conversions paid for
# it, so the ledger's PLN balance stays the PLN held plus the foreign cash at cost.
class TestForeignCashPools:
    def test_a_purchase_costs_what_the_dollars_were_converted_for(
        self, parser: BosParser
    ) -> None:
        content = _bos_csv(
            [
                *_pln_pair("10.01.2025", "USD", "4", units="1000"),
                _usd_buy("11.01.2025", "500"),
            ]
        )

        [buy] = parser.parse(content).rows

        assert buy.amount == D("2000.00")

    def test_purchases_use_the_average_cost_of_what_is_held(
        self, parser: BosParser
    ) -> None:
        content = _bos_csv(
            [
                *_pln_pair("10.01.2025", "USD", "4"),
                *_pln_pair("20.01.2025", "USD", "5"),
                _usd_buy("21.01.2025", "150", "Z1"),
                _usd_buy("22.01.2025", "50", "Z2"),
            ]
        )

        result = parser.parse(content)

        # 200 USD cost 900 PLN: 4.50 each, the last 50 take what is left.
        assert [row.amount for row in result.rows] == [D("675.00"), D("225.00")]

    def test_dollars_bought_with_euros_carry_the_cost_of_the_euros(
        self, parser: BosParser
    ) -> None:
        content = _bos_csv(
            [
                *_pln_pair("10.01.2025", "EUR", "4.5", units="1000"),
                *_cross_pair("11.01.2025", "EUR", "USD", "1.1", out="1000"),
                *_pln_pair("12.01.2025", "USD", "3.6"),
                _usd_buy("13.01.2025", "1100"),
            ]
        )

        [buy] = parser.parse(content).rows

        # 1100 USD from the euros (4500 PLN) and 100 USD for 360 PLN: 4860 PLN for
        # 1200 USD. At the latest PLN/USD rate of the file (3.6) it would be 3960.
        assert buy.amount == D("4455.00")

    def test_an_exchange_of_nothing_is_skipped_not_reported(
        self, parser: BosParser
    ) -> None:
        content = _bos_history_csv(
            [
                "2026-11-06;Wymiana waluty PLN/USD 4.0000;;0,00;PLN",
                "2026-11-06;Wymiana waluty PLN/USD 4.0000;;0,00;USD",
                "2026-11-06;Przelew do DM BOŚ;;100,00;PLN",
            ]
        )

        result = parser.parse(content)

        assert result.issues == []
        assert [row.operation_type for row in result.rows] == ["deposit"]

    def test_rounding_never_leaves_the_ledger_a_grosz_short_of_a_fee(
        self, parser: BosParser
    ) -> None:
        """6 USD cost 10.00 PLN, so a dollar is 1.6667 PLN: six fees of a dollar,
        each rounded on its own, would take 10.02 PLN from the 10.00 there are."""
        content = _bos_csv(
            [
                "05.01.2025;IKE 111111;PLN;Przelew do DM BOŚ;10",
                *_pln_pair("10.01.2025", "USD", "1.6667", units="6"),
                *(
                    f"{day}.01.2025;IKE 111111;USD;Opłata za transakcję (XNAS);-1"
                    for day in range(11, 17)
                ),
            ]
        )

        result = parser.parse(content)

        assert result.issues == []
        cash = D(0)
        for row in sorted(result.rows, key=lambda row: row.operation_date):
            if row.operation_type == "fee":
                assert cash >= row.amount  # the ledger refuses a fee beyond the cash
                cash -= row.amount
            else:
                cash += row.amount
        assert cash == D("0.00")

    def test_the_cash_is_the_pln_held_plus_the_foreign_cash_at_cost(
        self, parser: BosParser
    ) -> None:
        content = _bos_csv(
            [
                "05.01.2025;IKE 111111;PLN;Przelew do DM BOŚ;10000",
                *_pln_pair("10.01.2025", "USD", "4", units="1000"),
                _usd_buy("11.01.2025", "900"),
                "12.01.2025;IKE 111111;USD;Wypłata dywidendy netto MSFT 85% USD;10",
                "13.01.2025;IKE 111111;USD;Opłata za transakcję (XNAS);-1",
            ]
        )

        result = parser.parse(content)

        assert result.issues == []
        # 6000 PLN are left and 109 USD that cost 4 PLN each.
        assert _cash(result) == D("6436.00")

    @pytest.mark.parametrize(
        ("received", "operation_type", "cash"),
        [("4100", "interest", "10100.00"), ("3900", "fee", "9900.00")],
    )
    def test_a_conversion_back_to_pln_books_the_exchange_result(
        self,
        parser: BosParser,
        received: str,
        operation_type: str,
        cash: str,
    ) -> None:
        rate = D(received) / 1000
        title = f"Wymiana waluty USD/PLN {rate}"
        content = _bos_csv(
            [
                "05.01.2025;IKE 111111;PLN;Przelew do DM BOŚ;10000",
                *_pln_pair("10.01.2025", "USD", "4", units="1000"),
                f"20.01.2025;IKE 111111;USD;{title};-1000",
                f"20.01.2025;IKE 111111;PLN;{title};{received}",
            ]
        )

        result = parser.parse(content)

        assert result.issues == []
        assert [row.operation_type for row in result.rows] == [
            "deposit",
            operation_type,
        ]
        assert result.rows[1].amount == D("100.00")
        assert result.rows[1].ticker is None
        assert result.rows[1].external_ref.startswith("bos:syn:")
        # The PLN the account holds after selling the dollars: 10000 - 4000 + received.
        assert _cash(result) == D(cash)

    def test_legs_of_two_same_day_conversions_pair_by_currency(
        self, parser: BosParser
    ) -> None:
        title = "Wymiana waluty PLN/USD 4.0000"
        content = _bos_csv(
            [
                f"10.01.2025;IKE 111111;PLN;{title};-400",
                f"10.01.2025;IKE 111111;PLN;{title};-400",
                f"10.01.2025;IKE 111111;USD;{title};100",
                f"10.01.2025;IKE 111111;USD;{title};100",
                _usd_buy("11.01.2025", "200"),
            ]
        )

        result = parser.parse(content)

        assert result.issues == []
        [buy] = result.rows
        assert buy.amount == D("800.00")

    def test_income_in_a_currency_bought_only_through_euros_uses_its_cost(
        self, parser: BosParser
    ) -> None:
        content = _bos_csv(
            [
                *_pln_pair("10.01.2025", "EUR", "4.5"),
                *_cross_pair("11.01.2025", "EUR", "USD", "1.1", out="100"),
                "12.01.2025;IKE 111111;USD;Wypłata dywidendy netto MSFT 85% USD;11",
            ]
        )

        result = parser.parse(content)

        assert result.issues == []
        # The file never converts PLN to USD: 110 USD cost 450 PLN, 11 USD 45.
        assert [row.amount for row in result.rows] == [D("45.00")]
