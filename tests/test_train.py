"""Unit tests for model training module."""

import numpy as np
import pytest

from src.smoke import sample_data
from src.train import build_pipeline


@pytest.fixture
def dummy_train_data():
    """Create synthetic training data for model pipeline test."""
    return sample_data(50)


def test_build_pipeline_and_predict(dummy_train_data):
    """Test that pipeline trains and predicts valid float numbers."""
    X = dummy_train_data.drop(columns=["cost_per_kwh_usd"])
    y = dummy_train_data["cost_per_kwh_usd"]

    pipeline = build_pipeline(n_estimators=5, max_depth=3, random_state=42)
    pipeline.fit(X, y)

    predictions = pipeline.predict(X[:5])
    assert len(predictions) == 5
    assert not np.isnan(predictions).any()
