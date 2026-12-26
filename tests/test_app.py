"""API tests against a small model trained on the synthetic CI fixture."""

import pytest
import yaml
from fastapi.testclient import TestClient

from app.main import create_app
from src.data import prepare_dataset
from src.evaluate import evaluate_model
from src.smoke import sample_data
from src.train import train_model

STATION = {
    "country": "Germany",
    "operator": "Ionity",
    "usage_type": "Public",
    "status": "Operational",
    "current": "DC",
    "max_power_kw": 150,
    "number_of_points": 4,
    "year_listed": 2022,
    "latitude": 50.0,
    "longitude": 8.0,
}


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    root = tmp_path_factory.mktemp("app")
    raw = root / "sample.csv"
    sample_data(200).to_csv(raw, index=False)
    params = {
        "seed": 42,
        "data": {
            "raw_path": str(raw),
            "processed_dir": str(root / "processed"),
            "target_column": "cost_per_kwh_usd",
        },
        "split": {"test_size": 0.2},
        "train": {
            "model": "random_forest",
            "n_estimators": 10,
            "max_depth": 4,
            "model_path": str(root / "model.joblib"),
        },
        "evaluate": {"metrics_file": str(root / "metrics.json")},
    }
    config = root / "params.yaml"
    config.write_text(yaml.safe_dump(params), encoding="utf-8")
    prepare_dataset(str(config))
    train_model(str(config))
    evaluate_model(str(config))
    return TestClient(create_app(config))


def test_frontend_is_served_with_security_headers(client):
    response = client.get("/")
    assert response.status_code == 200
    assert "EV Charging Cost Estimator" in response.text
    assert "default-src 'self'" in response.headers["content-security-policy"]
    assert response.headers["x-content-type-options"] == "nosniff"
    for asset in ["/static/app.js", "/static/styles.css"]:
        assert client.get(asset).status_code == 200


def test_options_come_from_the_fitted_model(client):
    options = client.get("/api/options").json()
    assert options["categorical"]["operator"] == ["ChargePoint", "Ionity", "Tesla"]
    assert options["numeric"]["max_power_kw"]["common"] == [7, 11, 22, 50, 150, 350]
    assert set(options["operators_by_country"]) == set(
        options["categorical"]["country"]
    )
    for column, default in options["categorical_defaults"].items():
        assert default in options["categorical"][column]


def test_predict_returns_estimate_with_context(client):
    response = client.post("/api/predict", json=STATION)
    assert response.status_code == 200
    body = response.json()
    similar = body["similar_stations"]
    assert similar["count"] >= 10 and similar["scope"] == "operator_current"
    assert similar["p25"] <= similar["median"] <= similar["p75"]
    assert body["local"] is None or body["local"]["code"]
    assert body["overall"]["min"] <= body["estimate"] <= body["overall"]["max"]
    assert response.headers["cache-control"] == "no-store"


def test_predictions_follow_the_learned_price_pattern(client):
    cheap = {**STATION, "country": "Norway", "current": "AC", "max_power_kw": 7}
    dear = {**STATION, "country": "United Kingdom", "max_power_kw": 350}
    low = client.post("/api/predict", json=cheap).json()["estimate"]
    high = client.post("/api/predict", json=dear).json()["estimate"]
    assert high - low > 0.3


@pytest.mark.parametrize(
    "change",
    [
        {"country": "Atlantis"},
        {"latitude": 91},
        {"number_of_points": 0},
        {"unexpected": "field"},
    ],
)
def test_predict_rejects_invalid_input(client, change):
    response = client.post("/api/predict", json={**STATION, **change})
    assert response.status_code == 422


def test_insights_and_model_card(client):
    insights = client.get("/api/insights").json()
    assert insights["rows"] == 160
    assert sum(bin_["count"] for bin_ in insights["histogram"]) == 160
    assert {row["name"] for row in insights["by"]["country"]} == {
        "Germany",
        "Norway",
        "United Kingdom",
    }
    card = client.get("/api/model").json()
    assert set(card["metrics"]) >= {"rmse", "mae", "r2", "mean_baseline_rmse"}
    assert card["training_rows"] == 160


def test_options_describe_each_operators_typical_charger(client):
    typical = client.get("/api/options").json()["typical"]
    entry = typical["Germany"]["Ionity"]
    assert sum(entry["count"].values()) > 0
    current = next(iter(entry["count"]))
    assert set(entry[current]) == {
        "usage_type",
        "status",
        "max_power_kw",
        "number_of_points",
        "year_listed",
    }
    station = {**STATION, "operator": "Ionity", "current": current, **entry[current]}
    station["number_of_points"] = int(station["number_of_points"])
    station["year_listed"] = int(station["year_listed"])
    assert client.post("/api/predict", json=station).status_code == 200


def test_model_serves_single_threaded_and_responses_are_compressed(client):
    service = client.app.state.service
    assert service.pipeline.steps[-1][1].n_jobs == 1
    response = client.get("/api/options", headers={"Accept-Encoding": "gzip"})
    assert response.headers["content-encoding"] == "gzip"
    assert response.headers["content-security-policy"]
