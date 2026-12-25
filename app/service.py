"""Model loading, prediction and dataset summaries used by the web app."""

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
import yaml

from src.utils import load_params
from src.validate import CATEGORICAL, NUMERIC

ROOT = Path(__file__).resolve().parents[1]
POINTER = ROOT / "data/raw/ev_charging_stations.csv.dvc"
HISTOGRAM_STEP = 0.1
COMMON_POWER_VALUES = 8
TOP_OPERATORS = 15
SIMILAR_MIN_ROWS = 10
TYPICAL_MIN_ROWS = 3
TYPICAL_FIELDS = [
    "usage_type",
    "status",
    "max_power_kw",
    "number_of_points",
    "year_listed",
]


def _single_threaded(pipeline: Any) -> Any:
    """Predict one charger at a time without thread start-up overhead."""
    estimator = pipeline.steps[-1][1]
    if hasattr(estimator, "n_jobs"):
        estimator.n_jobs = 1
    return pipeline


def _resolve(path: str) -> Path:
    candidate = Path(path)
    return candidate if candidate.is_absolute() else ROOT / candidate


def _round(value: float, digits: int = 4) -> float:
    return round(float(value), digits)


def _summary(values: pd.Series) -> dict[str, float | int]:
    return {
        "count": int(values.size),
        "mean": _round(values.mean()),
        "median": _round(values.median()),
        "p25": _round(values.quantile(0.25)),
        "p75": _round(values.quantile(0.75)),
        "min": _round(values.min()),
        "max": _round(values.max()),
    }


