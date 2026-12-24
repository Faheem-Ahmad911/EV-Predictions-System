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

ROOT = Path(__file__).resolve().parents[1]
POINTER = ROOT / "data/raw/ev_charging_stations.csv.dvc"
CATEGORICAL = ["country", "network", "power_level", "status", "accessibility"]
NUMERIC = [
    "latitude",
    "longitude",
    "connectors_available",
    "max_power_kw",
    "install_year",
]
HISTOGRAM_STEP = 0.05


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
        test_path = train_path.with_name("test.csv")
        target = params["data"]["target_column"]
        data = pd.read_csv(train_path)
        if test_path.is_file():
            test = pd.read_csv(test_path)
            mean_rmse = np.sqrt(((test[target] - data[target].mean()) ** 2).mean())
            metrics["mean_baseline_rmse"] = _round(mean_rmse)
        dataset_md5 = None
        if POINTER.is_file():
            dataset_md5 = yaml.safe_load(POINTER.read_text(encoding="utf-8"))["outs"][
                0
            ]["md5"]
        return cls(
            pipeline=joblib.load(model_path),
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

    def _build_options(self) -> dict[str, Any]:
        numeric = {}
        for column in NUMERIC:
            values = self.data[column].dropna()
            unique = sorted(values.unique().tolist())
            numeric[column] = {
                "min": _round(values.min(), 6),
                "max": _round(values.max(), 6),
                "default": _round(values.median(), 6),
                "choices": unique if len(unique) <= 30 else None,
            }
        categorical = self._categories()
        defaults = {
            column: str(self.data[column].mode().iloc[0]) for column in CATEGORICAL
        }
        return {
            "categorical": categorical,
            "categorical_defaults": defaults,
            "numeric": numeric,
        }

    def _grouped(self, column: str) -> list[dict[str, Any]]:
        grouped = self.data.groupby(column)[self.target].agg(["mean", "count"])
        return [
            {"name": str(name), "mean": _round(row["mean"]), "count": int(row["count"])}
            for name, row in grouped.sort_values("mean", ascending=False).iterrows()
        ]

    def _build_insights(self) -> dict[str, Any]:
        target = self.data[self.target]
        low = np.floor(target.min() / HISTOGRAM_STEP) * HISTOGRAM_STEP
        high = np.ceil(target.max() / HISTOGRAM_STEP) * HISTOGRAM_STEP
        edges = np.round(np.arange(low, high + HISTOGRAM_STEP / 2, HISTOGRAM_STEP), 4)
        counts, edges = np.histogram(target, bins=edges)
        return {
            "rows": len(self.data),
            "overall": _summary(target),
            "histogram": [
                {"start": _round(start), "end": _round(end), "count": int(count)}
                for start, end, count in zip(edges[:-1], edges[1:], counts)
            ],
            "by": {column: self._grouped(column) for column in CATEGORICAL},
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

    def predict(self, station: dict[str, Any]) -> dict[str, Any]:
        frame = pd.DataFrame([{col: station[col] for col in CATEGORICAL + NUMERIC}])
        estimate = float(self.pipeline.predict(frame)[0])
        features = self.pipeline[:-1].transform(frame)
        forest = self.pipeline.named_steps["regressor"]
        per_tree = np.array([tree.predict(features)[0] for tree in forest.estimators_])
        similar = self.data[
            (self.data["country"] == station["country"])
            & (self.data["power_level"] == station["power_level"])
        ][self.target]
        overall = self.insights["overall"]
        return {
            "estimate": _round(estimate),
            "model_range": {
                "low": _round(np.percentile(per_tree, 10)),
                "high": _round(np.percentile(per_tree, 90)),
            },
            "similar_stations": _summary(similar) if len(similar) else None,
            "overall": overall,
            "difference_from_average": _round(estimate - overall["mean"]),
        }

    def model_card(self) -> dict[str, Any]:
        return {
            "metrics": self.metrics,
            "dataset_md5": self.dataset_md5,
            "training_rows": len(self.data),
            "features": CATEGORICAL + NUMERIC,
            "target": self.target,
        }
