"""Price parsing for the Open Charge Map dataset builder."""

import pytest

from scripts.build_ocm_dataset import parse_price, to_usd


@pytest.mark.parametrize(
    ("text", "country", "expected"),
    [
        ("£0.79/kWh", "GB", (0.79, "GBP")),
        ("Day (07:00-00:00): £0.65/kWh Night: £0.29/kWh", "GB", (0.65, "GBP")),
        ("45p/kWh", "GB", (0.45, "GBP")),
        ("0,45€/kWh", "DE", (0.45, "EUR")),
        ("€1.73 + €0.3213/kWh; Andere Tarife möglich", "DE", (0.3213, "EUR")),
        ("0,86 EUR/kWh (w/o contract)", "NL", (0.86, "EUR")),
        ("SEK 2.56/kWh; andra taxor", "SE", (2.56, "SEK")),
        ("3 kr/kwh", "SE", (3.0, "SEK")),
        ("NKR 1.70/kWh", "NO", (1.7, "NOK")),
        ("$0.62/kWh", "CA", (0.62, "CAD")),
        ("0.22/kwh", "CA", (0.22, "CAD")),
        ("39 ct/kWh", "DE", (0.39, "EUR")),
    ],
)
def test_parses_first_per_kwh_price(text, country, expected):
    amount, currency = parse_price(text, country)
    assert currency == expected[1]
    assert amount == pytest.approx(expected[0])


@pytest.mark.parametrize(
    "text", [None, "", "Free", "0.30€/min", "€5 per session", "Membership required"]
)
def test_ignores_text_without_a_per_kwh_price(text):
    assert parse_price(text, "DE") is None


def test_converts_through_euro_reference_rates():
    assert to_usd(1.0, "USD") == pytest.approx(1.0)
    assert to_usd(1.0, "EUR") == pytest.approx(1.0695)
    assert to_usd(1.0, "XYZ") is None
