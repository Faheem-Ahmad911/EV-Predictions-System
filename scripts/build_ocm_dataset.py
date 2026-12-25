"""Build data/raw/ev_charging_stations.csv from the Open Charge Map export.

Source: https://github.com/openchargemap/ocm-export (one JSON file per charger,
in folders named by ISO country code, plus data/referencedata.json).

Only records contributed under CC BY 4.0 are kept. Credit: "Open Charge Map
contributors". Each charger's free-text UsageCost is parsed for its first
per-kWh price. Free, per-minute-only and per-session-only prices are skipped.
Prices are converted to USD at the fixed ECB reference rates below, so the
build is reproducible.

Usage:
    git clone --depth 1 --filter=blob:none --sparse \
        https://github.com/openchargemap/ocm-export.git ocm-export
    git -C ocm-export sparse-checkout set --no-cone /data/referencedata.json \
        /data/GB/ /data/DE/ ...                       # countries in COUNTRIES
    uv run python scripts/build_ocm_dataset.py ocm-export/data
"""

import argparse
import json
import re
from pathlib import Path

import pandas as pd

COUNTRIES = [
    "AT", "AU", "BE", "CA", "CH", "DE", "DK", "ES", "FI", "FR",
    "GB", "IE", "IT", "NL", "NO", "NZ", "PL", "PT", "SE",
]  # fmt: skip
LICENSE = "Creative Commons Attribution 4.0 International (CC BY 4.0)"
# Foreign currency per 1 EUR, ECB euro foreign exchange reference rates, 2026-12-24.
ECB_DATE = "2026-12-24"
EUR_RATES = {
    "EUR": 1.0,
    "USD": 1.0695,
    "GBP": 0.83718,
    "CHF": 0.9249,
    "SEK": 11.2380,
    "NOK": 10.6640,
    "DKK": 7.4748,
    "PLN": 4.4243,
    "CAD": 1.5362,
    "AUD": 1.6412,
    "NZD": 1.9855,
}
PRICE_RANGE_USD = (0.05, 1.5)
LOCAL_CURRENCY = {
    "GB": "GBP", "CH": "CHF", "SE": "SEK", "NO": "NOK", "DK": "DKK",
    "PL": "PLN", "CA": "CAD", "AU": "AUD", "NZ": "NZD", "US": "USD",
}  # fmt: skip
CURRENCY_TOKENS = [
    (r"€|\beur(o|os)?\b", "EUR"),
    (r"£|\bgbp\b", "GBP"),
    (r"\bpence\b|\d\s*p\s*/", "GBX"),
    (r"\bchf\b|\bfr\.?\b", "CHF"),
    (r"\bsek\b", "SEK"),
    (r"\bnok\b", "NOK"),
    (r"\bdkk\b", "DKK"),
    (r"\bpln\b|zł|\bzl\b", "PLN"),
    (r"\bcad\b|c\$", "CAD"),
    (r"\baud\b|a\$", "AUD"),
    (r"\bnzd\b|nz\$", "NZD"),
    (r"\busd\b", "USD"),
    (r"\bkr\.?\b|\børe\b|\böre\b", "KR"),
    (r"\$", "DOLLAR"),
    (r"\bct\b|\bcent", "CENT"),
]
NUMBER = r"(?<![\d.,])(\d{1,3}(?:[.,]\d{1,4})?)"
PER_KWH = re.compile(
    rf"([^\d;|]{{0,8}}){NUMBER}\s*([^\d;|]{{0,10}}?)\s*"
    r"(?:/|per|pro|par|por|a|je|\s)\s*kwh",
    re.IGNORECASE,
)


def currency_of(text: str, country: str) -> str | None:
    """Infer the currency of a price snippet, falling back to the country's."""
    lowered = text.lower()
    for pattern, code in CURRENCY_TOKENS:
        if not re.search(pattern, lowered):
            continue
        if code == "KR":
            return {"SE": "SEK", "NO": "NOK", "DK": "DKK"}.get(country)
        if code == "DOLLAR":
            return (
                LOCAL_CURRENCY.get(country)
                if country in {"CA", "AU", "NZ", "US"}
                else None
            )
        if code == "CENT":
            return "CENT_" + LOCAL_CURRENCY.get(country, "EUR")
        return code
    return LOCAL_CURRENCY.get(country, "EUR")


