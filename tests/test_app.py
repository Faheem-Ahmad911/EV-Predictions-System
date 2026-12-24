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
    "network": "Ionity",
    "power_level": "Ultra-Fast",
    "status": "Operational",
    "accessibility": "Public",
    "latitude": 50.0,
    "longitude": 8.0,
    "connectors_available": 4,
    "max_power_kw": 250,
    "install_year": 2022,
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
    assert options["categorical"]["network"] == ["ChargePoint", "Ionity", "Tesla"]
    assert options["numeric"]["max_power_kw"]["choices"] == [22, 50, 150, 250]
    for column, default in options["categorical_defaults"].items():
        assert default in options["categorical"][column]


def test_predict_returns_estimate_with_context(client):
    response = client.post("/api/predict", json=STATION)
    assert response.status_code == 200
    body = response.json()
    assert body["model_range"]["low"] <= body["estimate"] <= body["model_range"]["high"]
    assert body["similar_stations"]["count"] > 0
    assert body["overall"]["min"] <= body["estimate"] <= body["overall"]["max"]
    assert response.headers["cache-control"] == "no-store"


@pytest.mark.parametrize(
    "change",
    [
        {"country": "Atlantis"},
        {"latitude": 91},
        {"connectors_available": 0},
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
        "United States",
    }
    card = client.get("/api/model").json()
    assert set(card["metrics"]) >= {"rmse", "mae", "r2", "mean_baseline_rmse"}
    assert card["training_rows"] == 160