@dataclass
class CostService:
    """Everything the API needs, loaded once at startup."""

    pipeline: Any
    target: str
    data: pd.DataFrame
    metrics: dict[str, Any]
    dataset_md5: str | None
    options: dict[str, Any] = field(init=False)
    insights: dict[str, Any] = field(init=False)

    def __post_init__(self) -> None:
        self.options = self._build_options()
        self.insights = self._build_insights()

    @classmethod
    def from_params(cls, params_path: str | Path) -> "CostService":
        params = load_params(str(params_path))
        model_path = _resolve(params["train"]["model_path"])
        train_path = _resolve(params["data"]["processed_dir"]) / "train.csv"
        missing = [str(p) for p in (model_path, train_path) if not p.is_file()]
        if missing:
            raise FileNotFoundError(
                "Missing model artifacts: "
                + ", ".join(missing)
                + ". Run `uv run dvc pull` (or `uv run dvc repro`) first."
            )
        metrics_path = _resolve(params["evaluate"]["metrics_file"])
        metrics = (
            json.loads(metrics_path.read_text(encoding="utf-8"))
            if metrics_path.is_file()
            else {}
        )
        target = params["data"]["target_column"]
        data = pd.read_csv(train_path)
        test_path = train_path.with_name("test.csv")
        if test_path.is_file():
            test = pd.read_csv(test_path)
            mean_rmse = np.sqrt(((test[target] - data[target].mean()) ** 2).mean())
            metrics["mean_baseline_rmse"] = _round(mean_rmse)
        dataset_md5 = None
        if POINTER.is_file():
            outs = yaml.safe_load(POINTER.read_text(encoding="utf-8"))["outs"]
            dataset_md5 = outs[0]["md5"]
        return cls(
            pipeline=_single_threaded(joblib.load(model_path)),
            target=target,
            data=data,
            metrics=metrics,
            dataset_md5=dataset_md5,
        )

    def _categories(self) -> dict[str, list[str]]:
        """Read the categories the fitted encoder actually knows."""
        preprocessor = self.pipeline.named_steps["preprocessor"]
        encoder = preprocessor.named_transformers_["cat"].named_steps["encoder"]
        columns = preprocessor.transformers_[0][2]
        return {
            column: sorted(str(value) for value in values)
            for column, values in zip(columns, encoder.categories_)
        }

    def _local_currency(self, rows: pd.DataFrame) -> dict[str, Any] | None:
        """Currency most chargers in a country list prices in, with its rate."""
        if "source_currency" not in rows or rows["source_currency"].isna().all():
            return None
        code = rows["source_currency"].mode().iloc[0]
        same = rows[rows["source_currency"] == code]
        per_usd = (same["source_price"] / same[self.target]).median()
        return {"code": str(code), "per_usd": _round(per_usd, 6)}

    def _typical(self) -> dict[str, dict[str, dict[str, Any]]]:
        """Most common details of each operator's chargers, by country and current.

        The form uses these so that picking an operator describes a charger
        that operator actually runs, instead of mixing in global defaults.
        Shape: {country: {operator: {"AC": {...}, "DC": {...}, "count": {...}}}}.
        Combinations with fewer than TYPICAL_MIN_ROWS chargers are left out.
        """
        data = self.data.copy()
        data["operator"] = data["operator"].fillna("Unknown")
        typical: dict[str, dict[str, dict[str, Any]]] = {}
        for (country, operator, current), rows in data.groupby(
            ["country", "operator", "current"]
        ):
            if len(rows) < TYPICAL_MIN_ROWS:
                continue
            values = {}
            for column in TYPICAL_FIELDS:
                mode = rows[column].dropna().mode()
                if mode.empty:
                    continue
                value = mode.iloc[0]
                values[column] = _round(value, 2) if column in NUMERIC else str(value)
            entry = typical.setdefault(str(country), {}).setdefault(
                str(operator), {"count": {}}
            )
            entry[str(current)] = values
            entry["count"][str(current)] = len(rows)
        return typical

    def _build_options(self) -> dict[str, Any]:
        numeric = {}
        for column in NUMERIC:
            values = self.data[column].dropna()
            common = values.value_counts().head(COMMON_POWER_VALUES).index
            numeric[column] = {
                "min": _round(values.min(), 6),
                "max": _round(values.max(), 6),
                "default": _round(values.median(), 6),
                "common": sorted(float(v) for v in common)
                if column == "max_power_kw"
                else None,
            }
        categorical = self._categories()
        defaults = {
            column: str(self.data[column].mode().iloc[0]) for column in CATEGORICAL
        }
        countries = {}
        for country, rows in self.data.groupby("country"):
            operators = rows["operator"].fillna("Unknown").value_counts()
            countries[str(country)] = {
                "operators": [
                    name for name in operators.index if name in categorical["operator"]
                ],
                "latitude": _round(rows["latitude"].median(), 4),
                "longitude": _round(rows["longitude"].median(), 4),
                "currency": self._local_currency(rows),
                "count": len(rows),
            }
        return {
            "categorical": categorical,
            "categorical_defaults": defaults,
            "typical": self._typical(),
            "countries": countries,
            "operators_by_country": {
                name: info["operators"] for name, info in countries.items()
            },
            "numeric": numeric,
        }

    def _grouped(self, column: str, limit: int | None = None) -> list[dict[str, Any]]:
        grouped = self.data.groupby(column)[self.target].agg(
            ["median", "mean", "count"]
        )
        if limit:
            grouped = grouped.sort_values("count", ascending=False).head(limit)
        return [
            {
                "name": str(name),
                "median": _round(row["median"]),
                "mean": _round(row["mean"]),
                "count": int(row["count"]),
            }
            for name, row in grouped.sort_values("median", ascending=False).iterrows()
        ]

    def _build_insights(self) -> dict[str, Any]:
        target = self.data[self.target]
        low = np.floor(target.min() / HISTOGRAM_STEP) * HISTOGRAM_STEP
        high = np.ceil(target.max() / HISTOGRAM_STEP) * HISTOGRAM_STEP
        edges = np.round(np.arange(low, high + HISTOGRAM_STEP / 2, HISTOGRAM_STEP), 4)
        counts, edges = np.histogram(target, bins=edges)
        by = {column: self._grouped(column) for column in CATEGORICAL}
        by["operator"] = self._grouped("operator", TOP_OPERATORS)
        return {
            "rows": len(self.data),
            "overall": _summary(target),
            "histogram": [
                {"start": _round(start), "end": _round(end), "count": int(count)}
                for start, end, count in zip(edges[:-1], edges[1:], counts)
            ],
            "by": by,
        }

    def validate(self, station: dict[str, Any]) -> list[str]:
        """Return readable problems with categorical values, if any."""
        problems = []
        for column, allowed in self.options["categorical"].items():
            if station[column] not in allowed:
                problems.append(
                    f"Unknown {column.replace('_', ' ')}: {station[column]}"
                )
        return problems

    def _similar(self, station: dict[str, Any]) -> tuple[pd.Series, str]:
        """Real prices of comparable chargers, widening the match if needed."""
        data = self.data
        same_country = data["country"] == station["country"]
        candidates = [
            (
                same_country
                & (data["operator"] == station["operator"])
                & (data["current"] == station["current"]),
                "operator_current",
            ),
            (same_country & (data["current"] == station["current"]), "country_current"),
            (same_country, "country"),
        ]
        for mask, scope in candidates:
            rows = data.loc[mask, self.target]
            if len(rows) >= SIMILAR_MIN_ROWS:
                return rows, scope
        return data[self.target], "all"

    def predict(self, station: dict[str, Any]) -> dict[str, Any]:
        frame = pd.DataFrame([{col: station[col] for col in CATEGORICAL + NUMERIC}])
        estimate = float(self.pipeline.predict(frame)[0])
        similar, scope = self._similar(station)
        overall = self.insights["overall"]
        currency = self.options["countries"].get(station["country"], {}).get("currency")
        return {
            "estimate": _round(estimate),
            "similar_stations": {**_summary(similar), "scope": scope},
            "overall": overall,
            "difference_from_median": _round(estimate - overall["median"]),
            "local": (
                {
                    "code": currency["code"],
                    "estimate": _round(estimate * currency["per_usd"]),
                }
                if currency and currency["code"] != "USD"
                else None
            ),
        }

    def model_card(self) -> dict[str, Any]:
        return {
            "metrics": self.metrics,
            "dataset_md5": self.dataset_md5,
            "training_rows": len(self.data),
            "countries": int(self.data["country"].nunique()),
            "operators": int(self.data["operator"].nunique()),
            "features": CATEGORICAL + NUMERIC,
            "target": self.target,
        }