def parse_price(text: str | None, country: str) -> tuple[float, str] | None:
    """Return (amount, ISO currency) for the first per-kWh price in text."""
    if not text:
        return None
    match = PER_KWH.search(text)
    if not match:
        return None
    value = float(match.group(2).replace(",", "."))
    currency = currency_of(match.group(0), country)
    if currency is None:
        return None
    if currency == "GBX":
        return value / 100, "GBP"
    if currency.startswith("CENT_"):
        return value / 100, currency.removeprefix("CENT_")
    if re.search(r"\b(øre|öre)\b", text, re.IGNORECASE):
        return value / 100, currency
    return value, currency


def to_usd(amount: float, currency: str) -> float | None:
    if currency not in EUR_RATES:
        return None
    return amount / EUR_RATES[currency] * EUR_RATES["USD"]


def _by_id(reference: dict, key: str) -> dict:
    return {item["ID"]: item for item in reference.get(key, []) if "ID" in item}


def build(data_dir: Path) -> pd.DataFrame:
    reference = json.loads((data_dir / "referencedata.json").read_text("utf-8"))
    countries = _by_id(reference, "Countries")
    operators = _by_id(reference, "Operators")
    usage = _by_id(reference, "UsageTypes")
    status = _by_id(reference, "StatusTypes")
    plugs = _by_id(reference, "ConnectionTypes")
    currents = _by_id(reference, "CurrentTypes")
    providers = _by_id(reference, "DataProviders")

    rows = []
    for code in COUNTRIES:
        for path in sorted((data_dir / code).glob("*.json")):
            poi = json.loads(path.read_text("utf-8"))
            provider = providers.get(poi.get("DataProviderID")) or {}
            if LICENSE not in (provider.get("License") or ""):
                continue
            info = poi.get("AddressInfo") or {}
            country = countries.get(info.get("CountryID")) or {}
            parsed = parse_price(poi.get("UsageCost"), country.get("ISOCode"))
            if not parsed:
                continue
            price_usd = to_usd(*parsed)
            if price_usd is None or not (
                PRICE_RANGE_USD[0] <= price_usd <= PRICE_RANGE_USD[1]
            ):
                continue
            connections = poi.get("Connections") or []
            powers = [c["PowerKW"] for c in connections if c.get("PowerKW")]
            current_titles = {
                (currents.get(c.get("CurrentTypeID")) or {}).get("Title") or ""
                for c in connections
            }
            if any("DC" in title for title in current_titles):
                current = "DC"
            elif any("AC" in title for title in current_titles):
                current = "AC"
            else:
                current = None
            created = pd.to_datetime(poi.get("DateCreated"), errors="coerce", utc=True)
            rows.append(
                {
                    "id": poi["ID"],
                    "country": country.get("Title"),
                    "operator": (operators.get(poi.get("OperatorID")) or {}).get(
                        "Title"
                    ),
                    "usage_type": (usage.get(poi.get("UsageTypeID")) or {}).get(
                        "Title"
                    ),
                    "status": (status.get(poi.get("StatusTypeID")) or {}).get("Title"),
                    "current": current,
                    "max_power_kw": max(powers) if powers else None,
                    "number_of_points": poi.get("NumberOfPoints"),
                    "year_listed": None if pd.isna(created) else created.year,
                    "latitude": info.get("Latitude"),
                    "longitude": info.get("Longitude"),
                    "connector_types": ", ".join(
                        sorted(
                            {
                                (plugs.get(c.get("ConnectionTypeID")) or {}).get(
                                    "Title"
                                )
                                or "Unknown"
                                for c in connections
                            }
                        )
                    ),
                    "source_price": round(parsed[0], 4),
                    "source_currency": parsed[1],
                    "cost_per_kwh_usd": round(price_usd, 4),
                }
            )
    frame = pd.DataFrame(rows).sort_values("id").reset_index(drop=True)
    for column in ["number_of_points", "year_listed"]:
        frame[column] = frame[column].astype("Int64")
    return frame


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("data_dir", type=Path, help="ocm-export/data directory")
    parser.add_argument(
        "--output", type=Path, default=Path("data/raw/ev_charging_stations.csv")
    )
    args = parser.parse_args()
    dataset = build(args.data_dir)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    dataset.to_csv(args.output, index=False, lineterminator="\n")
    print(
        f"{len(dataset)} priced chargers from {dataset.country.nunique()} countries "
        f"written to {args.output} (USD at ECB rates of {ECB_DATE})"
    )
